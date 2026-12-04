import makeWASocket, {
  Browsers,
  DisconnectReason,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys'
import { readFileSync, writeFileSync } from 'node:fs'
import P from 'pino'
import qrcode from 'qrcode-terminal'
import { config } from '../config.js'
import { createAuthFlow } from './auth-flow.js'
import { registerCommands, warmupCommands } from './commands.js'
import { extractText, isAfterActivation, isIgnorableJid } from './helpers.js'
import { metrics, startMetricsLogger } from './metrics.js'
import { createRouter } from './router.js'
import { installAudioStickerPatch, rememberSoundSticker } from './sound-sticker.js'
import { createRateLimiter, dedupe, messageKey, msgStore } from './state.js'

const log = P({ level: config.logLevel })
const baileysLog = P({ level: config.baileysLogLevel })

let sock = null
let generation = 0
let reconnectTimer = null
let sweepTimer = null
let metricsTimer = null
let notifyWatchdog = null
let backoffMs = 500
let stopping = false
const STARTUP_TIMEOUT_MS = Number(process.env.STARTUP_TIMEOUT_MS || 45_000)
const NOTIFY_TIMEOUT_MS = Number(process.env.NOTIFY_TIMEOUT_MS || 240_000)
const PROCESSED_MAX_AGE_MS = 86_400_000
const WA_VERSION_URL = 'https://web.whatsapp.com/sw.js'

let cachedWaVersion = null

function parseWaVersion(value) {
  const parts = String(value ?? '').trim().split('.').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isSafeInteger(n) || n < 0)) return null
  return parts
}

function readCachedWaVersion() {
  if (!config.waVersionFile) return null
  try {
    return parseWaVersion(readFileSync(config.waVersionFile, 'utf8').trim())
  } catch {
    return null
  }
}

function saveCachedWaVersion(version) {
  if (!config.waVersionFile) return
  try {
    writeFileSync(config.waVersionFile, version.join('.'))
  } catch (err) {
    log.warn({ err: err?.message || String(err) }, 'gagal menyimpan cache versi web')
  }
}

// Pesan dengan timestamp sebelum aktivasi bot dilewati.
// Persisten lintas restart watchdog agar pesan tertunda tetap diproses,
// tetapi tidak pernah memproses pesan sebelum aktivasi awal.
function loadActivationCutoff() {
  if (config.selfCursorFile) {
    try {
      const value = Number(readFileSync(config.selfCursorFile, 'utf8').trim())
      if (Number.isFinite(value) && value > 0) return value
    } catch {
      // belum ada file cutoff
    }
  }
  const ts = Math.floor(Date.now() / 1000)
  if (config.selfCursorFile) {
    try {
      writeFileSync(config.selfCursorFile, String(ts))
    } catch (err) {
      log.warn({ err: err?.message || String(err) }, 'gagal menyimpan waktu aktivasi')
    }
  }
  return ts
}

const ACTIVATED_AT = loadActivationCutoff()

function loadProcessedIds() {
  if (!config.processedFile) return new Map()
  try {
    const parsed = JSON.parse(readFileSync(config.processedFile, 'utf8'))
    const cutoff = Date.now() - PROCESSED_MAX_AGE_MS
    const result = new Map()
    for (const [key, value] of Object.entries(parsed ?? {})) {
      const ts = Number(value)
      if (Number.isFinite(ts) && ts >= cutoff) result.set(key, ts)
    }
    return result
  } catch {
    return new Map()
  }
}

const processedIds = loadProcessedIds()

function markProcessed(key) {
  if (!key) return
  processedIds.set(key, Date.now())
  if (!config.processedFile) return
  try {
    const cutoff = Date.now() - PROCESSED_MAX_AGE_MS
    for (const [entry, ts] of processedIds) {
      if (ts < cutoff) processedIds.delete(entry)
    }
    writeFileSync(config.processedFile, JSON.stringify(Object.fromEntries(processedIds)))
  } catch (err) {
    log.warn({ err: err?.message || String(err) }, 'gagal menyimpan id pesan diproses')
  }
}

async function resolveWaVersion() {
  if (cachedWaVersion) return cachedWaVersion

  const override = parseWaVersion(config.waWebVersion)
  if (override) {
    cachedWaVersion = override
    log.info({ version: override, source: 'env' }, 'versi web WhatsApp dipakai')
    return override
  }

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5_000)
    const response = await fetch(WA_VERSION_URL, {
      signal: controller.signal,
      headers: {
        'sec-fetch-site': 'none',
        'user-agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    })
    clearTimeout(timer)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const text = await response.text()
    const match = text.match(/client_revision\D{0,4}(\d+)/)
    if (!match) throw new Error('client_revision tidak ditemukan')
    const version = [2, 3000, Number(match[1])]
    cachedWaVersion = version
    saveCachedWaVersion(version)
    log.info({ version, source: 'web' }, 'versi web WhatsApp terdeteksi')
    return version
  } catch (err) {
    log.warn({ err: err?.message || String(err) }, 'gagal ambil versi web WhatsApp')
  }

  const saved = readCachedWaVersion()
  if (saved) {
    cachedWaVersion = saved
    log.info({ version: saved, source: 'cache' }, 'versi web WhatsApp dipakai')
    return saved
  }

  return undefined
}

const rate = createRateLimiter({ max: config.rateMax, windowMs: config.rateWindowMs })

// Sound sticker memakai field proto yang belum dikenal Baileys rc14.
installAudioStickerPatch()

const router = createRouter({
  prefix: config.prefix,
  rate,
  ignoredJid: isIgnorableJid,
  botIds: () => {
    const me = sock?.authState?.creds?.me
    const user = sock?.user
    return [
      ...new Set(
        [me?.id, me?.lid, me?.phoneNumber, user?.id, user?.lid, user?.phoneNumber].filter(Boolean),
      ),
    ]
  },
  onError: (err, ctx) => {
    metrics.markError()
    log.error({ err: err?.message || String(err), cmd: ctx.cmd, jid: ctx.jid }, 'handler error')
  },
  onSendError: (err, ctx) => {
    log.warn({ err: err?.message || String(err), jid: ctx.jid }, 'send failed')
  },
})

registerCommands(router, { config, metrics })
warmupCommands(router)

function printPairingCode(code) {
  console.log(`\n╭──────────────────────────────╮`)
  console.log(`│  PAIRING CODE: ${String(code).padEnd(14)} │`)
  console.log(`╰──────────────────────────────╯`)
  console.log('WhatsApp → Setelan → Perangkat tertaut → Tautkan dengan nomor telepon.\n')
}

function handleReconnect(decision, gen) {
  if (stopping || gen !== generation || !decision) return

  if (decision === 'stop') {
    log.warn('Sesi tidak bisa dilanjutkan. Hapus folder auth_info lalu scan/pairing ulang.')
    return
  }

  clearTimeout(reconnectTimer)
  const wait = decision === 'now' ? 0 : Math.min(backoffMs + Math.floor(Math.random() * 250), 30_000)
  backoffMs = Math.min(backoffMs * 2, 30_000)

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    if (stopping || gen !== generation) return
    void start().catch((err) => {
      log.error({ err: err?.message || String(err) }, 'start gagal')
      handleReconnect('backoff', gen)
    })
  }, wait)
  // Timer ini sengaja tidak di-unref: harus menjaga event loop tetap hidup saat socket putus.
}

async function start() {
  const [{ state, saveCreds }, version] = await Promise.all([
    useMultiFileAuthState(config.authDir),
    resolveWaVersion(),
  ])

  const current = makeWASocket({
    ...(version ? { version } : {}),
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, baileysLog),
    },
    browser: Browsers.macOS('Chrome'),
    logger: baileysLog,
    syncFullHistory: false,
    markOnlineOnConnect: true,
    generateHighQualityLinkPreview: false,
    connectTimeoutMs: 15_000,
    defaultQueryTimeoutMs: 15_000,
    shouldIgnoreJid: (jid) => isIgnorableJid(jid),
    getMessage: async (key) => msgStore.get(messageKey(key)),
  })

  sock = current
  const gen = ++generation
  let connected = false

  const startupTimer = setTimeout(() => {
    if (stopping || gen !== generation || connected) return
    log.warn({ timeoutMs: STARTUP_TIMEOUT_MS }, 'connector belum open; paksa reconnect')
    void Promise.resolve(current.end?.()).catch(() => {})
    handleReconnect('now', gen)
  }, STARTUP_TIMEOUT_MS)
  startupTimer.unref?.()

  const armNotifyWatchdog = () => {
    clearTimeout(notifyWatchdog)
    if (stopping || gen !== generation || !NOTIFY_TIMEOUT_MS) return
    notifyWatchdog = setTimeout(() => {
      notifyWatchdog = null
      if (stopping || gen !== generation) return
      log.warn({ timeoutMs: NOTIFY_TIMEOUT_MS }, 'notify tidak masuk; paksa reconnect untuk sinkronisasi')
      void Promise.resolve(current.end?.()).catch(() => {})
      handleReconnect('now', gen)
    }, NOTIFY_TIMEOUT_MS)
    notifyWatchdog.unref?.()
  }

  const flow = createAuthFlow({
    config,
    log,
    disconnectReasons: DisconnectReason,
    renderQr: (qr) => {
      qrcode.generate(qr, { small: true })
      if (config.qrFile) {
        try {
          writeFileSync(config.qrFile, qr)
          log.info({ file: config.qrFile }, 'QR payload tersimpan')
        } catch (err) {
          log.warn({ err: err?.message }, 'gagal menyimpan QR payload')
        }
      }
    },
    printPairingCode,
    requestPairingCode: (socket, phone, customCode) =>
      socket.requestPairingCode(phone, customCode || undefined),
    onOpen: () => {
      metrics.markOpen()
      backoffMs = 500
      if (!current.authState?.creds?.registered) {
        current.authState.creds.registered = true
        void Promise.resolve(saveCreds()).catch(() => {})
      }
      log.info({ jid: current.authState?.creds?.me?.id }, 'terhubung')
      Promise.resolve(current.sendPresenceUpdate?.('available')).catch(() => {})
    },
  })

  current.ev.on('creds.update', saveCreds)

  current.ev.on('messages.upsert', ({ messages, type }) => {
    const afterActivation = (m) => isAfterActivation(m, ACTIVATED_AT)

    const batch =
      type === 'notify' || type === 'append' ? messages.filter(afterActivation) : []
    const interesting = messages.filter(
      (m) => m.key?.fromMe || extractText(m).startsWith(config.prefix),
    )

    log.info(
      {
        type,
        count: messages.length,
        accepted: batch.length,
        skipped: messages.length - batch.length,
        cutoff: ACTIVATED_AT,
        items: interesting.slice(0, 10).map((m) => ({
          jid: m.key?.remoteJid,
          fromMe: m.key?.fromMe,
          id: m.key?.id,
          participant: m.key?.participant,
          ts: Number(m.messageTimestamp || 0),
          text: extractText(m).slice(0, 40),
        })),
      },
      'messages.upsert',
    )

    if ((type === 'notify' || type === 'append') && !stopping) armNotifyWatchdog()
    if (!batch.length || stopping) return

    for (const message of batch) {
      const key = messageKey(message.key)
      if (processedIds.has(key)) continue
      markProcessed(key)
      msgStore.set(key, message.message)
      rememberSoundSticker(message)
      router.dispatch(message, current)
    }
  })

  current.ev.on('connection.update', (update) => {
    if (update?.connection === 'open') {
      connected = true
      clearTimeout(startupTimer)
      armNotifyWatchdog()
    } else if (update?.connection === 'close') {
      clearTimeout(startupTimer)
      clearTimeout(notifyWatchdog)
      notifyWatchdog = null
      const err = update?.lastDisconnect?.error
      log.warn(
        { status: err?.output?.statusCode, reason: err?.message, data: err?.data },
        'koneksi tertutup',
      )
    }

    void flow
      .onUpdate(update, current)
      .then((decision) => handleReconnect(decision, gen))
      .catch((err) => log.error({ err: err?.message || String(err) }, 'connection handler error'))
  })

  return current
}

export async function connect() {
  if (metricsTimer) return sock

  metricsTimer = startMetricsLogger(log, config.metricsIntervalMs)
  sweepTimer = setInterval(() => dedupe.sweep(), 60_000)
  sweepTimer.unref()

  await start()
  return sock
}

export function forceReconnect() {
  if (stopping) return
  clearTimeout(reconnectTimer)
  handleReconnect('backoff', generation)
}

export async function shutdown() {
  if (stopping) return
  stopping = true
  clearTimeout(reconnectTimer)
  if (sweepTimer) clearInterval(sweepTimer)
  if (metricsTimer) metricsTimer()
  log.info(metrics.snapshot(), 'shutdown')

  try {
    await sock?.end?.()
  } catch {
    // socket sudah tertutup
  }

  dedupe.clear()
  rate.clear()
  msgStore.clear()
  process.exit(0)
}

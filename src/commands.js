import { createHash, randomUUID } from 'node:crypto'
import { downloadContentFromMessage, downloadMediaMessage } from '@whiskeysockets/baileys'
import { buildHelp } from './help.js'
import { calculate, formatNumber, formatUptime, isGroupJid, matchesAnyIdentity, normalizeIdentitySet, normalizeJid, parseMediaRange, quotedContext, slugify } from './helpers.js'
import { makeImageSticker, makeRegularImage, makeQrImage, makeTextSticker, parseHttpUrl } from './media.js'
import { AUDIO_MIMETYPE, buildAudioClip, buildSoundSticker, findAudioMessage, installAudioStickerPatch, lookupSoundStickerAudio, sendSoundSticker } from './sound-sticker.js'
import { createTtlMap, messageKey, msgStore } from './state.js'

const TIME_FORMAT = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

const DATE_FORMAT = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

const notes = createTtlMap({ max: 500, ttlMs: 60 * 60_000 })
const noteKey = (jid, key) => `${jid}|${key}`

function mediaFromContent(content = {}) {
  const document = content.documentMessage
  return {
    audio: content.audioMessage ?? (document?.mimetype?.startsWith('audio/') ? document : null),
    video: content.videoMessage ?? content.ptvMessage ?? (document?.mimetype?.startsWith('video/') ? document : null),
    image: content.imageMessage ?? (document?.mimetype?.startsWith('image/') ? document : null),
  }
}

const isDownloadableAudio = (audio) => Boolean(audio && (audio.url || audio.directPath))

export function parseAudioOutputMode(value = '') {
  const mode = String(value ?? '').trim().toLowerCase()
  if (!mode) return 'vn'
  if (['vn', 'ptt', 'voice', 'voicenote', 'voice-note', 'v'].includes(mode)) return 'vn'
  if (['audio', 'file', 'a'].includes(mode)) return 'audio'
  if (['doc', 'document', 'dokumen', 'berkas', 'd'].includes(mode)) return 'doc'
  return null
}

function audioFileExtension(mimetype = '') {
  const value = String(mimetype).toLowerCase()
  if (value.includes('mpeg') || value.includes('mp3')) return 'mp3'
  if (value.includes('mp4') || value.includes('m4a')) return 'm4a'
  if (value.includes('webm')) return 'webm'
  if (value.includes('wav')) return 'wav'
  if (value.includes('amr')) return 'amr'
  return 'ogg'
}

function extractMentionedJids(message) {
  const content = message?.message
  if (!content) return []
  const types = [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'documentMessage',
    'audioMessage',
    'stickerMessage',
  ]
  for (const type of types) {
    const mentions = content?.[type]?.contextInfo?.mentionedJid
    if (mentions?.length) return mentions
  }
  return []
}

function botIdentitySet(sock) {
  return normalizeIdentitySet(sock?.user, sock?.authState?.creds?.me)
}

function senderIdentitySet(ctx) {
  const key = ctx.message?.key ?? {}
  const ids = normalizeIdentitySet(key.participant, key.participantAlt)
  // Pesan fromMe dikirim oleh akun bot sendiri (termasuk saat bot memakai
  // nomor pengguna). Identitas bot dipakai sebagai fallback.
  if (key.fromMe || !ids.size) {
    for (const id of botIdentitySet(ctx.sock)) ids.add(id)
  }
  if (!ids.size) ids.add(normalizeJid(ctx.jid))
  return ids
}

// Quote WhatsApp hanya membawa metadata stiker; audio sound sticker sering
// tidak ikut. Resolver ini mencoba quote dulu, lalu pesan asli dari cache
// in-memory / msgStore lewat stanzaId.
export function resolveQuotedAudio(quotedMessage, quotedKey, currentMessage = null, currentKey = null) {
  const candidates = []
  if (quotedMessage) candidates.push(quotedMessage)
  if (currentMessage) candidates.push(currentMessage)

  let partial = null
  for (const content of candidates) {
    const found = findAudioMessage(content)
    if (found && isDownloadableAudio(found)) {
      return { audio: found, key: quotedKey ?? currentKey ?? null }
    }
    if (found && !partial) partial = found
  }

  const id = quotedKey?.id ?? currentKey?.id
  if (id) {
    const key = {
      remoteJid: quotedKey?.remoteJid || currentKey?.remoteJid,
      id,
      fromMe: quotedKey?.fromMe ?? currentKey?.fromMe,
      participant: quotedKey?.participant ?? currentKey?.participant,
    }
    const cached = lookupSoundStickerAudio(key)
    if (cached) return { audio: cached, key }

    const original = msgStore.get(messageKey(key))
    const found = original ? findAudioMessage(original) : null
    if (found) return { audio: found, key }
  }

  return { audio: partial, key: quotedKey ?? currentKey ?? null }
}

async function downloadAudioBuffer(audioMessage, key, reuploadRequest) {
  if (!isDownloadableAudio(audioMessage)) throw new Error('Audio stiker tidak punya URL media.')
  try {
    return await downloadMediaMessage(
      { key: { ...key }, message: { audioMessage } },
      'buffer',
      {},
      { reuploadRequest },
    )
  } catch (error) {
    // downloadMediaMessage menolak media yang hanya punya directPath.
    if (!audioMessage.directPath && !audioMessage.url) throw error
    const stream = await downloadContentFromMessage(audioMessage, 'audio')
    const chunks = []
    for await (const chunk of stream) chunks.push(chunk)
    return Buffer.concat(chunks)
  }
}

const QUOTES = [
  'Konsisten kecil-kecilan mengalahkan intensitas sesekali.',
  'Kode yang sederhana lebih mudah dikejar kecepatannya.',
  'Ukur dulu, baru optimasi.',
  'Latensi terbaik adalah kerja yang tidak kamu lakukan.',
  'Satu tanggung jawab per handler, satu sumber kebenaran per state.',
  'Stabil itu fitur.',
  'Perbaiki jalur yang paling sering dipakai.',
  'Respons cepat dimulai sebelum pesan sampai.',
]

export function autoQrFromText(ctx, text) {
  const url = parseHttpUrl(text)
  if (!url) return false

  const caption = `QR: ${url.slice(0, 100)}${url.length > 100 ? '…' : ''}`
  Promise.resolve(makeQrImage(url)).then(
    (image) => ctx.send({ image, caption }),
    () => ctx.reply('Gagal membuat QR dari URL ini.'),
  )
  return true
}

export function warmupCommands(router) {
  calculate('(12+3)*4')
  slugify('halo dunia')
  formatUptime(1)
  formatNumber(1.5)

  const seen = new Set()
  const noop = () => {}
  const ctx = {
    sock: null,
    message: {},
    msg: {},
    jid: 'warmup@s.whatsapp.net',
    id: 'warmup',
    text: '',
    t0: process.hrtime.bigint(),
    cmd: 'warmup',
    args: [],
    latencyMs: () => 0,
    reply: noop,
    send: noop,
  }

  for (const handler of router.routes.values()) {
    if (seen.has(handler)) continue
    seen.add(handler)
    try {
      handler(ctx)
    } catch {
      // warmup tidak boleh menghentikan proses
    }
  }
}

export function registerCommands(router, { config, metrics } = {}) {
  installAudioStickerPatch()
  router.register(
    'help',
    (ctx) => ctx.reply(buildHelp(ctx.args, { prefix: config?.prefix ?? '.' })),
    'h',
    'menu',
  )

  router.register('ping', (ctx) => {
    const internal = ctx.latencyMs().toFixed(2)
    const timestamp = Number(ctx.message.messageTimestamp ?? 0) * 1000
    const waDelta = timestamp > 0 ? Math.max(0, Date.now() - timestamp) : 0
    return ctx.reply(`pong · internal ${internal}ms · wa-ts ${waDelta}ms · uptime ${Math.floor(process.uptime())}s`)
  }, 'p')

  router.register('stats', (ctx) => {
    const s = metrics?.snapshot?.() ?? {}
    return ctx.reply(
      [
        `calls: ${s.calls ?? 0} · commands: ${s.commands ?? 0} · errors: ${s.errors ?? 0}`,
        `internal p50/p95/max: ${s.p50ms ?? 0}/${s.p95ms ?? 0}/${s.maxms ?? 0} ms`,
        `ack p50/p95: ${s.ackP50ms ?? 0}/${s.ackP95ms ?? 0} ms`,
        `reconnect: ${s.reconnects ?? 0} · uptime: ${s.uptimeS ?? 0}s`,
      ].join('\n'),
    )
  })

  router.register('info', (ctx) => {
    const me = ctx.sock?.authState?.creds?.me
    return ctx.reply(
      [
        'wa-bot low-latency v1.3.1',
        `baileys: 7.0.0-rc14 · node: ${process.version}`,
        `bot: ${me?.id ?? '-'}${me?.lid ? ` (lid: ${me.lid})` : ''}`,
      ].join('\n'),
    )
  })

  router.register('mem', (ctx) => {
    const m = process.memoryUsage()
    const mb = (value) => `${(value / 1048576).toFixed(1)} MB`
    const cap = Number(String(process.env.NODE_OPTIONS ?? '').match(/--max-old-space-size=(\d+)/)?.[1] ?? 0)
    return ctx.reply(
      `heap ${mb(m.heapUsed)}/${mb(m.heapTotal)}${cap ? ` (cap ${cap.toFixed(0)} MB)` : ''} · rss ${mb(m.rss)} · ext ${mb(m.external)}`,
    )
  }, 'm')

  router.register('id', (ctx) => {
    const key = ctx.message.key
    return ctx.reply(
      `chat: ${key.remoteJid}\nsender: ${key.participant || key.participantAlt || key.remoteJidAlt || key.remoteJid}`,
    )
  })

  async function resolveGroupAdmin(ctx) {
    if (!isGroupJid(ctx.jid)) {
      await ctx.reply('Perintah ini hanya bisa dipakai di grup.')
      return null
    }
    if (!ctx.sock?.groupMetadata) {
      await ctx.reply('Fitur grup tidak tersedia pada socket ini.')
      return null
    }
    const meta = await ctx.sock.groupMetadata(ctx.jid)
    const identities = senderIdentitySet(ctx)
    const participant = meta.participants?.find((p) => matchesAnyIdentity(p, identities))
    if (!participant?.admin) {
      await ctx.reply('Perintah ini hanya untuk admin grup.')
      return null
    }
    return { meta, participant }
  }

  router.register('tagall', async (ctx) => {
    if (!isGroupJid(ctx.jid)) return ctx.reply('Perintah ini hanya bisa dipakai di grup.')
    if (!ctx.sock?.groupMetadata) return ctx.reply('Fitur grup tidak tersedia pada socket ini.')
    const meta = await ctx.sock.groupMetadata(ctx.jid)
    const jids = [...new Set((meta.participants ?? []).map((p) => p.id || p.jid).filter(Boolean))]
    if (!jids.length) return ctx.reply('Tidak ada member untuk di-tag.')
    const text = ctx.args.join(' ').trim() || 'Tag all'
    const mentions = jids.map((jid) => `@${String(jid).split('@')[0]}`).join(' ')
    return ctx.send({ text: `${text}\n\n${mentions}`, mentions: jids })
  })

  router.register('kick', async (ctx) => {
    const info = await resolveGroupAdmin(ctx)
    if (!info) return
    const { meta } = info

    // Grup modern memakai LID di participants[].id, sedangkan creds bot
    // menyimpan PN di me.id. Cocokkan semua identitas (id/lid/phoneNumber).
    const botIds = botIdentitySet(ctx.sock)
    const bot = meta.participants?.find((p) => matchesAnyIdentity(p, botIds))
    if (!bot?.admin) return ctx.reply('Bot belum jadi admin di grup ini.')

    const quoted = quotedContext(ctx.message)
    const candidates = normalizeIdentitySet(
      ...extractMentionedJids(ctx.message),
      quoted?.key?.participant,
      quoted?.key?.participantAlt,
    )

    const groupJid = normalizeJid(ctx.jid)
    const targets = []
    for (const identity of candidates) {
      const participant = meta.participants?.find((p) => matchesAnyIdentity(p, new Set([identity])))
      const jid = normalizeJid(participant?.id || identity)
      if (!jid || jid === groupJid) continue
      if (matchesAnyIdentity({ id: jid }, botIds)) continue
      if (!targets.includes(jid)) targets.push(jid)
    }

    if (!targets.length) return ctx.reply('Sebut target: reply pesan member atau .kick @mention')
    try {
      const results = await ctx.sock.groupParticipantsUpdate(ctx.jid, targets, 'remove')
      const failed = (Array.isArray(results) ? results : []).filter(
        (result) => String(result?.status ?? '200') !== '200',
      )
      if (failed.length) {
        const failedJids = failed.map((result) => normalizeJid(result.jid)).filter(Boolean)
        const statuses = [...new Set(failed.map((result) => result.status).filter(Boolean))].join(', ')
        const mentions = failedJids.map((jid) => `@${jid.split('@')[0]}`).join(', ')
        return ctx.reply(`Gagal kick ${mentions}${statuses ? ` (status ${statuses})` : ''}.`, {
          mentions: failedJids,
        })
      }
      return ctx.reply(`Berhasil kick ${targets.map((jid) => `@${jid.split('@')[0]}`).join(', ')}`, {
        mentions: targets,
      })
    } catch (err) {
      return ctx.reply(`Gagal kick: ${err?.message || 'tidak diketahui'}`)
    }
  })

  router.register('uptime', (ctx) => ctx.reply(`uptime ${formatUptime(process.uptime())}`), 'up')
  router.register('time', (ctx) => ctx.reply(`WIB ${TIME_FORMAT.format(new Date())}`))
  router.register('date', (ctx) => ctx.reply(DATE_FORMAT.format(new Date())))
  router.register('alive', (ctx) => ctx.reply(`ALIVE ✓ · ${ctx.latencyMs().toFixed(2)}ms`))

  router.register('echo', (ctx) => ctx.reply(ctx.args.join(' ').slice(0, 500) || '(kosong)'), 'e')
  router.register('upper', (ctx) => ctx.reply(ctx.args.join(' ').slice(0, 500).toUpperCase() || '(kosong)'))
  router.register('lower', (ctx) => ctx.reply(ctx.args.join(' ').slice(0, 500).toLowerCase() || '(kosong)'))
  router.register('reverse', (ctx) =>
    ctx.reply(Array.from(ctx.args.join(' ').slice(0, 500)).reverse().join('') || '(kosong)'),
  )

  router.register('count', (ctx) => {
    const text = ctx.args.join(' ')
    const words = text.trim() ? text.trim().split(/\s+/).length : 0
    return ctx.reply(`char: ${Array.from(text).length} · kata: ${words} · byte: ${Buffer.byteLength(text)}`)
  })

  router.register('slug', (ctx) => ctx.reply(slugify(ctx.args.join(' ')) || '(kosong)'))

  router.register('calc', (ctx) => {
    const raw = ctx.args.join(' ')
    if (!raw) return ctx.reply('Contoh: .calc (12+3)*4')
    try {
      const result = calculate(raw)
      if (result === null) return ctx.reply('Ekspresi tidak valid. Contoh: .calc (12+3)*4')
      return ctx.reply(formatNumber(result))
    } catch (err) {
      return ctx.reply(`Gagal: ${err.message}`)
    }
  })

  router.register('random', (ctx) => {
    const nums = ctx.args.map(Number)
    let min = 1
    let max = 100

    if (nums.length === 1) max = nums[0]
    else if (nums.length >= 2) {
      min = nums[0]
      max = nums[1]
    }

    if (!Number.isFinite(min) || !Number.isFinite(max)) return ctx.reply('Contoh: .random 1 100')
    min = Math.trunc(min)
    max = Math.trunc(max)
    if (min > max) [min, max] = [max, min]
    if (max - min > 1_000_000) return ctx.reply('Rentang terlalu besar (maks 1.000.000).')

    return ctx.reply(String(min + Math.floor(Math.random() * (max - min + 1))))
  }, 'rand')

  router.register('pick', (ctx) =>
    ctx.args.length
      ? ctx.reply(ctx.args[Math.floor(Math.random() * ctx.args.length)])
      : ctx.reply('Contoh: .pick apel pisang mangga'),
  )

  router.register('coin', (ctx) => ctx.reply(Math.random() < 0.5 ? 'Kepala' : 'Ekor'))
  router.register('uuid', (ctx) => ctx.reply(randomUUID()))
  router.register('quote', (ctx) => ctx.reply(QUOTES[Math.floor(Math.random() * QUOTES.length)]))

  router.register('b64', (ctx) => ctx.reply(Buffer.from(ctx.args.join(' '), 'utf8').toString('base64')), 'base64')

  router.register('unb64', (ctx) => {
    const raw = ctx.args.join(' ').replace(/\s/g, '')
    if (!raw) return ctx.reply('Contoh: .unb64 aGVsbG8=')
    const value = Buffer.from(raw, 'base64').toString('utf8')
    const valid = Buffer.from(value, 'utf8').toString('base64').replace(/=+$/, '') === raw.replace(/=+$/, '')
    return ctx.reply(valid ? value || '(kosong)' : 'Base64 tidak valid.')
  })

  router.register('sha256', (ctx) =>
    ctx.reply(createHash('sha256').update(ctx.args.join(' ')).digest('hex')),
  )

  router.register('save', (ctx) => {
    const [key, ...rest] = ctx.args
    if (!key || !rest.length) return ctx.reply('Contoh: .save beli susu')
    notes.set(noteKey(ctx.jid, key.toLowerCase()), rest.join(' ').slice(0, 1000))
    return ctx.reply(`Tersimpan: ${key}`)
  })

  router.register('get', (ctx) => {
    const key = ctx.args[0]?.toLowerCase()
    if (!key) return ctx.reply('Contoh: .get beli')
    return ctx.reply(notes.get(noteKey(ctx.jid, key)) ?? `Tidak ada catatan "${key}".`)
  })

  router.register('del', (ctx) => {
    const key = ctx.args[0]?.toLowerCase()
    if (!key) return ctx.reply('Contoh: .del beli')
    return ctx.reply(notes.delete(noteKey(ctx.jid, key)) ? `Dihapus: ${key}` : `Tidak ada catatan "${key}".`)
  })

  router.register('notes', (ctx) => {
    const prefix = `${ctx.jid}|`
    const keys = notes.keys().filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
    return ctx.reply(keys.length ? `Catatan: ${keys.join(', ')}` : 'Belum ada catatan.')
  })

  router.register('qr', (ctx) => {
    const url = parseHttpUrl(ctx.args.join(' '))
    if (!url) return ctx.reply('Kirim URL http/https. Contoh: .qr https://contoh.com')

    const caption = `QR: ${url.slice(0, 100)}${url.length > 100 ? '…' : ''}`
    return Promise.resolve(makeQrImage(url)).then(
      (image) => ctx.send({ image, caption }),
      (err) => ctx.reply(`Gagal membuat QR: ${err?.message || 'tidak diketahui'}`),
    )
  }, 'qrcode')

  router.register('sticker', async (ctx) => {
    const quoted = quotedContext(ctx.message)
    const target = quoted?.message ? quoted : ctx.message
    const document = target.message?.documentMessage
    const media =
      target.message?.imageMessage ??
      target.message?.stickerMessage ??
      (document?.mimetype?.startsWith('image/') ? document : null)

    if (media) {
      try {
        const downloaded = await downloadMediaMessage(target, 'buffer', {}, {
          reuploadRequest: ctx.sock.updateMediaMessage,
        })
        return ctx.send({ sticker: await makeImageSticker(downloaded) })
      } catch (err) {
        return ctx.reply(`Gagal membuat sticker: ${err?.message || 'tidak diketahui'}`)
      }
    }

    const text = ctx.args.join(' ').trim()
    if (!text) return ctx.reply('Kirim/reply gambar dengan caption .sticker, atau .sticker <teks>.')

    try {
      return ctx.send({ sticker: await makeTextSticker(text.slice(0, 160)) })
    } catch (err) {
      return ctx.reply(`Gagal membuat sticker teks: ${err?.message || 'tidak diketahui'}`)
    }
  }, 's')

  router.register('rsticker', async (ctx) => {
    const quoted = quotedContext(ctx.message)
    const replyMsg = ctx.message?.replyMessage

    // quotedContext returns { message: innerMessage, key: {...} }
    // replyMsg is already inner message
    // For caption case, use ctx.message (wrapper with .message property)

    const sources = []

    if (quoted?.message) {
      sources.push(quoted)  // wrapper object with .message property
    }
    if (replyMsg && replyMsg !== quoted?.message) {
      sources.push({ message: replyMsg })  // wrap in object
    }

    // For caption case (no reply), use ctx.message directly
    if (!quoted?.message && !replyMsg) {
      sources.push(ctx.message)
    }

    // Find first source with media
    let mediaNode = null
    for (const node of sources) {
      const msg = node.message
      if (!msg) continue
      const doc = msg.documentMessage
      const media = msg.imageMessage ??
        msg.stickerMessage ??
        (doc?.mimetype?.startsWith('image/') ? doc : null)
      if (media) {
        mediaNode = node
        break
      }
    }

    if (!mediaNode) return ctx.reply('Reply gambar atau kirim gambar dengan caption .rsticker.')

    const download = (node) => downloadMediaMessage(node, 'buffer', {}, {
      reuploadRequest: ctx.sock.updateMediaMessage,
    })

    // Try each source
    for (const node of sources) {
      try {
        const downloaded = await download(node)
        return ctx.send({ image: await makeRegularImage(downloaded) })
      } catch (_) {
        continue
      }
    }

    // Fallback: fetch by key
    const fetchKey = quoted?.key
    if (fetchKey?.id) {
      try {
        const fetched = await ctx.sock.fetchMessage(fetchKey.remoteJid || ctx.message.key.remoteJid, {
          id: fetchKey.id,
          fromMe: fetchKey.fromMe,
        })
        if (fetched?.message) {
          const downloaded = await download(fetched)
          return ctx.send({ image: await makeRegularImage(downloaded) })
        }
      } catch (_) {}
    }

    return ctx.reply('Gagal membuat gambar: tidak dapat mengunduh media')
  }, 'S')

  router.register('raudio', async (ctx) => {
    const mode = parseAudioOutputMode(ctx.args[0])
    if (!mode) {
      return ctx.reply('Mode tidak dikenal. Pilih: .raudio vn (voice note), .raudio audio, atau .raudio doc.')
    }

    const quoted = quotedContext(ctx.message)
    const quotedMessage = quoted?.message ?? null
    const quotedKey = quoted?.key ?? null
    const currentKey = ctx.message?.key ?? null

    const stickerMsg = quotedMessage?.stickerMessage ?? null
    const hasAudioSticker = Boolean(
      stickerMsg ||
      findAudioMessage(quotedMessage) ||
      findAudioMessage(ctx.message?.message),
    )

    const { audio: audioMsg, key: sourceKey } = resolveQuotedAudio(
      quotedMessage,
      quotedKey,
      ctx.message?.message,
      currentKey,
    )

    if (!audioMsg) {
      if (!hasAudioSticker) return ctx.reply('Reply stiker audio dengan .raudio')
      return ctx.reply('Stiker ini bukan stiker audio atau audionya tidak ikut terkirim di quote. Reply stiker aslinya lalu jalankan .raudio lagi.')
    }

    if (!isDownloadableAudio(audioMsg)) {
      return ctx.reply('Audio stiker tidak ikut terkirim di quote dan belum ada di cache. Reply stiker aslinya (yang masih ada di chat) lalu jalankan .raudio lagi.')
    }

    const key = {
      remoteJid: sourceKey?.remoteJid || quotedKey?.remoteJid || ctx.message.key.remoteJid,
      id: sourceKey?.id || quotedKey?.id || ctx.message.key.id,
      fromMe: sourceKey?.fromMe ?? quotedKey?.fromMe,
      participant: sourceKey?.participant ?? quotedKey?.participant,
    }

    try {
      const buf = await downloadAudioBuffer(audioMsg, key, ctx.sock.updateMediaMessage)
      const mimetype = audioMsg.mimetype || AUDIO_MIMETYPE
      if (mode === 'doc') {
        return ctx.send({
          document: buf,
          mimetype,
          fileName: `raudio-${Date.now()}.${audioFileExtension(mimetype)}`,
        })
      }
      return ctx.send({
        audio: buf,
        mimetype,
        ptt: mode === 'vn',
        seconds: audioMsg.seconds,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return ctx.reply(`Gagal mengambil audio: ${reason}`)
    }
  }, 'ra', 'extractaudio')

  router.register('asticker', async (ctx) => {
    // --- DAPATKAN QUOTED MESSAGE (wrapper node + konten) ---
    const quotedFromContext = quotedContext(ctx.message) // { message, key } atau null
    const quotedNode = quotedFromContext
      ?? (ctx.message?.replyMessage ? { message: ctx.message.replyMessage, key: {} } : null)
    const quotedContent = quotedNode?.message ?? null
    const currentMedia = mediaFromContent(ctx.message?.message)
    const quotedMedia = quotedContent ? mediaFromContent(quotedContent) : null
    const image = currentMedia.image

    // --- AMBIL SOURCE AUDIO/VIDEO DARI QUOTED ---
    let quotedSource = quotedMedia?.audio ?? quotedMedia?.video ?? null
    if (!quotedSource && quotedMedia?.documentMessage) {
      const doc = quotedMedia.documentMessage
      if (doc?.mimetype?.startsWith('audio/')) quotedSource = doc
    }
    const source = quotedSource ?? currentMedia.audio ?? currentMedia.video

    let range = parseMediaRange(ctx.args, { maxDuration: 30 })
    if (!range.duration && quotedSource) range.duration = 30

    if (!range) {
      return ctx.reply('Format: .asticker [mulai] [durasi]. Contoh: .asticker 1:30 10 atau .asticker 10.')
    }
    if (!quotedNode) {
      return ctx.reply('Reply voice note/audio/video dengan caption .asticker, atau kirim video dengan caption .asticker.')
    }
    if (!source) {
      return ctx.reply('Reply voice note/audio/video/dokumen audio dengan caption .asticker, atau kirim video dengan caption .asticker.')
    }
    if (!ctx.sock?.relayMessage || !ctx.sock?.waUploadToServer) {
      return ctx.reply('Sound sticker tidak tersedia pada socket ini.')
    }

    const download = (node) => downloadMediaMessage(node, 'buffer', {}, {
      reuploadRequest: ctx.sock.updateMediaMessage,
    })

    try {
      let prepared

      // Bangun buffer sumber: prioritaskan quotedNode bila ada audio/video
      let sourceBuffer
      if (quotedSource && quotedNode) {
        try {
          sourceBuffer = await download(quotedNode)
        } catch (_) {
          sourceBuffer = await download(ctx.message)
        }
      } else {
        sourceBuffer = await download(ctx.message)
      }

      if (image && quotedSource) {
        const imageBuffer = await download(ctx.message)
        prepared = await buildSoundSticker(sourceBuffer, {
          kind: 'audio',
          image: imageBuffer,
          startSeconds: range.start,
          maxSeconds: range.duration ?? undefined,
        })
      } else {
        let kind = 'video'
        if (quotedSource) {
          if (quotedMedia?.audio) kind = 'audio'
          else if (quotedMedia?.video) kind = 'video'
        } else if (currentMedia.video) {
          kind = 'video'
        } else if (currentMedia.audio) {
          kind = 'audio'
        }
        prepared = await buildSoundSticker(sourceBuffer, {
          kind,
          startSeconds: range.start,
          maxSeconds: range.duration ?? undefined,
        })
      }

      await sendSoundSticker(ctx.sock, ctx.jid, prepared)
      return undefined
    } catch (err) {
      // Tangani error "Media tidak memiliki track audio" dan "No valid media URL"
      if (err?.message === 'Media tidak memiliki track audio.' || err?.message.includes('No valid media URL')) {
        const hasVideo = quotedMedia?.video || currentMedia.video
        if (hasVideo) {
          return ctx.reply('Pesan ter-quote berupa video tanpa track audio yang terclear. Ketik .asticker dengan voice note lain yang memiliki suara, atau kirim video dengan caption .asticker untuk stiker animasi.')
        }
        return ctx.reply('Suara tidak terdeteksi atau tidak dapat diunduh dari pesan yang di-reply. Pastikan kamu reply voice note yang memiliki track audio (bukan hanya gambar), lalu kirim .asticker lagi.')
      }
      return ctx.reply(`Gagal membuat sound sticker: ${err?.message || 'tidak diketahui'}`)
    }
  }, 'audiosticker', 'soundsticker', 'audio-sticker')

  router.register('ptt', async (ctx) => {
    const quoted = quotedContext(ctx.message)
    const currentMedia = mediaFromContent(ctx.message?.message)
    const quotedMedia = quoted ? mediaFromContent(quoted.message) : null
    const quotedSource = quotedMedia?.audio ?? quotedMedia?.video ?? null
    const source = quotedSource ?? currentMedia.audio ?? currentMedia.video
    const range = ctx.args.length
      ? parseMediaRange(ctx.args, { maxDuration: 60 })
      : { start: 0, duration: null }

    if (!range) {
      return ctx.reply(
        'Mode atur salah. Format: .ptt <durasi> atau .ptt <mulai> <durasi>. ' +
          'Contoh: .ptt 15 atau .ptt 1:30 15. Mode cepat: .ptt tanpa argumen.',
      )
    }
    if (!source) return ctx.reply('Reply voice note/audio/video lalu kirim .ptt.')
    if (!ctx.sock?.sendMessage) return ctx.reply('Voice note tidak tersedia pada socket ini.')

    try {
      const node = quotedSource ? quoted : ctx.message
      const downloaded = await downloadMediaMessage(node, 'buffer', {}, {
        reuploadRequest: ctx.sock.updateMediaMessage,
      })
      const { audio } = await buildAudioClip(downloaded, {
        startSeconds: range.start,
        maxSeconds: range.duration ?? 60,
      })
      return ctx.send({ audio, ptt: true, mimetype: AUDIO_MIMETYPE })
    } catch (err) {
      return ctx.reply(`Gagal membuat voice note: ${err?.message || 'tidak diketahui'}`)
    }
  }, 'voice', 'voice-note', 'vn')

  router.register('td', async (ctx) => {
    const input = ctx.args.join(' ').trim()
    const match = input.match(/https?:\/\/\S+/i)
    if (!match) return ctx.reply('Format: .td <link tiktok>')

    const url = match[0].replace(/[)>,"']+$/g, '')
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 15_000)
      let data
      try {
        const res = await fetch('https://www.tikwm.com/api/', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: `url=${encodeURIComponent(url)}`,
          signal: controller.signal,
        })
        data = await res.json()
      } finally {
        clearTimeout(timer)
      }

      if (data?.code !== 0 || !data?.data?.play) {
        return ctx.reply(`Gagal mengambil video: ${data?.msg || 'link tidak valid'}`)
      }

      const videoUrl = data.data.hdplay || data.data.play
      const vController = new AbortController()
      const vTimer = setTimeout(() => vController.abort(), 60_000)
      let video
      try {
        const vRes = await fetch(videoUrl, { signal: vController.signal })
        if (!vRes.ok) throw new Error(`HTTP ${vRes.status}`)
        video = Buffer.from(await vRes.arrayBuffer())
      } finally {
        clearTimeout(vTimer)
      }

      const title = String(data.data.title || '').trim().slice(0, 200)
      return ctx.send({ video, mimetype: 'video/mp4', caption: title || undefined })
    } catch (err) {
      return ctx.reply(`Gagal download TikTok: ${err?.name === 'AbortError' ? 'timeout' : err?.message || 'tidak diketahui'}`)
    }
  }, 'tiktok', 'tt', 'tiktokdl')

  router.register('unknown', (ctx) => ctx.reply(`Perintah ".${ctx.cmd}" tidak dikenal. Ketik .help.`))

  return router
}

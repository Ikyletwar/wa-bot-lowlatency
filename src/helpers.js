const ESCAPE_RE = /[.*+?^${}()|[\]\\]/g

const escapeRegExp = (value) => String(value).replace(ESCAPE_RE, '\\$&')

function unwrap(message) {
  let current = message?.message
  for (let depth = 0; depth < 5 && current; depth++) {
    if (
      current.conversation ||
      current.extendedTextMessage?.text ||
      current.imageMessage?.caption ||
      current.videoMessage?.caption
    ) {
      return current
    }
    current =
      current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.audioStickerMessage?.message
  }
  return message?.message ?? null
}

export function extractText(message) {
  const content = unwrap(message)
  return (
    content?.conversation ??
    content?.extendedTextMessage?.text ??
    content?.imageMessage?.caption ??
    content?.videoMessage?.caption ??
    ''
  )
}

export function isGroupJid(jid) {
  return String(jid ?? '').endsWith('@g.us')
}

export function normalizeJid(jid) {
  return String(jid ?? '').replace(/:\d+@/, '@')
}

// Kumpulkan semua identitas (PN, LID, phoneNumber) dari contact/key/string.
// Grup WhatsApp modern bisa memakai LID sebagai `participants[].id` sementara
// creds bot menyimpan PN di `me.id`, jadi perbandingan identitas harus luas.
export function normalizeIdentitySet(...values) {
  const out = new Set()
  const add = (value) => {
    if (!value) return
    if (typeof value === 'object') {
      for (const field of [value.id, value.lid, value.phoneNumber, value.jid]) add(field)
      return
    }
    out.add(normalizeJid(value))
  }
  for (const value of values) add(value)
  return out
}

export function matchesAnyIdentity(contact, identities) {
  if (!contact) return false
  const set = identities instanceof Set ? identities : normalizeIdentitySet(identities)
  return [contact.id, contact.lid, contact.phoneNumber, contact.jid]
    .filter(Boolean)
    .some((value) => set.has(normalizeJid(value)))
}

export function isSelfJid(jid, botIds = []) {
  const target = normalizeJid(jid)
  return Boolean(target) && botIds.some((id) => normalizeJid(id) === target)
}

export function isIgnorableJid(jid) {
  const value = String(jid ?? '')
  return (
    value.endsWith('@broadcast') ||
    value.endsWith('@newsletter') ||
    value.endsWith('@status') ||
    value === ''
  )
}

export function makeMentionMatcher(botIds = []) {
  const locals = [...new Set(botIds.filter(Boolean).map((id) => String(id).split('@')[0]))]
  const ids = new Set(botIds.filter(Boolean))
  const re = locals.length ? new RegExp(`@(?:${locals.map(escapeRegExp).join('|')})(?![0-9])`) : null

  return (message) => {
    const mentioned = message?.message?.extendedTextMessage?.contextInfo?.mentionedJid ?? []
    if (mentioned.some((id) => ids.has(id))) return true
    return re ? re.test(extractText(message)) : false
  }
}

let matcherCache = { key: '', matcher: null }

export function getMentionMatcher(botIds = []) {
  const key = botIds.filter(Boolean).join('|')
  if (key !== matcherCache.key) {
    matcherCache = { key, matcher: makeMentionMatcher(botIds) }
  }
  return matcherCache.matcher
}

const AUTO_REPLIES = [
  [/\b(halo|hai|hello|hi)\b/i, 'Hai! Ketik .help untuk melihat perintah.'],
  [/\b(dokumentasi|docs|bantuan)\b/i, 'Bantuan cepat: .help'],
]

export function autoReply(text) {
  for (const [re, answer] of AUTO_REPLIES) if (re.test(String(text ?? ''))) return answer
  return null
}

export function formatUptime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  return [days && `${days}d`, hours && `${hours}h`, minutes && `${minutes}m`, `${rest}s`]
    .filter(Boolean)
    .join(' ')
}

export function formatNumber(value) {
  if (!Number.isFinite(value)) return 'NaN'
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(8)))
}

const CALC_ALLOWED_RE = /^[0-9+\-*/().%]+$/
const CALC_DIGIT_RE = /[0-9.]/

export function calculate(expression) {
  const src = String(expression ?? '').replace(/\s+/g, '')
  if (!src || src.length > 120 || !CALC_ALLOWED_RE.test(src)) return null

  let pos = 0
  const peek = () => src[pos]

  const parseExpression = () => {
    let value = parseTerm()
    while (peek() === '+' || peek() === '-') {
      const op = src[pos++]
      const right = parseTerm()
      value = op === '+' ? value + right : value - right
    }
    return value
  }

  const parseTerm = () => {
    let value = parseFactor()
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = src[pos++]
      const right = parseFactor()
      if ((op === '/' || op === '%') && right === 0) throw new Error('pembagian dengan nol')
      value = op === '*' ? value * right : op === '/' ? value / right : value % right
    }
    return value
  }

  const parseFactor = () => {
    if (peek() === '+') {
      pos++
      return parseFactor()
    }
    if (peek() === '-') {
      pos++
      return -parseFactor()
    }
    if (peek() === '(') {
      pos++
      const value = parseExpression()
      if (peek() !== ')') throw new Error('kurung tidak seimbang')
      pos++
      return value
    }
    const start = pos
    while (pos < src.length && CALC_DIGIT_RE.test(src[pos])) pos++
    if (start === pos) throw new Error('angka tidak valid')
    const value = Number(src.slice(start, pos))
    if (!Number.isFinite(value)) throw new Error('angka tidak valid')
    return value
  }

  const result = parseExpression()
  if (pos !== src.length || !Number.isFinite(result)) return null
  return result
}

export function slugify(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
}

function parseClock(value) {
  const text = String(value ?? '').trim()
  if (/^\d+$/.test(text)) return Number(text)
  const clock = /^(\d+):([0-5]\d)$/.exec(text)
  if (!clock) return null
  return Number(clock[1]) * 60 + Number(clock[2])
}

export function parseMediaRange(args = [], { maxDuration = 60 } = {}) {
  if (!Array.isArray(args)) return null
  if (args.length > 2) return null
  if (!args.length) return { start: 0, duration: null }

  const first = parseClock(args[0])
  if (first === null || first < 0) return null

  let start = 0
  let duration = first

  if (args.length === 2 || String(args[0]).includes(':')) {
    start = first
    duration = args.length === 2 ? parseClock(args[1]) : null
    if (args.length === 2 && (duration === null || duration <= 0)) return null
  }

  if (duration !== null) duration = Math.max(1, Math.min(duration, maxDuration))
  return { start, duration }
}

export function isAfterActivation(message, activationTs) {
  const raw = message?.messageTimestamp
  const ts =
    raw && typeof raw === 'object' && typeof raw.toNumber === 'function'
      ? raw.toNumber()
      : Number(raw ?? 0)
  return Number.isFinite(ts) && ts >= activationTs
}

export function quotedContext(message) {
  const m = message?.message
  if (!m) return null
  // Cek berbagai tipe pesan WhatsApp untuk menemukan contextInfo.quotedMessage
  const types = [
    'conversation',
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
    'contactMessage',
    'locationMessage',
    'reactMessage',
    'protocolMessage',
  ]
  for (const type of types) {
    const content = m[type]
    if (!content) continue
    const ctx = content?.contextInfo
    if (ctx?.quotedMessage) {
      return {
        message: ctx.quotedMessage,
        key: {
          remoteJid: ctx.remoteJid || undefined,
          id: ctx.stanzaId,
          fromMe: Boolean(ctx.fromMe),
          participant: ctx.participant || ctx.participantAlt,
        },
      }
    }
  }
  return null
}

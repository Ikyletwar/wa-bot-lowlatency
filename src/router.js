import { randomUUID } from 'node:crypto'
import { extractText, isGroupJid, isSelfJid } from './helpers.js'
import { dedupe } from './state.js'
import { metrics } from './metrics.js'

export function parseCommand(text, prefix = '.') {
  const value = String(text ?? '').trim()
  if (!value || !prefix.includes(value[0])) return null

  const body = value.slice(1)
  if (!body) return null

  const split = body.search(/\s/)
  const head = split === -1 ? body : body.slice(0, split)
  if (!head) return null

  const args = split === -1 ? [] : body.slice(split).trim().split(/\s+/).filter(Boolean)
  return { cmd: head.toLowerCase(), args }
}

export function createRouter({
  prefix = '.',
  rate,
  dedupeMap = dedupe,
  ignoredJid,
  botIds,
  onError,
  onSendError,
} = {}) {
  const routes = new Map()
  const sentIds = new Set()
  const MAX_SENT_IDS = 2000

  function markSent(id) {
    if (!id) return
    sentIds.add(id)
    if (sentIds.size > MAX_SENT_IDS) sentIds.delete(sentIds.values().next().value)
  }

  function send(ctx, payload, extra) {
    metrics.observe(ctx.latencyMs())
    const messageId = randomUUID()
    markSent(messageId)
    const promise = ctx.sock.sendMessage(ctx.jid, payload, {
      quoted: ctx.msg,
      ...(extra ?? {}),
      messageId,
    })
    Promise.resolve(promise).then(
      () => metrics.observeAck(ctx.t0),
      (err) => {
        metrics.markError()
        onSendError?.(err, ctx)
      },
    )
    return promise
  }

  function invoke(handler, ctx) {
    try {
      const result = handler(ctx)
      if (result && typeof result.then === 'function') result.catch((err) => onError?.(err, ctx))
    } catch (err) {
      onError?.(err, ctx)
    }
  }

  function dispatch(message, sock) {
    const t0 = process.hrtime.bigint()
    const jid = message?.key?.remoteJid
    const ids = botIds?.() ?? []
    const fromMe = Boolean(message?.key?.fromMe)

    if (!jid || ignoredJid?.(jid)) return false
    if (fromMe && (sentIds.has(message.key.id) || (!isSelfJid(jid, ids) && !isGroupJid(jid)))) return false

    const text = extractText(message)
    if (!text.trim()) return false

    const parsed = parseCommand(text, prefix)
    if (!parsed) return false

    const id = message.key.id || `${jid}:${text.length}:${text.slice(0, 40)}`
    if (!dedupeMap.add(id)) return false
    if (rate && !rate.allow(jid)) return false

    const ctx = {
      sock,
      message,
      msg: message,
      jid,
      id,
      text,
      t0,
      cmd: '',
      args: [],
      latencyMs: () => Number(process.hrtime.bigint() - t0) / 1e6,
      reply: (value, extra) => send(ctx, { text: String(value ?? '') }, extra),
      send: (payload, extra) => send(ctx, payload, extra),
    }

    ctx.cmd = parsed.cmd
    ctx.args = parsed.args
    metrics.markCommand()

    const handler = routes.get(parsed.cmd) ?? routes.get('unknown')
    if (!handler) return false

    invoke(handler, ctx)
    return true
  }

  return {
    dispatch,
    routes,
    register(name, handler, ...aliases) {
      for (const key of [name, ...aliases]) routes.set(String(key).toLowerCase(), handler)
    },
  }
}

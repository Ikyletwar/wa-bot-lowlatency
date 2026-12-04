import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRouter, parseCommand } from '../src/router.js'
import { createRateLimiter, createTtlMap } from '../src/state.js'

function makeMessage(text, options = {}) {
  const {
    id = 'msg-1',
    jid = '628111@s.whatsapp.net',
    fromMe = false,
    group = false,
    mention = false,
  } = options

  const message = group
    ? {
        extendedTextMessage: {
          text,
          contextInfo: mention
            ? { mentionedJid: ['628999@s.whatsapp.net'] }
            : {},
        },
      }
    : { conversation: text }

  return {
    key: { remoteJid: group ? '628999-123@g.us' : jid, id, fromMe },
    message,
    messageTimestamp: Math.floor(Date.now() / 1000),
  }
}

function setup(options = {}) {
  const sent = []
  const sock = {
    sendMessage: async (jid, payload, extra) => {
      sent.push({ jid, payload, extra })
      return { key: { id: extra?.messageId, remoteJid: jid } }
    },
  }
  const router = createRouter({
    dedupeMap: createTtlMap(),
    rate: createRateLimiter({ max: 20, windowMs: 10_000 }),
    botIds: () => ['628999@s.whatsapp.net'],
    ...options,
  })
  return { router, sock, sent }
}

test('parseCommand mendukung prefix, case-insensitive, dan args', () => {
  assert.deepEqual(parseCommand('.ping'), { cmd: 'ping', args: [] })
  assert.deepEqual(parseCommand(' /ECHO  halo dunia '), null)
  assert.deepEqual(parseCommand(' /ECHO  halo dunia ', '/'), {
    cmd: 'echo',
    args: ['halo', 'dunia'],
  })
  assert.equal(parseCommand('halo bot'), null)
})

test('dispatch meneruskan perintah ke handler dan mengirim balasan', () => {
  const { router, sock, sent } = setup()
  let seen = null
  router.register('ping', (ctx) => {
    seen = ctx
    return ctx.reply('pong')
  })

  const handled = router.dispatch(makeMessage('.ping'), sock)

  assert.equal(handled, true)
  assert.equal(seen.cmd, 'ping')
  assert.deepEqual(seen.args, [])
  assert.equal(sent.length, 1)
  assert.equal(sent[0].payload.text, 'pong')
})

test('dedupe mencegah balasan ganda untuk id pesan sama', () => {
  const { router, sock } = setup()
  let calls = 0
  router.register('ping', (ctx) => {
    calls++
    return ctx.reply('pong')
  })

  const message = makeMessage('.ping', { id: 'same-id' })
  router.dispatch(message, sock)
  router.dispatch(message, sock)

  assert.equal(calls, 1)
})

test('rate limiter menolak pesan setelah kuota habis', () => {
  const { router, sock } = setup({ rate: createRateLimiter({ max: 1, windowMs: 10_000 }) })
  let calls = 0
  router.register('ping', (ctx) => {
    calls++
    return ctx.reply('pong')
  })

  router.dispatch(makeMessage('.ping', { id: 'a' }), sock)
  router.dispatch(makeMessage('.ping', { id: 'b' }), sock)

  assert.equal(calls, 1)
})

test('grup merespons .ping tanpa mention', () => {
  const { router, sock, sent } = setup()
  router.register('ping', (ctx) => ctx.reply('pong'))

  assert.equal(router.dispatch(makeMessage('.ping', { id: 'g1', group: true, mention: false }), sock), true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].payload.text, 'pong')
})

test('teks tanpa prefix diabaikan tanpa balasan', () => {
  const { router, sock, sent } = setup({ autoReply: (text) => (text.includes('halo') ? 'Hai!' : null) })

  assert.equal(router.dispatch(makeMessage('halo bot'), sock), false)
  assert.equal(sent.length, 0)
})

test('pesan fromMe di chat lain diabaikan', () => {
  const { router, sock, sent } = setup()
  router.register('ping', (ctx) => ctx.reply('pong'))

  assert.equal(router.dispatch(makeMessage('.ping', { fromMe: true }), sock), false)
  assert.equal(sent.length, 0)
})

test('self-chat dari nomor sendiri (fromMe) tetap diproses', () => {
  const { router, sock, sent } = setup({
    botIds: () => ['628999:18@s.whatsapp.net', '221307534868608:18@lid'],
  })
  router.register('ping', (ctx) => ctx.reply('pong'))

  const message = {
    key: { remoteJid: '628999@s.whatsapp.net', id: 'self-1', fromMe: true },
    message: { conversation: '.ping' },
  }

  assert.equal(router.dispatch(message, sock), true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].payload.text, 'pong')
})

test('balasan bot di self-chat tidak diproses ulang (anti-loop)', () => {
  const { router, sock, sent } = setup({ botIds: () => ['628999:18@s.whatsapp.net'] })
  let pingCalls = 0

  router.register('echo', (ctx) => ctx.reply(ctx.args.join(' ')))
  router.register('ping', () => {
    pingCalls++
    return Promise.resolve()
  })

  const fromUser = {
    key: { remoteJid: '628999@s.whatsapp.net', id: 'user-1', fromMe: true },
    message: { conversation: '.echo .ping' },
  }
  router.dispatch(fromUser, sock)

  const ownMessageId = sent[0].extra.messageId
  const fromBot = {
    key: { remoteJid: '628999@s.whatsapp.net', id: ownMessageId, fromMe: true },
    message: { conversation: '.ping' },
  }
  router.dispatch(fromBot, sock)

  assert.equal(pingCalls, 0)
})

test('grup dari perangkat utama (fromMe) diproses tanpa loop', () => {
  const { router, sock, sent } = setup()
  router.register('ping', (ctx) => ctx.reply('pong'))

  const userMessage = makeMessage('.ping', { id: 'g-fromme-1', group: true, fromMe: true })
  assert.equal(router.dispatch(userMessage, sock), true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].payload.text, 'pong')

  const ownMessageId = sent[0].extra.messageId
  const ownMessage = makeMessage('.ping', { id: ownMessageId, group: true, fromMe: true })
  assert.equal(router.dispatch(ownMessage, sock), false)
  assert.equal(sent.length, 1)
})

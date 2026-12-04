import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRouter } from '../src/router.js'
import { parseAudioOutputMode, registerCommands, resolveQuotedAudio, warmupCommands } from '../src/commands.js'
import { AUDIO_STICKER_AUDIO, rememberSoundSticker } from '../src/sound-sticker.js'
import { metrics } from '../src/metrics.js'

const BOT_JID = '628999@s.whatsapp.net'

function setup() {
  const sent = []
  const errors = []
  const sock = {
    sendMessage: async (jid, payload, extra) => {
      sent.push({ jid, payload, extra })
      return { key: { id: extra?.messageId, remoteJid: jid } }
    },
    authState: { creds: { me: { id: '628999:18@s.whatsapp.net' } } },
    updateMediaMessage: async () => {},
  }

  const router = createRouter({
    prefix: '.',
    botIds: () => ['628999:18@s.whatsapp.net'],
    ignoredJid: () => false,
    onError: (err) => errors.push(err),
  })

  registerCommands(router, { config: { prefix: '.' }, metrics: { snapshot: () => ({}) } })
  return { router, sock, sent, errors }
}

function incoming(text, id) {
  return {
    key: { remoteJid: BOT_JID, id, fromMe: true },
    message: { conversation: text },
    messageTimestamp: Math.floor(Date.now() / 1000),
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

test('semua command baru terdaftar', () => {
  const { router } = setup()
  const expected = [
    'help', 'ping', 'stats', 'info', 'mem', 'id', 'uptime', 'time', 'date', 'alive',
    'echo', 'upper', 'lower', 'reverse', 'count', 'slug',
    'calc', 'random', 'pick', 'coin', 'uuid',
    'b64', 'unb64', 'sha256', 'quote',
    'save', 'get', 'del', 'notes', 'sticker', 'qr', 'asticker', 'raudio', 'ptt', 'unknown',
  ]

  for (const name of expected) assert.ok(router.routes.has(name), `${name} belum terdaftar`)
  assert.ok(expected.length >= 30, 'minimal 10 command baru terpenuhi')
})

test('command transform teks merespons sesuai format', async () => {
  const { router, sock, sent } = setup()
  const cases = [
    ['.upper halo', 'HALO'],
    ['.lower HALO', 'halo'],
    ['.reverse abc', 'cba'],
    ['.calc (12+3)*4', '60'],
    ['.slug Halo Dunia!', 'halo-dunia'],
    ['.b64 halo', 'aGFsbw=='],
    ['.unb64 aGFsbw==', 'halo'],
    ['.count a b c', 'char: 5 · kata: 3 · byte: 5'],
  ]

  cases.forEach(([text], index) => router.dispatch(incoming(text, `transform-${index}`), sock))
  await flush()

  assert.equal(sent.length, cases.length)
  cases.forEach(([, expected], index) => assert.equal(sent[index].payload.text, expected))
})

test('command utilitas merespons tanpa error', async () => {
  const { router, sock, sent } = setup()
  const commands = ['.uptime', '.time', '.date', '.alive', '.random', '.pick', '.coin', '.uuid', '.sha256', '.quote']

  commands.forEach((command, index) => router.dispatch(incoming(command, `util-${index}`), sock))
  await flush()

  assert.equal(sent.length, commands.length)
  for (const item of sent) assert.ok(typeof item.payload.text === 'string' && item.payload.text.length > 0)
})

test('catatan tersimpan per chat dan bisa dihapus', async () => {
  const { router, sock, sent } = setup()

  router.dispatch(incoming('.save beli susu', 'note-1'), sock)
  router.dispatch(incoming('.get beli', 'note-2'), sock)
  router.dispatch(incoming('.notes', 'note-3'), sock)
  router.dispatch(incoming('.del beli', 'note-4'), sock)
  router.dispatch(incoming('.get beli', 'note-5'), sock)
  await flush()

  assert.equal(sent[0].payload.text, 'Tersimpan: beli')
  assert.equal(sent[1].payload.text, 'susu')
  assert.equal(sent[2].payload.text, 'Catatan: beli')
  assert.equal(sent[3].payload.text, 'Dihapus: beli')
  assert.equal(sent[4].payload.text, 'Tidak ada catatan "beli".')
})

test('kalkulator menolak input berbahaya lewat command', async () => {
  const { router, sock, sent } = setup()

  router.dispatch(incoming('.calc process.exit()', 'calc-1'), sock)
  router.dispatch(incoming('.calc 1/0', 'calc-2'), sock)
  await flush()

  assert.equal(sent[0].payload.text, 'Ekspresi tidak valid. Contoh: .calc (12+3)*4')
  assert.equal(sent[1].payload.text, 'Gagal: pembagian dengan nol')
})

test('warmup tidak mengirim pesan atau menambah metrik', () => {
  const { router, sent } = setup()
  const before = metrics.snapshot()

  warmupCommands(router)

  const after = metrics.snapshot()
  assert.equal(sent.length, 0)
  assert.equal(after.calls, before.calls)
  assert.equal(after.commands, before.commands)
})

async function waitFor(fn, timeout = 3000) {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > timeout) throw new Error('timeout menunggu hasil')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

test('.sticker teks mengirim sticker WebP', async () => {
  const { router, sock, sent } = setup()
  router.dispatch(incoming('.sticker halo dunia', 'sticker-text'), sock)
  await waitFor(() => sent.length === 1)

  assert.ok(Buffer.isBuffer(sent[0].payload.sticker))
  assert.equal(sent[0].payload.sticker.subarray(0, 4).toString('ascii'), 'RIFF')
})

test('.asticker tanpa media memberi petunjuk tanpa memanggil ffmpeg', async () => {
  const { router, sock, sent, errors } = setup()
  router.dispatch(incoming('.asticker', 'asticker-empty'), sock)
  await flush()

  assert.equal(sent.length, 1)
  assert.match(sent[0].payload.text, /Reply voice note\/audio\/video/)
  assert.equal(errors.length, 0)
})

test('resolveQuotedAudio memakai audio dari quote bila lengkap', () => {
  const audio = { url: 'https://example.test/a.ogg', mimetype: 'audio/ogg; codecs=opus' }
  const result = resolveQuotedAudio(
    { stickerMessage: { [AUDIO_STICKER_AUDIO]: audio } },
    { remoteJid: '123@g.us', id: 'Q-1' },
  )

  assert.equal(result.audio, audio)
  assert.equal(result.key.id, 'Q-1')
})

test('resolveQuotedAudio jatuh ke cache saat quote tanpa audio', () => {
  const audio = { url: 'https://example.test/original.ogg', mimetype: 'audio/ogg; codecs=opus' }
  rememberSoundSticker({
    key: { remoteJid: '123@g.us', id: 'ORIGINAL-1' },
    message: { stickerMessage: { [AUDIO_STICKER_AUDIO]: audio } },
  })

  const result = resolveQuotedAudio(
    { stickerMessage: { url: 'https://example.test/s.webp' } },
    { remoteJid: '123@g.us', id: 'ORIGINAL-1' },
  )

  assert.equal(result.audio, audio)
})

test('.raudio tanpa audio sama sekali meminta reply stiker asli', async () => {
  const { router, sock, sent } = setup()
  const message = {
    key: { remoteJid: BOT_JID, id: 'raudio-no-audio', fromMe: true },
    message: {
      extendedTextMessage: {
        text: '.raudio',
        contextInfo: {
          stanzaId: 'QUOTE-404',
          quotedMessage: { stickerMessage: { url: 'https://example.test/s.webp' } },
        },
      },
    },
    messageTimestamp: Math.floor(Date.now() / 1000),
  }

  router.dispatch(message, sock)
  await flush()

  assert.equal(sent.length, 1)
  assert.match(sent[0].payload.text, /Reply stiker aslinya/)
})

test('parseAudioOutputMode mendukung vn, audio, doc, dan default vn', () => {
  assert.equal(parseAudioOutputMode(), 'vn')
  assert.equal(parseAudioOutputMode(''), 'vn')
  assert.equal(parseAudioOutputMode('vn'), 'vn')
  assert.equal(parseAudioOutputMode('PTT'), 'vn')
  assert.equal(parseAudioOutputMode('voice'), 'vn')
  assert.equal(parseAudioOutputMode('audio'), 'audio')
  assert.equal(parseAudioOutputMode('file'), 'audio')
  assert.equal(parseAudioOutputMode('doc'), 'doc')
  assert.equal(parseAudioOutputMode('dokumen'), 'doc')
  assert.equal(parseAudioOutputMode('xyz'), null)
})

test('.kick mendeteksi admin bot lewat LID saat grup memakai LID', async () => {
  const sent = []
  const removed = []
  const botPn = '628999:18@s.whatsapp.net'
  const botLid = '221307534868608:18@lid'
  const groupJid = '120363408679024970@g.us'
  const targetLid = '13396791554139@lid'

  const sock = {
    user: { id: botPn, lid: botLid },
    authState: { creds: { me: { id: botPn, lid: botLid } } },
    sendMessage: async (jid, payload, extra) => {
      sent.push({ jid, payload, extra })
      return { key: { id: extra?.messageId } }
    },
    groupMetadata: async () => ({
      id: groupJid,
      addressingMode: 'lid',
      participants: [
        { id: botLid, admin: 'admin' },
        { id: '263303288856581@lid', admin: 'superadmin' },
        { id: targetLid, admin: null },
      ],
    }),
    groupParticipantsUpdate: async (jid, participants, action) => {
      removed.push({ jid, participants, action })
      return participants.map((jid) => ({ status: '200', jid }))
    },
    updateMediaMessage: async () => {},
  }

  const router = createRouter({
    prefix: '.',
    botIds: () => [botPn, botLid],
    ignoredJid: () => false,
    onError: (err) => { throw err },
  })
  registerCommands(router, { config: { prefix: '.' }, metrics: { snapshot: () => ({}) } })

  const message = {
    key: { remoteJid: groupJid, id: 'kick-lid-1', fromMe: true, participant: botLid },
    message: {
      extendedTextMessage: {
        text: `.kick @${targetLid.split('@')[0]}`,
        contextInfo: { mentionedJid: [targetLid] },
      },
    },
    messageTimestamp: Math.floor(Date.now() / 1000),
  }

  router.dispatch(message, sock)
  await flush()

  assert.equal(sent.length, 1)
  assert.match(sent[0].payload.text, /Berhasil kick/)
  assert.deepEqual(removed[0].participants, [targetLid])
  assert.equal(removed[0].action, 'remove')
})

test('.qr URL mengirim image PNG', async () => {
  const { router, sock, sent } = setup()
  router.dispatch(incoming('.qr https://example.com', 'qr-cmd'), sock)
  await waitFor(() => sent.length === 1)

  assert.ok(Buffer.isBuffer(sent[0].payload.image))
  assert.equal(sent[0].payload.image.subarray(1, 4).toString('ascii'), 'PNG')
  assert.match(sent[0].payload.caption, /QR:/)
})

test('URL tanpa command diabaikan tanpa balasan', async () => {
  const { router, sock, sent } = setup()
  assert.equal(router.dispatch(incoming('https://example.com/halo', 'auto-qr'), sock), false)
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(sent.length, 0)
})

test('setiap command baru dieksekusi dan menghasilkan payload', async () => {
  const { router, sock, sent, errors } = setup()
  const commands = [
    '.help', '.ping', '.stats', '.info', '.id',
    '.uptime', '.time', '.date', '.alive',
    '.echo halo', '.upper halo', '.lower HALO', '.reverse abc',
    '.count satu dua', '.slug Halo Dunia',
    '.calc (12+3)*4', '.random 1 10', '.pick apel jeruk', '.coin', '.uuid',
    '.b64 halo', '.unb64 aGFsbG8=', '.sha256 halo', '.quote',
    '.save beli susu', '.get beli', '.notes', '.del beli',
    '.sticker halo dunia', '.sticker', '.qr https://example.com', '.ptt',
    '.tidakada',
  ]

  for (const [index, command] of commands.entries()) {
    const before = sent.length
    assert.equal(router.dispatch(incoming(command, `all-${index}`), sock), true, command)
    await waitFor(() => sent.length > before, 5000)

    const payload = sent[sent.length - 1].payload
    const hasContent = Boolean(payload?.text || payload?.sticker || payload?.image)
    assert.ok(hasContent, `${command} tidak menghasilkan payload`)
  }

  assert.equal(errors.length, 0, errors.map((error) => error.message).join(', '))
})

test('.ptt menawarkan dua mode di help', () => {
  const { router, sock, sent } = setup()
  assert.equal(router.dispatch(incoming('.help ptt', 'ptt-help'), sock), true)
  const help = sent[0].payload.text
  assert.match(help, /Tanpa argumen: konversi penuh/)
  assert.match(help, /Dengan argumen: atur mulai\/durasi/)
  assert.match(help, /\.ptt 1:30 15/)
})

test('.ptt argumen salah menyebut mode cepat', () => {
  const { router, sock, sent } = setup()
  assert.equal(router.dispatch(incoming('.ptt abc', 'ptt-bad'), sock), true)
  assert.match(sent[0].payload.text, /Mode cepat: \.ptt tanpa argumen/)
})

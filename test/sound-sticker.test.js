import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { proto } from '@whiskeysockets/baileys'
import sharp from 'sharp'
import { AUDIO_STICKER_AUDIO, buildAudioClip, buildSoundSticker, findAudioMessage, installAudioStickerPatch, lookupSoundStickerAudio, rememberSoundSticker, sendSoundSticker } from '../src/sound-sticker.js'

function readVarint(buffer, offset) {
  let value = 0
  let shift = 0
  let byte = 0
  let pos = offset
  do {
    byte = buffer[pos++]
    value += (byte & 0x7f) * 2 ** shift
    shift += 7
  } while (byte & 0x80)
  return [value, pos]
}

function parseFields(buffer) {
  const fields = []
  let pos = 0
  while (pos < buffer.length) {
    const [tag, next] = readVarint(buffer, pos)
    pos = next
    const field = tag >>> 3
    const wire = tag & 7
    if (wire === 0) {
      const [value, after] = readVarint(buffer, pos)
      pos = after
      fields.push({ field, wire, value })
    } else if (wire === 2) {
      const [length, after] = readVarint(buffer, pos)
      pos = after
      fields.push({ field, wire, value: buffer.subarray(pos, pos + length) })
      pos += length
    } else {
      throw new Error(`wire type ${wire} tidak didukung test parser`)
    }
  }
  return fields
}

const child = (fields, number) => fields.find((item) => item.field === number)?.value

function makeAudioFixture(duration = 1) {
  const result = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${duration}`,
    '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1',
  ], { maxBuffer: 8 * 1024 * 1024 })

  if (result.error || result.status !== 0) return null
  return result.stdout
}

function makeVideoFixture(videoDuration = 15, audioDuration = videoDuration) {
  const result = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `testsrc=size=96x96:rate=15:duration=${videoDuration}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${audioDuration}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-f', 'matroska', 'pipe:1',
  ], { maxBuffer: 16 * 1024 * 1024 })

  if (result.error || result.status !== 0) return null
  return result.stdout
}

test('patch sound sticker tidak mengubah encoding pesan biasa', () => {
  const before = proto.Message.encode({ conversation: 'halo' }).finish().toString('hex')
  installAudioStickerPatch()
  const after = proto.Message.encode({ conversation: 'halo' }).finish().toString('hex')
  assert.equal(after, before)
})

test('sound sticker dienkripsi dengan wrapper Message.134 → 1 → 26 → 26', async () => {
  const captured = []
  const sock = {
    relayMessage: async (jid, message) => captured.push({ jid, message }),
    waUploadToServer: async () => ({ mediaUrl: 'https://example.test/x', directPath: '/x' }),
  }

  await sendSoundSticker(sock, '628999@s.whatsapp.net', {
    sticker: Buffer.alloc(512, 3),
    audio: Buffer.alloc(512, 4),
    seconds: 2,
    isAnimated: false,
    emoji: '🎵',
  })

  assert.equal(captured.length, 1)
  assert.equal(captured[0].jid, '628999@s.whatsapp.net')

  const top = parseFields(proto.Message.encode(captured[0].message).finish())
  assert.ok(child(top, 134), 'field 134 harus ada')
  assert.equal(child(top, 26), undefined, 'sticker biasa tidak boleh ikut terkirim')

  const futureProof = parseFields(child(top, 134))
  const inner = parseFields(child(futureProof, 1))
  const sticker = parseFields(child(inner, 26))

  assert.equal(child(sticker, 24), 0)
  assert.equal(child(sticker, 25)?.toString('utf8'), '🎵')
  assert.ok(child(sticker, 26)?.length > 0)
})

test('decode sound sticker mengekstrak audio dan field stiker asli', () => {
  installAudioStickerPatch()
  const audio = {
    url: 'https://example.test/audio.ogg',
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 3,
    fileLength: 1234,
  }
  const message = {
    stickerMessage: { url: 'https://example.test/sticker.webp', mimetype: 'image/webp' },
    __audioStickerMeta: { audioMessage: audio, emoji: '🎵' },
  }
  const encoded = proto.Message.encode(message).finish()
  const decoded = proto.Message.decode(encoded)
  assert.ok(decoded[AUDIO_STICKER_AUDIO], 'audio harus ter-attach di message')
  assert.equal(decoded[AUDIO_STICKER_AUDIO].url, audio.url)
  assert.ok(decoded.stickerMessage?.[AUDIO_STICKER_AUDIO], 'audio harus ter-attach di stickerMessage')
  assert.equal(decoded.stickerMessage?.url, message.stickerMessage.url)
  assert.equal(decoded.stickerMessage?.audioMessage?.url, audio.url)
})

test('rememberSoundSticker menyimpan audio untuk lookup .raudio', () => {
  installAudioStickerPatch()
  const audio = {
    url: 'https://example.test/audio.ogg',
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 2,
  }
  const stored = rememberSoundSticker({
    key: { remoteJid: '123@g.us', id: 'STICKER-CACHE-1' },
    message: { stickerMessage: { [AUDIO_STICKER_AUDIO]: audio } },
  })

  assert.equal(stored, true)
  assert.equal(lookupSoundStickerAudio({ remoteJid: '123@g.us', id: 'STICKER-CACHE-1' }), audio)
  assert.equal(lookupSoundStickerAudio({ id: 'STICKER-CACHE-1' }), audio)
  assert.equal(lookupSoundStickerAudio({ remoteJid: '123@g.us', id: 'TIDAK-ADA' }), null)
})

test('findAudioMessage membuka wrapper deviceSentMessage', () => {
  const audio = { url: 'https://example.test/audio.ogg' }
  const content = {
    deviceSentMessage: {
      message: { stickerMessage: { [AUDIO_STICKER_AUDIO]: audio } },
    },
  }
  assert.equal(findAudioMessage(content), audio)
})

test('buildSoundSticker menghasilkan WebP visual + OGG/Opus dari audio', async (t) => {
  const wav = makeAudioFixture()
  if (!wav) return t.skip('ffmpeg tidak tersedia')

  const result = await buildSoundSticker(wav, { kind: 'audio' })

  assert.equal(result.sticker.subarray(0, 4).toString('ascii'), 'RIFF')
  assert.equal(result.sticker.subarray(8, 12).toString('ascii'), 'WEBP')
  assert.equal(result.audio.subarray(0, 4).toString('ascii'), 'OggS')
  assert.ok(result.seconds > 0 && result.seconds <= 1.5)
  assert.equal(result.isAnimated, false)
})

test('buildSoundSticker memakai gambar kustom sebagai visual, bukan waveform', async (t) => {
  const wav = makeAudioFixture()
  if (!wav) return t.skip('ffmpeg tidak tersedia')

  const png = await sharp({
    create: { width: 300, height: 200, channels: 4, background: '#ff0000' },
  }).png().toBuffer()

  const result = await buildSoundSticker(wav, { kind: 'audio', image: png })
  const metadata = await sharp(result.sticker).metadata()

  assert.equal(result.audio.subarray(0, 4).toString('ascii'), 'OggS')
  assert.equal(result.sticker.subarray(0, 4).toString('ascii'), 'RIFF')
  assert.equal(result.isAnimated, false)
  assert.equal(metadata.width, 512)
  assert.ok(metadata.height <= 512)
})

test('buildAudioClip memotong audio sesuai start dan durasi', async (t) => {
  const wav = makeAudioFixture(3)
  if (!wav) return t.skip('ffmpeg tidak tersedia')

  const clip = await buildAudioClip(wav, { startSeconds: 1, maxSeconds: 1 })

  assert.equal(clip.audio.subarray(0, 4).toString('ascii'), 'OggS')
  assert.ok(clip.seconds > 0 && clip.seconds <= 1.2)
})

test('buildSoundSticker mempertahankan video 15 detik penuh', async (t) => {
  const video = makeVideoFixture(15)
  if (!video) return t.skip('ffmpeg/libx264 tidak tersedia')

  const result = await buildSoundSticker(video, { kind: 'video' })
  const metadata = await sharp(result.sticker).metadata()

  assert.equal(result.sticker.subarray(0, 4).toString('ascii'), 'RIFF')
  assert.equal(result.sticker.subarray(8, 12).toString('ascii'), 'WEBP')
  assert.equal(result.isAnimated, true)
  assert.ok(metadata.pages > 1)
  assert.ok(metadata.width <= 512)
  assert.ok(result.sticker.length <= 2_000_000)
  assert.ok(result.seconds > 14 && result.seconds <= 15.5)
})

test('buildSoundSticker mendukung video 30 detik penuh', async (t) => {
  const video = makeVideoFixture(30)
  if (!video) return t.skip('ffmpeg/libx264 tidak tersedia')

  const result = await buildSoundSticker(video, { kind: 'video' })
  const metadata = await sharp(result.sticker).metadata()

  assert.equal(result.isAnimated, true)
  assert.ok(metadata.pages > 1)
  assert.ok(metadata.width <= 512)
  assert.ok(result.sticker.length <= 2_000_000)
  assert.ok(result.seconds > 29 && result.seconds <= 30.5)
})

test('buildSoundSticker loop audio pendek sampai durasi video', async (t) => {
  const video = makeVideoFixture(20, 5)
  if (!video) return t.skip('ffmpeg/libx264 tidak tersedia')

  const result = await buildSoundSticker(video, { kind: 'video' })

  assert.equal(result.isAnimated, true)
  assert.ok(result.sticker.length <= 2_000_000)
  assert.ok(result.seconds > 19 && result.seconds <= 20.5)
})

test('buildSoundSticker menolak media tanpa audio', async (t) => {
  const video = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=red:s=64x64:d=1',
    '-an', '-c:v', 'libwebp', '-f', 'webp', 'pipe:1',
  ], { maxBuffer: 8 * 1024 * 1024 })

  if (video.error || video.status !== 0) return t.skip('ffmpeg/libwebp tidak tersedia')

  await assert.rejects(
    () => buildSoundSticker(video.stdout, { kind: 'video' }),
    /tidak memiliki track audio/,
  )
})

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import P from 'pino'
import { prepareWAMessageMedia, proto } from '@whiskeysockets/baileys'
import sharp from 'sharp'
import { makeImageSticker } from './media.js'
import { createTtlMap } from './state.js'

const log = P({ level: 'warn' })
const AUDIO_STICKER_META = '__audioStickerMeta'
const AUDIO_MIMETYPE = 'audio/ogg; codecs=opus'
const MAX_AUDIO_SECONDS = 10
const MAX_VIDEO_SECONDS = 30
const MAX_AUDIO_BYTES = 900_000
const MAX_STICKER_BYTES = 2_000_000
const FFMPEG_TIMEOUT_MS = Math.max(5_000, Number(process.env.FFMPEG_TIMEOUT_MS || 60_000))
const SOUND_STICKER_CACHE_TTL_MS = 24 * 60 * 60_000
const SOUND_STICKER_CACHE_MAX = 500
const soundStickerCache = createTtlMap({ max: SOUND_STICKER_CACHE_MAX, ttlMs: SOUND_STICKER_CACHE_TTL_MS })

function run(bin, args, { timeoutMs = FFMPEG_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const out = []
    const err = []
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${bin} timeout`))
    }, timeoutMs)

    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => {
      if (err.reduce((size, item) => size + item.length, 0) < 8_000) err.push(chunk)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) return resolve(Buffer.concat(out))
      reject(new Error(`${bin} gagal (${code}): ${Buffer.concat(err).toString('utf8').slice(-600)}`))
    })
  })
}

async function withTempInput(input, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'wa-bot-sound-'))
  const inputPath = join(dir, 'input.bin')
  await writeFile(inputPath, input)
  try {
    return await fn(inputPath, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function probeDuration(file) {
  const out = await run('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=nw=1:nk=1',
    file,
  ])
  const value = Number.parseFloat(out.toString('utf8').trim())
  return Number.isFinite(value) ? value : 0
}

async function hasAudioStream(file) {
  // Coba pertama: deteksi otomatis ffprobe
  try {
    const out = await run('ffprobe', [
      '-v', 'error',
      '-select_streams', 'a:0',
      '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0',
      file,
    ])
    if (out.toString('utf8').trim() === 'audio') return true
  } catch (_) {}

  // Coba kedua: asumsi voice note WhatsApp berformat Opus di dalam OGG
  try {
    const out = await run('ffprobe', [
      '-v', 'error',
      '-select_streams', 'a:0',
      '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0',
      '-f', 'ogg',
      file,
    ])
    if (out.toString('utf8').trim() === 'audio') return true
  } catch (_) {}

  // Coba ketiga: cek nama codec streaming (Opus/MP3/AAC/WAV/FLAC)
  try {
    const out = await run('ffprobe', [
      '-v', 'error',
      '-select_streams', 'a:0',
      '-show_entries', 'stream=codec_name',
      '-of', 'csv=p=0',
      file,
    ])
    const codec = out.toString('utf8').trim().toLowerCase()
    if (codec && ['opus', 'mp3', 'aac', 'wav', 'flac'].includes(codec)) return true
  } catch (_) {}

  return false
}

// Matroska/WebM sering mengisi stream.duration dengan N/A, jadi durasi audio
// diambil dari akhir packet terakhir. Format duration dipakai sebagai fallback.
async function probeStreamEnd(file, selector) {
  const out = await run('ffprobe', [
    '-v', 'error',
    '-select_streams', selector,
    '-show_entries', 'packet=pts_time,duration_time',
    '-of', 'csv=p=0',
    file,
  ])

  let end = 0
  for (const line of out.toString('utf8').split('\n')) {
    const [pts, duration] = line.trim().split(',').map(Number)
    if (!Number.isFinite(pts)) continue
    end = Math.max(end, pts + (Number.isFinite(duration) ? duration : 0))
  }
  return end
}

async function probeMediaDurations(file) {
  const [formatOut, streamsOut] = await Promise.all([
    run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]),
    run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration', '-of', 'json', file]),
  ])

  const format = Number.parseFloat(formatOut.toString('utf8').trim()) || 0
  let streams = []
  try {
    streams = JSON.parse(streamsOut.toString('utf8') || '{}').streams || []
  } catch {
    streams = []
  }

  const declared = (type) => {
    const value = Number.parseFloat(streams.find((stream) => stream.codec_type === type)?.duration)
    return Number.isFinite(value) && value > 0 ? value : 0
  }

  const video = declared('video') || await probeStreamEnd(file, 'v:0') || format
  const audio = declared('audio') || await probeStreamEnd(file, 'a:0') || format
  return { video, audio, format }
}

function roundSeconds(value) {
  return Math.round(value * 100) / 100
}

async function transcodeAudio(inputPath, dir, maxSeconds, startSeconds = 0, options = {}) {
  const outputPath = join(dir, 'audio.ogg')
  const args = ['-hide_banner', '-loglevel', 'error', '-y']

  if (options.loop) {
    const audioStart = roundSeconds(options.audioStart ?? 0)
    const audioEnd = roundSeconds(options.audioEnd ?? audioStart)
    const loopSamples = Math.max(1, Math.ceil((audioEnd - audioStart) * 48_000))
    const filter = `[0:a:0]aformat=sample_rates=48000,atrim=start=${audioStart}:end=${audioEnd},aloop=loop=-1:size=${loopSamples}:start=0,atrim=duration=${roundSeconds(maxSeconds)},asetpts=N/SR/TB[a]`
    args.push('-i', inputPath, '-filter_complex', filter, '-map', '[a]')
  } else {
    args.push('-ss', String(roundSeconds(startSeconds)), '-i', inputPath, '-vn', '-map', '0:a:0')
  }

  args.push(
    '-t', String(roundSeconds(maxSeconds)),
    '-c:a', 'libopus', '-b:a', '48k', '-ar', '48000', '-ac', '1',
    '-f', 'ogg', outputPath,
  )
  await run('ffmpeg', args)

  const audio = await readFile(outputPath)
  if (audio.length > MAX_AUDIO_BYTES) throw new Error('Audio hasil konversi melebihi 900 KB.')
  return { audio, seconds: await probeDuration(outputPath) }
}

async function makeWaveformSticker(inputPath, startSeconds = 0, durationSeconds = null) {
  const args = ['-hide_banner', '-loglevel', 'error']
  if (startSeconds > 0) args.push('-ss', String(startSeconds))
  args.push('-i', inputPath)
  if (durationSeconds) args.push('-t', String(durationSeconds))
  args.push(
    '-filter_complex', 'showwavespic=s=440x300:colors=#38bdf8|#a78bfa:scale=sqrt',
    '-frames:v', '1',
    '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1',
  )

  const png = await run('ffmpeg', args)

  const waveform = await sharp(png)
    .resize({ width: 440, height: 300, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()

  const bg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f172a"/><stop offset="1" stop-color="#1e293b"/></linearGradient></defs>
<rect x="24" y="24" width="464" height="464" rx="72" fill="url(#g)"/>
<text x="256" y="450" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="34" font-weight="700" fill="#e2e8f0">SOUND STICKER</text>
</svg>`)

  return sharp(bg)
    .composite([{ input: waveform, left: 36, top: 110, blend: 'screen' }])
    .webp({ quality: 92, effort: 4 })
    .toBuffer()
}

async function makeAnimatedSticker(inputPath, maxSeconds, startSeconds = 0) {
  const attempts =
    maxSeconds > 15
      ? [
          { fps: 6, quality: 38, size: 320, compression: 2 },
          { fps: 5, quality: 32, size: 320, compression: 2 },
          { fps: 4, quality: 26, size: 256, compression: 2 },
          { fps: 3, quality: 20, size: 256, compression: 6 },
          { fps: 2, quality: 15, size: 256, compression: 8 },
          { fps: 1, quality: 10, size: 128, compression: 10 },
        ]
      : maxSeconds > 5
        ? [
            { fps: 8, quality: 45, size: 384, compression: 3 },
            { fps: 6, quality: 35, size: 320, compression: 2 },
            { fps: 5, quality: 30, size: 320, compression: 2 },
            { fps: 4, quality: 25, size: 320, compression: 4 },
            { fps: 3, quality: 20, size: 320, compression: 8 },
            { fps: 2, quality: 15, size: 320, compression: 10 },
          ]
        : [
            { fps: 12, quality: 65, size: 512, compression: 6 },
            { fps: 10, quality: 50, size: 512, compression: 4 },
            { fps: 8, quality: 40, size: 512, compression: 3 },
            { fps: 6, quality: 30, size: 512, compression: 5 },
            { fps: 5, quality: 35, size: 512, compression: 6 },
            { fps: 4, quality: 30, size: 512, compression: 8 },
          ]

  for (const attempt of attempts) {
    const sticker = await run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-ss', String(startSeconds),
      '-i', inputPath,
      '-t', String(maxSeconds),
      '-an',
      '-vf', `fps=${attempt.fps},scale=${attempt.size}:${attempt.size}:force_original_aspect_ratio=decrease,pad=${attempt.size}:${attempt.size}:(ow-iw)/2:(oh-ih)/2:color=#00000000`,
      '-c:v', 'libwebp_anim', '-lossless', '0', '-q:v', String(attempt.quality),
      '-compression_level', String(attempt.compression), '-loop', '0',
      '-f', 'webp', 'pipe:1',
    ])

    if (sticker.length <= MAX_STICKER_BYTES) return sticker
  }

  throw new Error('Sticker animasi melebihi 2 MB setelah kompresi.')
}

export async function buildSoundSticker(input, { kind = 'audio', maxSeconds, startSeconds = 0, image = null } = {}) {
  if (!Buffer.isBuffer(input) || input.length < 64) throw new Error('Media input kosong/tidak valid.')

  return withTempInput(input, async (inputPath, dir) => {
    if (!(await hasAudioStream(inputPath))) throw new Error('Media tidak memiliki track audio.')

    const isVideo = kind === 'video'
    const cap = isVideo ? MAX_VIDEO_SECONDS : MAX_AUDIO_SECONDS
    const durations = await probeMediaDurations(inputPath)
    const requested = Math.max(1, Math.min(maxSeconds ?? cap, cap))
    const sourceDuration = isVideo ? durations.video : durations.audio

    // Video 10–15 detik dipakai apa adanya; tidak dipaksa 30 detik.
    const safeStart = roundSeconds(Math.max(0, Math.min(startSeconds, Math.max(0, sourceDuration - 1))))
    let visualSeconds = requested
    if (sourceDuration > safeStart + 0.05) visualSeconds = Math.min(requested, sourceDuration - safeStart)
    visualSeconds = roundSeconds(Math.max(1, Math.min(visualSeconds, cap)))

    // Jika audio lebih pendek dari visual, loop potongan audio itu sampai visual habis.
    let audioStart = safeStart
    let availableAudio = Math.max(0, durations.audio - audioStart)
    let loopAudio = false

    if (isVideo && availableAudio < visualSeconds - 0.05) {
      if (availableAudio <= 0.05 && audioStart !== 0) {
        audioStart = 0
        availableAudio = Math.max(0, durations.audio)
      }
      loopAudio = availableAudio > 0.05
    }
    const audioChunk = Math.min(availableAudio, visualSeconds)

    const audioResult = await transcodeAudio(
      inputPath,
      dir,
      visualSeconds,
      roundSeconds(audioStart),
      loopAudio
        ? {
            loop: true,
            audioStart: roundSeconds(audioStart),
            audioEnd: roundSeconds(audioStart + audioChunk),
          }
        : undefined,
    )

    let sticker
    if (image) {
      sticker = await makeImageSticker(image)
    } else if (isVideo) {
      sticker = await makeAnimatedSticker(inputPath, visualSeconds, safeStart)
    } else {
      sticker = await makeWaveformSticker(inputPath, safeStart, audioResult.seconds)
    }

    return {
      sticker,
      audio: audioResult.audio,
      seconds: audioResult.seconds,
      isAnimated: !image && isVideo,
    }
  })
}

export async function buildAudioClip(input, { maxSeconds = 60, startSeconds = 0 } = {}) {
  if (!Buffer.isBuffer(input) || input.length < 64) throw new Error('Media input kosong/tidak valid.')

  return withTempInput(input, async (inputPath, dir) => {
    if (!(await hasAudioStream(inputPath))) throw new Error('Media tidak memiliki track audio.')
    const limit = Math.max(1, Math.min(maxSeconds, 60))
    return transcodeAudio(inputPath, dir, limit, startSeconds)
  })
}

export const AUDIO_STICKER_AUDIO = Symbol('audioStickerAudio')

function readVarint(buf, pos) {
  let value = 0
  let multiplier = 1
  let index = pos
  while (index < buf.length) {
    const byte = buf[index++]
    value += (byte & 0x7f) * multiplier
    if (!(byte & 0x80)) return [value, index]
    multiplier *= 128
    if (multiplier > Number.MAX_SAFE_INTEGER / 128) throw new Error('varint too long')
  }
  throw new Error('unexpected end')
}

function scanFieldBytes(buf, targetField) {
  let pos = 0
  while (pos < buf.length) {
    let tag, p1
    try { [tag, p1] = readVarint(buf, pos) } catch { return null }
    const field = tag >>> 3
    const wireType = tag & 7
    pos = p1
    if (wireType === 0) { try { const [, p2] = readVarint(buf, pos); pos = p2 } catch { return null } }
    else if (wireType === 1) { pos += 8 }
    else if (wireType === 2) {
      let len, p2
      try { [len, p2] = readVarint(buf, pos) } catch { return null }
      pos = p2
      if (pos + len > buf.length) return null
      if (field === targetField) return buf.subarray(pos, pos + len)
      pos += len
    }
    else if (wireType === 5) { pos += 4 }
    else return null
  }
  return null
}

function captureReaderBuffer(reader, length) {
  if (Buffer.isBuffer(reader)) {
    return typeof length === 'number' ? reader.subarray(0, length) : reader
  }
  if (reader instanceof Uint8Array) {
    const view = typeof length === 'number' ? reader.subarray(0, length) : reader
    return Buffer.from(view.buffer, view.byteOffset, view.byteLength)
  }
  if (reader && reader.buf != null && typeof reader.pos === 'number') {
    const end = typeof length === 'number' ? reader.pos + length : reader.len
    const view = reader.buf.subarray(reader.pos, end)
    return Buffer.isBuffer(view) ? view : Buffer.from(view)
  }
  return null
}

// Envelope sound sticker: Message.134 -> FutureProof.1 -> Message.26 (StickerMessage)
// -> StickerMessage.26 (AudioMessage). Layout resmi WhatsApp 2.26.x.
function decodeSoundStickerEnvelope(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null
  try {
    const futureProof = scanFieldBytes(buf, 134)
    if (!futureProof) return null
    const inner = scanFieldBytes(futureProof, 1) ?? futureProof
    const stickerBytes = scanFieldBytes(inner, 26)
    if (!stickerBytes) return null

    const sticker = proto.Message.StickerMessage.decode(stickerBytes)
    if (!sticker) return null

    let audio = sticker[AUDIO_STICKER_AUDIO] ?? sticker.audioMessage ?? null
    if (!audio) {
      const audioBytes = scanFieldBytes(stickerBytes, 26)
      if (audioBytes) audio = proto.Message.AudioMessage.decode(audioBytes)
    }
    if (audio) {
      sticker[AUDIO_STICKER_AUDIO] = audio
      sticker.audioMessage = audio
    }
    return { sticker, audio }
  } catch (_) {
    return null
  }
}

export function extractAudioFromStickerMessage(stickerMessage) {
  if (!stickerMessage) return null
  return stickerMessage[AUDIO_STICKER_AUDIO] ?? stickerMessage.audioMessage ?? null
}

function directAudioFromMessage(content) {
  if (!content || typeof content !== 'object') return null
  const attached = content[AUDIO_STICKER_AUDIO]
  if (attached) return attached
  if (content.audioMessage) return content.audioMessage
  const sticker = content.stickerMessage
  if (sticker) return extractAudioFromStickerMessage(sticker)
  return null
}

// Cari audio di semua kemungkinan bentuk pesan: sound sticker (134/26),
// audio biasa, atau wrapper deviceSent/ephemeral/viewOnce.
export function findAudioMessage(content) {
  let current = content?.message ?? content
  for (let depth = 0; depth < 8 && current; depth += 1) {
    const audio = directAudioFromMessage(current)
    if (audio) return audio
    const next =
      current.deviceSentMessage?.message ??
      current.ephemeralMessage?.message ??
      current.viewOnceMessage?.message ??
      current.viewOnceMessageV2?.message ??
      current.viewOnceMessageV2Extension?.message ??
      current.documentWithCaptionMessage?.message ??
      current.audioStickerMessage?.message
    if (!next || next === current) break
    current = next
  }
  return null
}

function cacheKeysFor(key = {}) {
  const id = String(key?.id ?? '')
  if (!id) return []
  const jid = key?.remoteJid ? String(key.remoteJid) : ''
  return jid ? [`${jid}:${id}`, id] : [id]
}

// Simpan metadata audio sound sticker supaya .raudio tetap bisa dipakai
// walau quote tidak membawa audio dan msgStore sudah evict.
export function cacheSoundStickerAudio(key, audioMessage) {
  if (!key?.id || !audioMessage) return false
  const entry = {
    audioMessage,
    remoteJid: key.remoteJid,
    id: key.id,
    fromMe: Boolean(key.fromMe),
    participant: key.participant,
  }
  for (const cacheKey of cacheKeysFor(key)) soundStickerCache.set(cacheKey, entry)
  return true
}

export function rememberSoundSticker(message) {
  const key = message?.key
  const audio =
    findAudioMessage(message?.message) ??
    message?.message?.[AUDIO_STICKER_META]?.audioMessage ??
    null
  return cacheSoundStickerAudio(key, audio)
}

export function lookupSoundStickerAudio(key = {}) {
  for (const cacheKey of cacheKeysFor(key)) {
    const entry = soundStickerCache.get(cacheKey)
    if (entry?.audioMessage) return entry.audioMessage
  }
  return null
}

let installed = false

export function installAudioStickerPatch() {
  if (installed) return
  installed = true

  const original = proto.Message.encode
  proto.Message.encode = function encodeWithAudioSticker(message, writer) {
    const meta = message?.[AUDIO_STICKER_META]
    if (!meta?.audioMessage || !message?.stickerMessage) return original(message, writer)

    const rest = { ...message }
    delete rest.stickerMessage
    delete rest[AUDIO_STICKER_META]
    const output = original(rest, writer)

    const stickerWriter = proto.Message.StickerMessage.encode(message.stickerMessage)
    stickerWriter.uint32(24 << 3).uint32(0)
    if (meta.emoji) stickerWriter.uint32((25 << 3) | 2).bytes(Buffer.from(meta.emoji, 'utf8'))
    stickerWriter.uint32((26 << 3) | 2).bytes(proto.Message.AudioMessage.encode(meta.audioMessage).finish())

    const inner = proto.Message.encode({})
    inner.uint32((26 << 3) | 2).bytes(stickerWriter.finish())

    const futureProof = proto.Message.encode({})
    futureProof.uint32((1 << 3) | 2).bytes(inner.finish())

    output.uint32((134 << 3) | 2).bytes(futureProof.finish())
    return output
  }

  const originalStickerDecode = proto.Message.StickerMessage.decode
  proto.Message.StickerMessage.decode = function decodeWithAudioSticker(reader, length) {
    let buf
    try { buf = captureReaderBuffer(reader, length) } catch (_) {}
    const result = originalStickerDecode.apply(this, arguments)
    try {
      if (buf) {
        const audioBytes = scanFieldBytes(buf, 26)
        if (audioBytes) {
          const audioMsg = proto.Message.AudioMessage.decode(audioBytes)
          if (audioMsg) {
            result[AUDIO_STICKER_AUDIO] = audioMsg
            result.audioMessage = audioMsg
          }
        }
      }
    } catch (_) {}
    return result
  }

  // Patch Message.decode to attach embedded audio from field 134
  const originalMessageDecode = proto.Message.decode
  proto.Message.decode = function decodeMessageWithAudioSticker(reader, length) {
    let buf
    try { buf = captureReaderBuffer(reader, length) } catch (_) {}
    const result = originalMessageDecode.apply(this, arguments)
    try {
      if (buf) {
        const found = decodeSoundStickerEnvelope(buf)
        if (found?.sticker) {
          result.stickerMessage = found.sticker
          if (found.audio) {
            result[AUDIO_STICKER_AUDIO] = found.audio
            result.stickerMessage[AUDIO_STICKER_AUDIO] = found.audio
            result.stickerMessage.audioMessage = found.audio
          }
        }
      }
    } catch (_) {}
    return result
  }
}

export async function sendSoundSticker(sock, jid, { sticker, audio, seconds, isAnimated = false, emoji = '🎵' }) {
  if (!sock?.relayMessage || !sock?.waUploadToServer) {
    throw new Error('Socket tidak mendukung relayMessage/upload.')
  }

  installAudioStickerPatch()

  const [stickerMedia, audioMedia] = await Promise.all([
    prepareWAMessageMedia(
      { sticker, isAnimated },
      { upload: sock.waUploadToServer, logger: log, mediaTypeOverride: 'sticker' },
    ),
    prepareWAMessageMedia(
      { audio, mimetype: AUDIO_MIMETYPE, ptt: false, seconds },
      { upload: sock.waUploadToServer, logger: log, mediaTypeOverride: 'audio' },
    ),
  ])

  const message = { stickerMessage: stickerMedia.stickerMessage }
  message.stickerMessage.isAnimated = Boolean(isAnimated)
  audioMedia.audioMessage.mimetype = AUDIO_MIMETYPE
  audioMedia.audioMessage.ptt = false
  message[AUDIO_STICKER_META] = { audioMessage: audioMedia.audioMessage, emoji }

  const msgId = await sock.relayMessage(jid, message, {})
  // relayMessage mengembalikan id pesan; simpan agar .raudio pada stiker
  // kiriman bot tetap menemukan audio walau tidak ada echo masuk.
  if (msgId) {
    cacheSoundStickerAudio(
      { remoteJid: jid, id: msgId, fromMe: true },
      audioMedia.audioMessage,
    )
  }
  return message
}

export { AUDIO_MIMETYPE, MAX_AUDIO_SECONDS, MAX_VIDEO_SECONDS }

import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { isWebP, makeImageSticker, makeQrImage, makeTextSticker, parseHttpUrl } from '../src/media.js'

test('parseHttpUrl hanya menerima http/https valid', () => {
  assert.equal(parseHttpUrl('https://example.com/path?q=1'), 'https://example.com/path?q=1')
  assert.equal(parseHttpUrl('http://localhost:3000'), 'http://localhost:3000')
  assert.equal(parseHttpUrl('ftp://example.com'), null)
  assert.equal(parseHttpUrl('example.com'), null)
  assert.equal(parseHttpUrl('javascript:alert(1)'), null)
  assert.equal(parseHttpUrl(''), null)
})

test('makeTextSticker menghasilkan WebP 512x512', async () => {
  const buffer = await makeTextSticker('Halo dunia dari sticker teks')
  assert.ok(isWebP(buffer))

  const meta = await sharp(buffer).metadata()
  assert.equal(meta.width, 512)
  assert.equal(meta.height, 512)
})

async function whiteTextBounds(buffer) {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let minX = info.width
  let minY = info.height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const offset = (y * info.width + x) * info.channels
      if (data[offset] > 235 && data[offset + 1] > 235 && data[offset + 2] > 235) {
        minX = Math.min(minX, x)
        minY = Math.min(minY, y)
        maxX = Math.max(maxX, x)
        maxY = Math.max(maxY, y)
      }
    }
  }

  return { minX, minY, maxX, maxY }
}

test('makeTextSticker menjaga teks tetap di dalam border', async () => {
  const samples = [
    'pepek na jeknek',
    'ini teks panjang yang harus dibungkus otomatis tanpa keluar dari border sticker agar tetap kebaca',
  ]

  for (const text of samples) {
    const bounds = await whiteTextBounds(await makeTextSticker(text))
    assert.ok(bounds.maxX >= 0, `teks tidak terlihat: ${text}`)
    assert.ok(bounds.minX >= 40, `teks keluar kiri: ${bounds.minX}px`)
    assert.ok(bounds.maxX <= 471, `teks keluar kanan: ${bounds.maxX}px`)
    assert.ok(bounds.minY >= 40, `teks keluar atas: ${bounds.minY}px`)
    assert.ok(bounds.maxY <= 471, `teks keluar bawah: ${bounds.maxY}px`)
  }
})

test('makeImageSticker mengubah PNG menjadi WebP <=512px', async () => {
  const png = await sharp({
    create: { width: 800, height: 600, channels: 3, background: '#ef4444' },
  }).png().toBuffer()

  const buffer = await makeImageSticker(png)
  assert.ok(isWebP(buffer))

  const meta = await sharp(buffer).metadata()
  assert.ok(meta.width <= 512)
  assert.ok(meta.height <= 512)
})

test('makeQrImage menghasilkan PNG', async () => {
  const buffer = await makeQrImage('https://example.com')
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.ok(buffer.length > 500)
})

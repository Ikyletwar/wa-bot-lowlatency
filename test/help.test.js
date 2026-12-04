import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildHelp } from '../src/help.js'

const COMMANDS = [
  'help', 'ping', 'stats', 'info', 'mem', 'id', 'uptime', 'time', 'date', 'alive',
  'echo', 'upper', 'lower', 'reverse', 'count', 'slug',
  'calc', 'random', 'pick', 'coin', 'uuid', 'quote',
  'b64', 'unb64', 'sha256', 'save', 'get', 'del', 'notes',
  'sticker', 'qr', 'asticker', 'ptt',
]

test('help default menampilkan kategori, contoh, dan navigasi', () => {
  const text = buildHelp()

  assert.match(text, /PUSAT BANTUAN/)
  assert.match(text, /INFO & STATUS/)
  assert.match(text, /TEKS/)
  assert.match(text, /UTILITAS/)
  assert.match(text, /CATATAN/)
  assert.match(text, /MEDIA/)
  assert.match(text, /\.help all/)
  assert.match(text, /\.help media/)
  assert.match(text, /\.help sticker/)
  assert.match(text, /\.help ptt/)
  assert.match(text, /grup & self-chat/)
})

test('help all memuat seluruh perintah', () => {
  const text = buildHelp('all')
  assert.match(text, /SEMUA PERINTAH/)

  for (const name of COMMANDS) {
    assert.ok(text.includes(`.${name}`), `${name} tidak ada di help all`)
  }
})

test('help kategori menampilkan command kategori itu saja', () => {
  const text = buildHelp('media')

  assert.match(text, /🎨 MEDIA/)
  assert.match(text, /\.sticker/)
  assert.match(text, /\.asticker/)
  assert.match(text, /\.ptt/)
  assert.ok(!text.includes('.ping'), 'kategori media tidak boleh memuat .ping')
})

test('help membedakan command info dan kategori status', () => {
  const command = buildHelp('info')
  const category = buildHelp('status')

  assert.match(command, /📊 \.info/)
  assert.match(command, /versi bot\/node, JID bot/)
  assert.match(category, /📊 INFO & STATUS/)
  assert.match(category, /• `\.alive`/)
})

test('help perintah menampilkan format, alias, catatan, dan contoh', () => {
  const text = buildHelp('sticker')

  assert.match(text, /🎨 \.sticker/)
  assert.match(text, /Format:/)
  assert.match(text, /Alias:/)
  assert.match(text, /Catatan:/)
  assert.match(text, /Contoh:/)
  assert.match(text, /Teks panjang otomatis dibungkus/)
  assert.match(text, /\.sticker halo dunia/)
})

test('help ptt menjelaskan dua mode', () => {
  const text = buildHelp('ptt')

  assert.match(text, /Tanpa argumen: konversi penuh/)
  assert.match(text, /Dengan argumen: atur mulai\/durasi/)
  assert.match(text, /\.ptt 1:30 15/)
})

test('help menerima alias dan prefix dinamis', () => {
  assert.equal(buildHelp('h'), buildHelp('help'))

  const text = buildHelp('', { prefix: '!' })
  assert.match(text, /Prefix: `!`/)
  assert.match(text, /`!help all`/)
})

test('help mencari command berdasarkan kata kunci', () => {
  const text = buildHelp('sound')
  assert.match(text, /\.asticker/)
  assert.match(text, /Audio pendek di-loop/)
})

test('help memberi saran saat kategori/perintah tidak ditemukan', () => {
  const text = buildHelp('zzz')

  assert.match(text, /BANTUAN TIDAK DITEMUKAN/)
  assert.match(text, /Kategori tersedia/)
  assert.match(text, /\.help status/)
  assert.match(text, /\.help media/)
})

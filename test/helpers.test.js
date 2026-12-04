import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  extractText,
  getMentionMatcher,
  isAfterActivation,
  isGroupJid,
  isIgnorableJid,
  isSelfJid,
  makeMentionMatcher,
  matchesAnyIdentity,
  normalizeIdentitySet,
  normalizeJid,
  parseMediaRange,
} from '../src/helpers.js'

test('extractText membaca conversation, extendedText, caption, dan pesan ephemeral', () => {
  assert.equal(extractText({ message: { conversation: 'halo' } }), 'halo')
  assert.equal(extractText({ message: { extendedTextMessage: { text: '.ping' } } }), '.ping')
  assert.equal(extractText({ message: { imageMessage: { caption: '.sticker' } } }), '.sticker')
  assert.equal(
    extractText({ message: { ephemeralMessage: { message: { conversation: 'rahasia' } } } }),
    'rahasia',
  )
  assert.equal(extractText({}), '')
})

test('mention matcher mendeteksi mentionedJid dan teks @nomor', () => {
  const match = makeMentionMatcher(['628999@s.whatsapp.net'])

  assert.equal(
    match({ message: { extendedTextMessage: { contextInfo: { mentionedJid: ['628999@s.whatsapp.net'] } } } }),
    true,
  )
  assert.equal(match({ message: { conversation: 'halo @628999 ya' } }), true)
  assert.equal(match({ message: { conversation: 'halo @6289999 ya' } }), false)
  assert.equal(match({ message: { conversation: 'halo' } }), false)
})

test('matcher di-cache untuk daftar bot yang sama', () => {
  const a = getMentionMatcher(['1@s.whatsapp.net'])
  const b = getMentionMatcher(['1@s.whatsapp.net'])
  const c = getMentionMatcher(['2@s.whatsapp.net'])

  assert.equal(a, b)
  assert.notEqual(a, c)
})

test('klasifikasi JID', () => {
  assert.equal(isGroupJid('628999-123@g.us'), true)
  assert.equal(isGroupJid('628123@s.whatsapp.net'), false)
  assert.equal(isIgnorableJid('628123@broadcast'), true)
  assert.equal(isIgnorableJid('628123@newsletter'), true)
  assert.equal(isIgnorableJid('status@broadcast'), true)
  assert.equal(isIgnorableJid('628123@s.whatsapp.net'), false)
})

test('normalizeJid dan isSelfJid menangani suffix device serta LID', () => {
  const bots = ['628999:18@s.whatsapp.net', '221307534868608:18@lid']

  assert.equal(normalizeJid('628999:18@s.whatsapp.net'), '628999@s.whatsapp.net')
  assert.equal(isSelfJid('628999@s.whatsapp.net', bots), true)
  assert.equal(isSelfJid('628999:18@s.whatsapp.net', bots), true)
  assert.equal(isSelfJid('221307534868608@lid', bots), true)
  assert.equal(isSelfJid('628111@s.whatsapp.net', bots), false)
})

test('identitas LID dan PN bisa dicocokkan silang', () => {
  const bot = { id: '628999:18@s.whatsapp.net', lid: '221307534868608:18@lid' }
  const botIds = normalizeIdentitySet(bot)

  assert.equal(botIds.has('628999@s.whatsapp.net'), true)
  assert.equal(botIds.has('221307534868608@lid'), true)

  // participants[].id pakai LID, phoneNumber pakai PN
  assert.equal(matchesAnyIdentity({ id: '221307534868608@lid' }, botIds), true)
  assert.equal(
    matchesAnyIdentity({ id: '221307534868608@lid', phoneNumber: '628999@s.whatsapp.net' }, botIds),
    true,
  )
  assert.equal(matchesAnyIdentity({ id: '999@lid', phoneNumber: '628111@s.whatsapp.net' }, botIds), false)
})

test('parseMediaRange menerima detik, mm:ss, mulai+durasi, dan membatasi durasi', () => {
  assert.deepEqual(parseMediaRange([]), { start: 0, duration: null })
  assert.deepEqual(parseMediaRange(['10']), { start: 0, duration: 10 })
  assert.deepEqual(parseMediaRange(['1:30']), { start: 90, duration: null })
  assert.deepEqual(parseMediaRange(['1:30', '10']), { start: 90, duration: 10 })
  assert.deepEqual(parseMediaRange(['90', '10']), { start: 90, duration: 10 })
  assert.deepEqual(parseMediaRange(['10', '999'], { maxDuration: 10 }), { start: 10, duration: 10 })
  assert.equal(parseMediaRange(['abc']), null)
  assert.equal(parseMediaRange(['1:30', '0']), null)
  assert.equal(parseMediaRange(['1', '2', '3']), null)
})

test('pesan sebelum aktivasi dilewati, pesan setelah aktivasi diproses', () => {
  const activation = 1_000

  assert.equal(isAfterActivation({ messageTimestamp: 999 }, activation), false)
  assert.equal(isAfterActivation({ messageTimestamp: 1_000 }, activation), true)
  assert.equal(isAfterActivation({ messageTimestamp: 1_001 }, activation), true)
  assert.equal(isAfterActivation({ messageTimestamp: { toNumber: () => 1_001 } }, activation), true)
  assert.equal(isAfterActivation({}, activation), false)
  assert.equal(isAfterActivation({ messageTimestamp: 0 }, activation), false)
})

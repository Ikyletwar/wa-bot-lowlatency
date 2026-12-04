import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAuthFlow, reconnectDecision } from '../src/auth-flow.js'

const reasons = { loggedOut: 401, connectionReplaced: 440, restartRequired: 515 }

const silentLog = { warn() {}, info() {} }

function makeFlow(overrides = {}) {
  const calls = { qr: [], code: [], warn: [], open: 0 }
  const log = {
    warn: (...args) => calls.warn.push(args),
    info() {},
  }
  const flow = createAuthFlow({
    config: { pairing: false, phone: '', customCode: '' },
    log,
    renderQr: (qr) => calls.qr.push(qr),
    printPairingCode: (code) => calls.code.push(code),
    requestPairingCode: async (_sock, phone, custom) => `${phone}:${custom || '-'}`,
    onOpen: () => calls.open++,
    disconnectReasons: reasons,
    ...overrides,
  })
  return { flow, calls }
}

test('mode QR merender QR tanpa meminta pairing code', async () => {
  const { flow, calls } = makeFlow()
  const sock = { authState: { creds: { registered: false } } }

  await flow.onUpdate({ qr: 'QR-HELLO' }, sock)

  assert.deepEqual(calls.qr, ['QR-HELLO'])
  assert.deepEqual(calls.code, [])
})

test('mode pairing meminta kode sekali dengan nomor dan kode custom', async () => {
  const { flow, calls } = makeFlow({
    config: { pairing: true, phone: '6281234567890', customCode: 'AB12CD34' },
  })
  const sock = { authState: { creds: { registered: false } } }

  await flow.onUpdate({ qr: 'QR-1' }, sock)
  await flow.onUpdate({ qr: 'QR-2' }, sock)

  assert.deepEqual(calls.code, ['6281234567890:AB12CD34'])
  assert.deepEqual(calls.qr, [])
})

test('pairing gagal fallback ke QR', async () => {
  const { flow, calls } = makeFlow({
    config: { pairing: true, phone: '6281234567890', customCode: '' },
    requestPairingCode: async () => {
      throw new Error('Precondition Required')
    },
  })
  const sock = { authState: { creds: { registered: false } } }

  await flow.onUpdate({ qr: 'QR-FALLBACK' }, sock)

  assert.deepEqual(calls.qr, ['QR-FALLBACK'])
  assert.equal(calls.warn.length, 1)
})

test('mode pairing tanpa nomor memberi peringatan dan tetap menampilkan QR', async () => {
  const { flow, calls } = makeFlow({ config: { pairing: true, phone: '', customCode: '' } })

  await flow.onUpdate({ qr: 'QR-NO-PHONE' }, {})

  assert.equal(calls.warn.length, 1)
  assert.deepEqual(calls.qr, ['QR-NO-PHONE'])
})

test('connection open mereset cache QR agar QR baru dirender', async () => {
  const { flow, calls } = makeFlow()
  const sock = { authState: { creds: { registered: true } } }

  await flow.onUpdate({ qr: 'QR-1' }, sock)
  await flow.onUpdate({ qr: 'QR-1' }, sock)
  await flow.onUpdate({ connection: 'open' }, sock)
  await flow.onUpdate({ qr: 'QR-2' }, sock)

  assert.equal(calls.open, 1)
  assert.deepEqual(calls.qr, ['QR-1', 'QR-2'])
})

test('connection open mereset gate pairing untuk sesi berikutnya', async () => {
  const { flow, calls } = makeFlow({
    config: { pairing: true, phone: '6281234567890', customCode: '' },
  })
  const sock = { authState: { creds: { registered: false } } }

  await flow.onUpdate({ qr: 'QR-1' }, sock)
  await flow.onUpdate({ qr: 'QR-2' }, sock)
  await flow.onUpdate({ connection: 'open' }, sock)
  await flow.onUpdate({ qr: 'QR-3' }, sock)

  assert.deepEqual(calls.code, ['6281234567890:-', '6281234567890:-'])
  assert.deepEqual(calls.qr, [])
})

test('close menentukan aksi reconnect berdasarkan status', () => {
  assert.equal(reconnectDecision(401, reasons), 'stop')
  assert.equal(reconnectDecision(440, reasons), 'stop')
  assert.equal(reconnectDecision(515, reasons), 'now')
  assert.equal(reconnectDecision(408, reasons), 'backoff')
  assert.equal(reconnectDecision(undefined, reasons), 'backoff')
})

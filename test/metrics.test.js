import { test } from 'node:test'
import assert from 'node:assert/strict'
import { metrics } from '../src/metrics.js'

test('mencatat first/last internal dan ack', () => {
  metrics.reset()

  metrics.observe(2.5)
  metrics.observe(0.38)
  metrics.observeAck(process.hrtime.bigint() - BigInt(1_000_000))

  const snapshot = metrics.snapshot()
  assert.equal(snapshot.calls, 2)
  assert.equal(snapshot.firstMs, 2.5)
  assert.equal(snapshot.lastMs, 0.38)
  assert.ok(snapshot.ackFirstMs > 0)
  assert.ok(snapshot.ackLastMs > 0)
  assert.equal(snapshot.ackFirstMs, snapshot.ackLastMs)
})

test('reset mengembalikan metrik ke nol', () => {
  metrics.reset()
  metrics.observe(1)
  metrics.reset()

  const snapshot = metrics.snapshot()
  assert.equal(snapshot.calls, 0)
  assert.equal(snapshot.commands, 0)
  assert.equal(snapshot.firstMs, 0)
  assert.equal(snapshot.lastMs, 0)
})

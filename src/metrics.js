const CALL_CAP = 1024
const ACK_CAP = 512

const callBuf = new Float64Array(CALL_CAP)
const ackBuf = new Float64Array(ACK_CAP)
let callCursor = 0
let ackCursor = 0
let callCount = 0
let ackCount = 0
let firstMs = 0
let lastMs = 0
let firstAckMs = 0
let lastAckMs = 0
let opens = 0
let commands = 0
let errors = 0

function percentiles(buf, count) {
  if (!count) return { p50ms: 0, p95ms: 0, maxms: 0 }
  const sorted = Array.from(buf.subarray(0, count)).sort((a, b) => a - b)
  return {
    p50ms: Number(sorted[Math.floor(count * 0.5)].toFixed(3)),
    p95ms: Number(sorted[Math.floor(count * 0.95)].toFixed(3)),
    maxms: Number(sorted[count - 1].toFixed(3)),
  }
}

export const metrics = {
  observe(ms) {
    if (callCount === 0) firstMs = ms
    lastMs = ms
    callBuf[callCursor++ & (CALL_CAP - 1)] = ms
    if (callCount < CALL_CAP) callCount++
  },
  observeAck(t0) {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6
    if (ackCount === 0) firstAckMs = ms
    lastAckMs = ms
    ackBuf[ackCursor++ & (ACK_CAP - 1)] = ms
    if (ackCount < ACK_CAP) ackCount++
  },
  markOpen() {
    opens++
  },
  markCommand() {
    commands++
  },
  markError() {
    errors++
  },
  snapshot() {
    return {
      calls: callCount,
      firstMs: Number(firstMs.toFixed(3)),
      lastMs: Number(lastMs.toFixed(3)),
      ...percentiles(callBuf, callCount),
      ackFirstMs: Number(firstAckMs.toFixed(3)),
      ackLastMs: Number(lastAckMs.toFixed(3)),
      ackP50ms: percentiles(ackBuf, ackCount).p50ms,
      ackP95ms: percentiles(ackBuf, ackCount).p95ms,
      commands,
      errors,
      reconnects: opens,
      uptimeS: Math.round(process.uptime()),
    }
  },
  reset() {
    callCursor = 0
    ackCursor = 0
    callCount = 0
    ackCount = 0
    firstMs = 0
    lastMs = 0
    firstAckMs = 0
    lastAckMs = 0
    opens = 0
    commands = 0
    errors = 0
  },
}

export function startMetricsLogger(log, intervalMs = 30_000) {
  const timer = setInterval(() => log.info(metrics.snapshot(), 'metrics'), intervalMs)
  timer.unref()
  return () => clearInterval(timer)
}

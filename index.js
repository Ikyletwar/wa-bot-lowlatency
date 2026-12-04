import { config } from './config.js'
import { connect, forceReconnect, shutdown } from './src/socket.js'

if (config.help) {
  console.log(`Penggunaan:
  npm start                         scan QR di terminal
  npm run pair -- 6281234567890     pairing code
  node index.js --pair -n 628... --code AB12CD34

Env opsional: PAIR_PHONE, PAIR_CODE, AUTH_DIR, BOT_PREFIX, LOG_LEVEL,
BAILEYS_LOG_LEVEL, RATE_MAX, RATE_WINDOW_MS, METRICS_INTERVAL_MS`)
  process.exit(0)
}

console.log(
  `wa-bot · baileys 7.0.0-rc14 · mode ${config.pairing ? 'pairing' : 'QR'} · prefix "${config.prefix}"`,
)

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    void shutdown()
    setTimeout(() => process.exit(1), 5_000).unref()
  })
}

process.on('uncaughtException', (err) => {
  console.error('uncaughtException:', err)
  forceReconnect()
})

process.on('unhandledRejection', (err) => {
  console.error('unhandledRejection:', err)
  forceReconnect()
})

await connect()

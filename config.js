const digits = (value) => String(value ?? '').replace(/\D/g, '')

export function parseArgs(argv = process.argv.slice(2)) {
  const out = { pairing: false, help: false, phone: '', customCode: '' }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]

    if (arg === '--pair' || arg === '-p') out.pairing = true
    else if (arg === '--help' || arg === '-h') out.help = true
    else if (arg === '--phone' || arg === '-n') out.phone = digits(argv[++i])
    else if (arg === '--code') out.customCode = String(argv[++i] ?? '').trim().toUpperCase()
    else if (arg.startsWith('-')) continue
    else if (!out.phone) out.phone = digits(arg)
  }

  return out
}

export function readConfig(env = process.env, argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const rawCode = args.customCode || String(env.PAIR_CODE || '').trim().toUpperCase()

  return {
    authDir: env.AUTH_DIR || './auth_info',
    qrFile: env.QR_FILE || '',
    prefix: env.BOT_PREFIX || '.',
    pairing: args.pairing || env.PAIR === '1' || env.PAIR === 'true',
    phone: digits(args.phone || env.PAIR_PHONE || env.PHONE_NUMBER || ''),
    customCode: /^[A-Z0-9]{8}$/.test(rawCode) ? rawCode : '',
    help: args.help,
    logLevel: env.LOG_LEVEL || 'info',
    baileysLogLevel: env.BAILEYS_LOG_LEVEL || 'warn',
    waVersionFile: env.WA_VERSION_FILE || '',
    waWebVersion: env.WA_WEB_VERSION || '',
    selfCursorFile: env.SELF_CURSOR_FILE || '',
    processedFile: env.PROCESSED_FILE || '',
    metricsIntervalMs: Number(env.METRICS_INTERVAL_MS || 30_000),
    rateMax: Number(env.RATE_MAX || 12),
    rateWindowMs: Number(env.RATE_WINDOW_MS || 10_000),
  }
}

export function phoneIsValid(phone) {
  return /^\d{8,15}$/.test(String(phone ?? ''))
}

export const config = readConfig()

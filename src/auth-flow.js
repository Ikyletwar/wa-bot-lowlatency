import { phoneIsValid } from '../config.js'

export function reconnectDecision(status, reasons = {}) {
  if (status === reasons.loggedOut) return 'stop'
  if (status === reasons.connectionReplaced) return 'stop'
  if (status === reasons.restartRequired) return 'now'
  return 'backoff'
}

export function createAuthFlow({
  config,
  log,
  renderQr,
  printPairingCode,
  requestPairingCode,
  onOpen,
  disconnectReasons = {},
}) {
  let pairingRequested = false
  let renderedQr = ''

  const showQr = (qr) => {
    if (!qr || qr === renderedQr) return
    renderedQr = qr
    renderQr?.(qr)
  }

  return {
    async onUpdate(update, sock) {
      const { connection, qr, lastDisconnect } = update ?? {}

      if (qr) {
        const registered = Boolean(sock?.authState?.creds?.registered)
        const canPair = Boolean(
          config?.pairing && config?.phone && phoneIsValid(config.phone) && !registered,
        )

        if (canPair && !pairingRequested) {
          pairingRequested = true
          try {
            const code = await requestPairingCode(sock, config.phone, config.customCode)
            printPairingCode?.(code)
          } catch (err) {
            pairingRequested = false
            log?.warn?.({ err: err?.message || String(err) }, 'pairing gagal; fallback QR')
            showQr(qr)
          }
        } else if (!pairingRequested || !config?.pairing) {
          if (config?.pairing && !config?.phone) {
            log?.warn?.('Mode pairing butuh nomor: --pair 628... atau PAIR_PHONE=628...')
          } else if (config?.pairing && config?.phone && !phoneIsValid(config.phone)) {
            log?.warn?.('Nomor pairing tidak valid: pakai digit + kode negara, tanpa "+"')
          }
          showQr(qr)
        }
      }

      if (connection === 'open') {
        pairingRequested = false
        renderedQr = ''
        onOpen?.(sock)
        return null
      }

      if (connection === 'close') {
        const status = lastDisconnect?.error?.output?.statusCode
        return reconnectDecision(status, disconnectReasons)
      }

      return null
    },

    get pairingRequested() {
      return pairingRequested
    },
  }
}

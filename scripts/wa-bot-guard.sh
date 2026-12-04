#!/usr/bin/env bash
set -u

ENV_FILE=${WA_BOT_ENV:-$HOME/.config/wa-bot/wa-bot.env}
if [ -r "$ENV_FILE" ]; then
  set -a
  . "$ENV_FILE"
  set +a
fi

APP_DIR=${APP_DIR:-/home/nihongo/Dokumen/Default Project/wa-bot}
NODE_BIN=${NODE_BIN:-/home/nihongo/.local/share/fnm/node-versions/v24.22.2/installation/bin/node}
STATE_DIR=${STATE_DIR:-$HOME/.local/state/wa-bot}
LOG_FILE=${LOG_FILE:-$STATE_DIR/wa-bot.log}
AUTH_DIR=${AUTH_DIR:-$APP_DIR/auth_info}
QR_FILE=${QR_FILE:-$STATE_DIR/qr-current.txt}
LOG_LEVEL=${LOG_LEVEL:-info}
BAILEYS_LOG_LEVEL=${BAILEYS_LOG_LEVEL:-warn}
NODE_OPTIONS=${NODE_OPTIONS:---max-old-space-size=192}

mkdir -p "$STATE_DIR" "$(dirname "$LOG_FILE")"
exec >>"$LOG_FILE" 2>&1

log() {
  printf '%s [guard] %s\n' "$(date -Is)" "$*"
}

exec 9>"$STATE_DIR/guard.lock"
if ! flock -n 9; then
  log 'guard lain sudah aktif'
  exit 0
fi
echo $$ >"$STATE_DIR/guard.pid"

child=''
cleanup() {
  [ -n "$child" ] && rm -f "$STATE_DIR/bot.pid"
  rm -f "$STATE_DIR/guard.pid"
}

stop() {
  trap - TERM INT EXIT
  if [ -n "$child" ] && kill -0 "$child" 2>/dev/null; then
    kill -TERM "$child" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 "$child" 2>/dev/null || break
      sleep 1
    done
    kill -KILL "$child" 2>/dev/null || true
  fi
  cleanup
  log 'guard berhenti'
  exit 0
}

trap stop TERM INT
trap cleanup EXIT

if [ -f "$LOG_FILE" ] && [ "$(wc -c <"$LOG_FILE")" -gt 20971520 ]; then
  : >"$LOG_FILE"
  log 'log dirotasi (20 MB)'
fi

if pgrep -f 'node .*index\.js$' >/dev/null 2>&1; then
  log 'proses bot lain masih aktif; guard tidak start'
  exit 0
fi

attempt=0
while :; do
  if [ -e "$STATE_DIR/disabled" ]; then
    sleep 30
    continue
  fi

  if ! cd "$APP_DIR"; then
    log "APP_DIR tidak ditemukan: $APP_DIR"
    exit 1
  fi

  mark=$(wc -l <"$LOG_FILE")
  env HOME="$HOME" \
    LOG_LEVEL="$LOG_LEVEL" \
    BAILEYS_LOG_LEVEL="$BAILEYS_LOG_LEVEL" \
    NODE_OPTIONS="$NODE_OPTIONS" \
    AUTH_DIR="$AUTH_DIR" \
    QR_FILE="$QR_FILE" \
    "$NODE_BIN" index.js &
  child=$!
  echo "$child" >"$STATE_DIR/bot.pid"
  attempt=$((attempt + 1))
  log "start attempt=$attempt pid=$child"

  (
    deadline=$(( $(date +%s) + 60 ))
    while kill -0 "$child" 2>/dev/null; do
      if tail -n "+$((mark + 1))" "$LOG_FILE" | grep -q '"msg":"terhubung"'; then
        exit 0
      fi
      if [ "$(date +%s)" -ge "$deadline" ]; then
        printf '%s [guard] connector belum open 60s; paksa restart\n' "$(date -Is)" >>"$LOG_FILE"
        kill -TERM "$child" 2>/dev/null || true
        exit 0
      fi
      sleep 5
    done
  ) &
  health=$!

  wait "$child"
  rc=$?
  kill "$health" 2>/dev/null || true
  wait "$health" 2>/dev/null || true
  child=''
  rm -f "$STATE_DIR/bot.pid"

  if [ -e "$STATE_DIR/disabled" ]; then
    log 'disabled; tidak restart'
    continue
  fi

  if tail -n "+$((mark + 1))" "$LOG_FILE" | grep -q 'Sesi tidak bisa dilanjutkan'; then
    : >"$STATE_DIR/disabled"
    log 'logout/440 terdeteksi; guard pause. auth_info sengaja dipertahankan.'
    continue
  fi

  delay=$((3 + attempt * 2))
  [ "$delay" -gt 30 ] && delay=30
  delay=$((delay + RANDOM % 3))
  log "bot exit rc=$rc; restart dalam ${delay}s"
  sleep "$delay"
done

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
QR_FILE=${QR_FILE:-$STATE_DIR/qr-current.txt}
AUTH_DIR=${AUTH_DIR:-$APP_DIR/auth_info}
LOG_LEVEL=${LOG_LEVEL:-info}
BAILEYS_LOG_LEVEL=${BAILEYS_LOG_LEVEL:-warn}
NODE_OPTIONS=${NODE_OPTIONS:---max-old-space-size=192}

GUARD="$APP_DIR/scripts/wa-bot-guard.sh"
CONTROL="$APP_DIR/scripts/wa-bot-control.sh"
MARKER='wa-bot-guard'

alive() {
  [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null
}

guard_pid() {
  cat "$STATE_DIR/guard.pid" 2>/dev/null || true
}

find_guard_pid() {
  local p
  p=$(guard_pid)
  if alive "$p"; then
    printf '%s\n' "$p"
    return 0
  fi
  p=$(pgrep -f "bash .*wa-bot-guard\.sh" | head -n 1 || true)
  [ -n "$p" ] && printf '%s\n' "$p"
}

find_bot_pid() {
  local p cwd
  p=$(cat "$STATE_DIR/bot.pid" 2>/dev/null || true)
  if alive "$p" && [ "$(readlink "/proc/$p/cwd" 2>/dev/null)" = "$APP_DIR" ]; then
    printf '%s\n' "$p"
    return 0
  fi
  for p in $(pgrep -f 'node .*index\.js$' 2>/dev/null || true); do
    cwd=$(readlink "/proc/$p/cwd" 2>/dev/null || true)
    if [ "$cwd" = "$APP_DIR" ]; then
      printf '%s\n' "$p"
      return 0
    fi
  done
}

case "${1:-status}" in
  install)
    mkdir -p "$STATE_DIR" "$(dirname "$ENV_FILE")"

    cat >"$ENV_FILE" <<EOF
APP_DIR='$APP_DIR'
NODE_BIN='$NODE_BIN'
STATE_DIR='$STATE_DIR'
LOG_FILE='$LOG_FILE'
AUTH_DIR='$AUTH_DIR'
QR_FILE='$QR_FILE'
LOG_LEVEL='$LOG_LEVEL'
BAILEYS_LOG_LEVEL='$BAILEYS_LOG_LEVEL'
NODE_OPTIONS='$NODE_OPTIONS'
STARTUP_TIMEOUT_MS='45000'
WA_VERSION_FILE='$STATE_DIR/wa-version.txt'
SELF_CURSOR_FILE='$STATE_DIR/self-cursor.txt'
PROCESSED_FILE='$STATE_DIR/processed-ids.json'
NOTIFY_TIMEOUT_MS='240000'
FFMPEG_TIMEOUT_MS='120000'
EOF
    chmod 600 "$ENV_FILE"
    chmod +x "$GUARD" "$CONTROL"

    (
      crontab -l 2>/dev/null | grep -v "$MARKER" || true
      echo "@reboot sleep 60; rm -f '$STATE_DIR/disabled'; '$CONTROL' ensure >/dev/null 2>&1 # $MARKER"
      echo "* * * * * '$CONTROL' ensure >/dev/null 2>&1 # $MARKER"
    ) | crontab -

    ln -sfn "$LOG_FILE" /tmp/opencode/wa-bot-live.log
    echo "Terpasang. Aktifkan dengan: $CONTROL start"
    ;;

  start)
    rm -f "$STATE_DIR/disabled"
    "$CONTROL" ensure
    echo "Diminta start. Cek: $CONTROL status"
    ;;

  ensure)
    gp=$(find_guard_pid)
    if alive "$gp"; then
      printf '%s\n' "$gp" >"$STATE_DIR/guard.pid"
      bp=$(cat "$STATE_DIR/bot.pid" 2>/dev/null || true)
      if ! alive "$bp"; then
        bp=$(pgrep -P "$gp" -f 'node .*index\.js$' | head -n 1 || true)
        [ -n "$bp" ] && printf '%s\n' "$bp" >"$STATE_DIR/bot.pid"
      fi
      exit 0
    fi
    [ -e "$STATE_DIR/disabled" ] && exit 0

    bp=$(find_bot_pid)
    if alive "$bp"; then
      printf '%s [control] membunuh bot orphan %s\n' "$(date -Is)" "$bp" >>"$LOG_FILE"
      kill -TERM "$bp" 2>/dev/null || true
      for _ in 1 2 3 4 5; do
        alive "$bp" || break
        sleep 1
      done
      kill -KILL "$bp" 2>/dev/null || true
    fi

    rm -f "$STATE_DIR/guard.pid" "$STATE_DIR/bot.pid" "$STATE_DIR/guard.lock"
    setsid nohup "$GUARD" >>"$STATE_DIR/guard.out" 2>&1 </dev/null &
    ;;

  stop)
    : >"$STATE_DIR/disabled"
    gp=$(find_guard_pid)
    if alive "$gp"; then
      kill -TERM "$gp" 2>/dev/null || true
      for _ in 1 2 3 4 5; do
        alive "$gp" || break
        sleep 1
      done
      kill -KILL "$gp" 2>/dev/null || true
    fi
    bp=$(find_bot_pid)
    if alive "$bp"; then
      kill -TERM "$bp" 2>/dev/null || true
      for _ in 1 2 3 4 5; do
        alive "$bp" || break
        sleep 1
      done
      kill -KILL "$bp" 2>/dev/null || true
    fi
    rm -f "$STATE_DIR/guard.pid" "$STATE_DIR/bot.pid"
    echo "Dihentikan. Cron tidak akan menyalakan ulang sampai 'start'."
    ;;

  status)
    gp=$(find_guard_pid)
    bp=$(find_bot_pid)
    printf 'guard : %s\n' "$(alive "$gp" && echo "aktif ($gp)" || echo '-')"
    printf 'bot   : %s\n' "$(alive "$bp" && echo "aktif ($bp)" || echo '-')"
    printf 'mode  : cron @reboot + watchdog 1 menit\n'
    printf 'log   : %s\n' "$LOG_FILE"
    if [ -e "$STATE_DIR/disabled" ]; then
      printf 'status: DISABLED (jalankan start untuk mengaktifkan)\n'
    fi
    echo '--- baris terakhir ---'
    tail -n 15 "$LOG_FILE" 2>/dev/null || true
    ;;

  *)
    echo "Penggunaan: $CONTROL {install|start|stop|status|ensure}"
    exit 1
    ;;
esac

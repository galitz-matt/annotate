#!/usr/bin/env bash
# Start/stop a dev instance of the app (hot-reloading frontend, auto-rebuilding Rust).
#   scripts/dev.sh start|stop|restart|status|logs
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$ROOT/.dev"
PIDFILE="$STATE/dev.pid"
LOG="$STATE/dev.log"
PORT=1420 # must match vite.config.ts (strictPort)

mkdir -p "$STATE"

running() {
  [[ -f "$PIDFILE" ]] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null
}

port_pids() { lsof -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null || true; }

start() {
  if running; then
    echo "Dev instance already running (pid $(cat "$PIDFILE")). Use 'restart' to rebuild from scratch."
    return 0
  fi
  if [[ -n "$(port_pids)" ]]; then
    echo "Port $PORT is in use by something that isn't this dev instance (pids: $(port_pids | tr '\n' ' '))." >&2
    echo "Stop it, or run 'scripts/dev.sh stop' if it's a leftover dev server." >&2
    return 1
  fi
  command -v bun >/dev/null || { echo "bun not found on PATH" >&2; return 1; }

  : >"$LOG"
  cd "$ROOT" || return 1
  # Job control gives the child its own process group, so 'stop' can take down vite, cargo and the app together.
  set -m
  nohup bun run tauri dev >>"$LOG" 2>&1 &
  echo $! >"$PIDFILE"
  set +m

  echo "Starting dev instance (pid $(cat "$PIDFILE")). First Rust build can take a few minutes."
  echo "Logs: scripts/dev.sh logs"
  # Wait for the window process, bail out early if the build dies.
  for _ in $(seq 1 600); do
    if ! running; then
      echo "Dev instance exited during startup. Last log lines:" >&2
      tail -n 25 "$LOG" >&2
      rm -f "$PIDFILE"
      return 1
    fi
    if pgrep -f "target/debug/annotate" >/dev/null 2>&1; then
      echo "Up. Frontend edits hot-reload; Rust edits rebuild and relaunch automatically."
      return 0
    fi
    sleep 1
  done
  echo "Still building after 10 minutes; check 'scripts/dev.sh logs'." >&2
}

stop() {
  local stopped=0
  if running; then
    local pid pgid
    pid="$(cat "$PIDFILE")"
    pgid="$(ps -o pgid= -p "$pid" | tr -d ' ')"
    # Negative pid = the whole process group.
    kill -TERM -- "-$pgid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
    for _ in $(seq 1 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    kill -0 "$pid" 2>/dev/null && kill -KILL -- "-$pgid" 2>/dev/null
    stopped=1
  fi
  rm -f "$PIDFILE"
  # Sweep leftovers (a crashed launcher can orphan vite or the app window).
  local leftovers
  leftovers="$(port_pids)"
  [[ -n "$leftovers" ]] && { kill $leftovers 2>/dev/null; stopped=1; }
  pkill -f "$ROOT/src-tauri/target/debug/annotate" 2>/dev/null && stopped=1
  if ((stopped)); then echo "Dev instance stopped."; else echo "Dev instance wasn't running."; fi
}

status() {
  if running; then
    echo "Running (pid $(cat "$PIDFILE")), log: $LOG"
    pgrep -f "target/debug/annotate" >/dev/null && echo "App window process: up" || echo "App window process: not up yet (still building?)"
  else
    echo "Not running."
    return 1
  fi
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  status) status ;;
  logs) touch "$LOG"; tail -n 50 -f "$LOG" ;;
  *) echo "Usage: scripts/dev.sh {start|stop|restart|status|logs}" >&2; exit 2 ;;
esac

#!/usr/bin/env bash
# Stops what start.command launches: the Astro dev server and the API.
#
# Only processes running from this repo's frontend/ and backend/ are touched.
# Anything else on those ports — another project, another checkout — is reported
# and left running.
set -uo pipefail
cd "$(dirname "$0")"
DIR="$PWD"

# The API port can be overridden in backend/.env; Astro walks up the range when
# 4321 is already taken.
API_PORT=$(sed -n 's/^[[:space:]]*PORT=\([0-9]\{1,\}\).*/\1/p' backend/.env 2>/dev/null | tail -1)
API_PORT=${API_PORT:-4001}
WEB_PORTS="4321 4322 4323 4324"

OWN_PGID=$(ps -o pgid= -p $$ | tr -d ' ')
stopped=0

cwd_of() { lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1; }

# Kill the whole job — npm, the file watcher and the server it supervises — not
# just the one process holding the port, which the watcher would restart.
stop_pid() {
  local pid=$1 pgid target
  pgid=$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')
  if [ -n "$pgid" ] && [ "$pgid" != "$OWN_PGID" ] && [ "$pgid" != "1" ]; then
    target="-$pgid" # the whole job
  else
    target="$pid" # just this process
  fi

  kill -TERM "$target" 2>/dev/null || true
  for _ in $(seq 20); do
    kill -0 "$pid" 2>/dev/null || return 0
    sleep 0.1
  done
  kill -KILL "$target" 2>/dev/null || true
}

sweep() { # $1 = port, $2 = workspace that owns it, $3 = label
  local pid cwd
  for pid in $(lsof -ti "tcp:$1" -sTCP:LISTEN 2>/dev/null); do
    cwd=$(cwd_of "$pid")
    case "$cwd" in
      "$DIR/$2" | "$DIR/$2"/*)
        stop_pid "$pid"
        echo "stopped $3 on :$1 (pid $pid)"
        stopped=$((stopped + 1))
        ;;
      *)
        echo "left alone: :$1 is held by ${cwd:-an unreadable process} (pid $pid), not this project"
        ;;
    esac
  done
}

# Astro's dev server runs in the background, so let it shut itself down
# properly first. It reports "No dev server is running." and still exits 0, so
# read the message rather than the status code.
if [ -d frontend/node_modules ]; then
  reply=$( (cd frontend && npx --no-install astro dev stop) 2>&1 )
  case "$reply" in
    *"No dev server is running"*) ;;
    *)
      echo "stopped the astro dev server"
      stopped=$((stopped + 1))
      ;;
  esac
fi

for port in $WEB_PORTS; do sweep "$port" frontend "the frontend"; done
sweep "$API_PORT" backend "the API"

[ "$stopped" -gt 0 ] || echo "nothing of this project was running"

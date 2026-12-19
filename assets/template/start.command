#!/usr/bin/env bash
# Opens two Terminal windows: backend (:4001) and frontend (:4321).
set -euo pipefail
cd "$(dirname "$0")"
DIR="$PWD"

[ -f frontend/.env ] || cp frontend/.env.example frontend/.env

new_window() {  # $1 = workspace dir, $2 = command to run in it
  osascript >/dev/null \
    -e "tell application \"Terminal\" to do script \"cd '$DIR/$1' && { [ -d node_modules ] || npm install; } && $2\"" \
    -e 'tell application "Terminal" to activate'
}

new_window backend  'npm run dev'
# --background detaches the dev server, which is what makes the `&&` reach the
# log follower and what lets stop.command shut it down with `astro dev stop`.
new_window frontend 'npm run dev -- --background && npx astro dev logs'

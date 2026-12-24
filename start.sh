#!/usr/bin/env bash
# start.sh — run Dobby's D&D. Loads .env if it exists.
set -euo pipefail
cd "$(dirname "$0")"
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi
exec node server.js

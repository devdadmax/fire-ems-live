#!/usr/bin/env bash
# Serves the built site and worker for Playwright with a throwaway local D1 database.
set -euo pipefail

STATE_DIR=".wrangler/e2e-state"
PORT="${E2E_PORT:-8811}"
INSPECTOR_PORT="${E2E_INSPECTOR_PORT:-8812}"

export WRANGLER_SEND_METRICS=false
export WRANGLER_HIDE_BANNER=true

rm -rf "$STATE_DIR"
pnpm exec astro build
pnpm exec wrangler d1 migrations apply DB --local --env e2e --persist-to "$STATE_DIR"
exec pnpm exec wrangler dev --env e2e --persist-to "$STATE_DIR" \
  --port "$PORT" --inspector-port "$INSPECTOR_PORT" --ip 127.0.0.1 \
  --show-interactive-dev-session=false

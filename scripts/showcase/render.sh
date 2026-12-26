#!/usr/bin/env bash
# Captures every Runway dashboard route in dark and light, then composes the
# studio-framed WebP boards, refreshed social-preview.png and overview and
# deployment captures into docs/assets/.
#
# Requirements: Node.js 22+, a Chromium/Chrome binary, and dashboard
# dependencies installed once with `pnpm install --dir dashboard` (compose
# reads Host Grotesk and JetBrains Mono from dashboard/node_modules).
#
# Run against a seeded local Runway instance listening on RUNWAY_BASE_URL.
# Environment:
#   RUNWAY_BASE_URL   default http://127.0.0.1:18077
#   RUNWAY_EMAIL      default maya@example.com
#   RUNWAY_PASSWORD   default demo-pass-2026
#   RAW_DIR           default .cache/showcase-raw (ignored by git)
#   OUT_DIR           default docs/assets
#   CHROME_BIN        default google-chrome, or chromium when found
#   SHOWCASE_KEEP_RAW set to 1 to keep the raw screenshots after composing
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

export RAW_DIR="${RAW_DIR:-$ROOT/.cache/showcase-raw}"

node scripts/showcase/capture.mjs
node scripts/showcase/compose.mjs

if [[ "${SHOWCASE_KEEP_RAW:-0}" != "1" ]]; then
  rm -rf "$RAW_DIR"
fi

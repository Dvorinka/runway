#!/usr/bin/env bash
# Fixture tests for scripts/install-cli.sh (no network).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/pkg" "$tmp/rel/v0.0.1"
printf '#!/bin/sh\necho "runway 0.0.1"\n' > "$tmp/pkg/runway"; chmod +x "$tmp/pkg/runway"
tar -czf "$tmp/rel/v0.0.1/runway-linux-x64.tar.gz" -C "$tmp/pkg" runway
(cd "$tmp/rel/v0.0.1" && sha256sum runway-linux-x64.tar.gz > SHA256SUMS)
RUNWAY_RELEASE_BASE_URL="file://$tmp/rel" RUNWAY_OS=linux RUNWAY_ARCH=x86_64 \
  "$here/install-cli.sh" --version v0.0.1 --prefix "$tmp/pfx" >/dev/null
[[ -x "$tmp/pfx/bin/runway" ]] || { echo "FAIL: install-cli did not install binary" >&2; exit 1; }
printf '%064d  runway-linux-x64.tar.gz
' 0 > "$tmp/rel/v0.0.1/SHA256SUMS"
if RUNWAY_RELEASE_BASE_URL="file://$tmp/rel" RUNWAY_OS=linux RUNWAY_ARCH=x86_64 \
  "$here/install-cli.sh" --version v0.0.1 --prefix "$tmp/bad" >/dev/null 2>&1; then
  echo "FAIL: install-cli accepted a bad checksum" >&2; exit 1
fi
[[ ! -e "$tmp/bad/bin/runway" ]] || { echo "FAIL: installed after mismatch" >&2; exit 1; }
"$here/install-cli.sh" --help >/dev/null
"$here/install-cli.sh" --version v0.0.1 --dry-run >/dev/null
echo "Runway installer tests passed"

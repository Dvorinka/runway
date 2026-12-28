#!/usr/bin/env bash
# Runway CLI installer (Linux and macOS).
#
#   curl -fsSL https://raw.githubusercontent.com/Dvorinka/runway/main/scripts/install-cli.sh | bash
#
# Downloads the matching release binary, verifies SHA256SUMS when the release
# publishes it, and installs `runway` into $HOME/.local/bin by default. The
# same binary is also the server (`runway serve`); see install.sh for the full
# Docker Compose app installer.
# Options:
#   --version vX.Y.Z   install a pinned release instead of the latest
#   --prefix DIR       install into DIR/bin (default: $HOME/.local)
#   --bin-dir DIR      install directly into DIR
#   --dry-run          print the plan without downloading or installing
#   -h, --help         show this help
# Environment overrides:
#   RUNWAY_VERSION, RUNWAY_PREFIX, RUNWAY_OS, RUNWAY_ARCH,
#   RUNWAY_RELEASE_BASE_URL (default: GitHub releases download URL)
set -euo pipefail

REPO="Dvorinka/runway"
VERSION="${RUNWAY_VERSION:-}"
PREFIX="${RUNWAY_PREFIX:-$HOME/.local}"
BIN_DIR=""
DRY_RUN=0
RELEASE_BASE="${RUNWAY_RELEASE_BASE_URL:-}"

die() { printf 'error: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "required tool not found: $1"; }
usage() { sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version) [[ $# -ge 2 ]] || die "--version needs a value, e.g. --version v1.3.2"; VERSION="$2"; shift ;;
    --version=*) VERSION="${1#--version=}" ;;
    --prefix) [[ $# -ge 2 ]] || die "--prefix needs a directory"; PREFIX="$2"; shift ;;
    --prefix=*) PREFIX="${1#--prefix=}" ;;
    --bin-dir) [[ $# -ge 2 ]] || die "--bin-dir needs a directory"; BIN_DIR="$2"; shift ;;
    --bin-dir=*) BIN_DIR="${1#--bin-dir=}" ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage ;;
    *) die "unknown argument: $1 (try --help)" ;;
  esac
  shift
done

os=$(uname -s)
arch=$(uname -m)
[[ -n "${RUNWAY_OS:-}" ]] && os="$RUNWAY_OS"
[[ -n "${RUNWAY_ARCH:-}" ]] && arch="$RUNWAY_ARCH"
case "$os" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  linux|darwin) ;;
  *) die "unsupported OS '$os' - Runway publishes linux and darwin CLI binaries; on Windows use npm (@tdvorakdev/runway) or WSL" ;;
esac
case "$arch" in
  x86_64|amd64) arch=x64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) die "unsupported architecture '$arch' (x64/arm64 only)" ;;
esac

need curl
need tar
if [[ -z "$VERSION" ]]; then
  if [[ $DRY_RUN -eq 1 ]]; then
    echo "dry-run: no version pinned (set RUNWAY_VERSION or --version vX.Y.Z); skipping latest lookup"
    VERSION="vX.Y.Z"
  else
    loc=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest" 2>/dev/null) ||
      die "could not resolve the latest Runway release - check your network, or pin one: --version v1.3.2"
    VERSION=${loc##*/tag/}
    [[ -n "$VERSION" && "$VERSION" != "$loc" ]] || die "could not read version from '$loc'"
  fi
fi
case "$VERSION" in v*) ;; *) VERSION="v$VERSION" ;; esac
asset="runway-${os}-${arch}.tar.gz"
if [[ -n "$RELEASE_BASE" ]]; then
  url="${RELEASE_BASE%/}/$VERSION/$asset"
  sumurl="${RELEASE_BASE%/}/$VERSION/SHA256SUMS"
else
  url="https://github.com/$REPO/releases/download/$VERSION/$asset"
  sumurl="https://github.com/$REPO/releases/download/$VERSION/SHA256SUMS"
fi
if [[ -n "$BIN_DIR" ]]; then bin_dir="$BIN_DIR"; else bin_dir="$PREFIX/bin"; fi
target="$bin_dir/runway"

if [[ $DRY_RUN -eq 1 ]]; then
  echo "dry-run: $url"
  echo "dry-run: checksums $sumurl (verified when present)"
  echo "dry-run: os=$os arch=$arch asset=$asset version=$VERSION target=$target"
  exit 0
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM
echo "runway $VERSION ($os/$arch) -> $url"
curl -fsSL -o "$tmp/$asset" "$url" || die "download failed for $asset (check that $VERSION publishes $os/$arch)"
if curl -fsSL -o "$tmp/SHA256SUMS" "$sumurl" 2>/dev/null; then
  expected=$(awk -v name="$asset" '
    {
      line = $0; sub(/^[ \t]+/, "", line)
      digest = substr(line, 1, 64); rest = substr(line, 65)
      if (length(digest) == 64 && digest ~ /^[0-9a-fA-F]+$/ && rest ~ /^[ \t]+\*?[^ \t]/) {
        sub(/^[ \t]+\*?/, "", rest)
        if (rest == name) { print tolower(digest); found = 1; exit }
      }
    }
    END { if (!found) exit 3 }
  ' "$tmp/SHA256SUMS") || die "SHA256SUMS has no entry for $asset"
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$tmp/$asset" | awk '{print tolower($1)}')
  elif command -v shasum >/dev/null 2>&1; then
    actual=$(shasum -a 256 "$tmp/$asset" | awk '{print tolower($1)}')
  else
    die "sha256sum or shasum is required to verify $asset"
  fi
  [[ "$actual" == "$expected" ]] || die "checksum mismatch for $asset (expected $expected, got $actual); nothing installed"
  echo "checksum verified for $asset"
else
  echo "warning: this release has no SHA256SUMS asset; skipping checksum verification" >&2
fi

tar -tzf "$tmp/$asset" > "$tmp/members" || die "could not list $asset"
while IFS= read -r member; do
  [[ -n "$member" ]] || continue
  case "$member" in /*) die "unsafe archive member (absolute path): $member" ;; esac
  case "/$member/" in */../*) die "unsafe archive member (parent traversal): $member" ;; esac
done < "$tmp/members"
mkdir -p "$tmp/extract"
tar -xzf "$tmp/$asset" -C "$tmp/extract" || die "could not extract $asset"
binary=$(find "$tmp/extract" -type f -name runway | head -n 1)
[[ -n "$binary" && -s "$binary" ]] || die "$asset did not contain a runway binary"

mkdir -p "$bin_dir" || die "cannot create $bin_dir"
install -m 0755 "$binary" "$target" || die "could not install to $target"
echo "installed $target ($VERSION)"
case ":$PATH:" in *":$bin_dir:"*) ;; *) echo "note: $bin_dir is not on your PATH - add it or run with the full path" ;; esac
"$target" --version 2>/dev/null || true
echo "next: runway login --server https://your-runway.example.com"
echo "completions: runway completions bash|zsh|fish"

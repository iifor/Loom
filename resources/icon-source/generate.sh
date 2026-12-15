#!/bin/bash
# Generate desktop icon assets from the Loom artwork.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$PROJECT_DIR"

SOURCE="$SCRIPT_DIR/loom.png"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT
ICONSET="$TEMP_DIR/icon.iconset"
mkdir -p "$ICONSET"

for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$SOURCE" --out "${ICONSET}/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" "$SOURCE" --out "${ICONSET}/icon_${size}x${size}@2x.png" >/dev/null
done

iconutil -c icns "$ICONSET" -o resources/build/icon.icns
cp "$ICONSET/icon_512x512@2x.png" resources/build/icon.png
cp "$ICONSET/icon_256x256.png" resources/icon.png
cp resources/icon.png resources/icon-dev.png
cp resources/icon.png resources/icon-dev-mac.png
node "$SCRIPT_DIR/generate-menu-bar.mjs"
node config/scripts/desktop-distribution/windows/trim-windows-icon-source.mjs

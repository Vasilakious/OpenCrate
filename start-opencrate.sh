#!/bin/sh
# Start OpenCrate from source on Linux. Installs dependencies with npm on first run.
# Released builds (AppImage, .deb, .rpm) do not need this script.
set -e
cd "$(dirname "$0")"
if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js 22 or newer (with npm) is required to run OpenCrate from source." >&2
  echo "Install it from your distribution (for example: sudo apt install nodejs npm) or use the AppImage from the releases page." >&2
  exit 1
fi
if [ ! -x node_modules/electron/dist/electron ]; then
  echo "Installing dependencies (first run)..."
  npm install
fi
exec npm start -- "$@"

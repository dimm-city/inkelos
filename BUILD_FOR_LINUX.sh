#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/app"

npm ci
npm run dist -- --linux AppImage --x64

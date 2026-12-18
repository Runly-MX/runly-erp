#!/bin/sh
# Regenerates the AirFlow UI into the runtime and rebuilds the debug and release-lab POS binaries (no installer bundle).
set -e
cd "$(dirname "$0")/../../.."
node packages/pos-ui/build.mjs apps/local-runtime/ui/pos-ui --scan apps/local-runtime/ui >/dev/null
(cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build 2>&1 | tail -1)
node apps/local-runtime/scripts/build-pos.mjs lab --no-bundle 2>&1 | grep -E "Finished|error" || true

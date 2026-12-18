#!/bin/sh
# Runs the AirFlow-relevant POS labs one after another on the current debug and release-lab binaries
# (run airflow-rebuild.sh first; never edit src-tauri or ui while a batch runs: the preflight hash would go stale).
# Usage: sh apps/local-runtime/scripts/airflow-batch.sh [lab ...]   Results: $OUT/<lab>.log and $OUT/summary.txt
# Logs hold host names and network addresses of this machine: keep them local, never commit them.
cd "$(dirname "$0")/../../.." || exit 1
OUT=${OUT:-.artifacts/airflow-e1/batch}; mkdir -p "$OUT"
LABS=${*:-instance photo customer card tender till pos receipt refund scan-engine scale label display ticket-designer device-hub device-hub-f04b device-hub-integrated commerce commerce-pro f05c0-pos f05c0-refund shell edge-pos edge-hybrid-pos edge-permanent edge-admin-center visual-matrix}
echo "== $(date -u +%FT%TZ) HEAD $(git rev-parse --short HEAD)" >> "$OUT/summary.txt"
for L in $LABS; do
  LAB_SHOTS=$OUT/shots-$L timeout 1500 node apps/local-runtime/scripts/$L-lab.mjs > "$OUT/$L.log" 2>&1
  # Count step lines only: passing steps often mention FAILED states in their evidence.
  echo "$L exit=$? ok=$(grep -c '^OK ' "$OUT/$L.log") fail=$(grep -c '^FAIL ' "$OUT/$L.log") skip=$(grep -c '^SKIP ' "$OUT/$L.log")" >> "$OUT/summary.txt"
done
echo DONE >> "$OUT/summary.txt"

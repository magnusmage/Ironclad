#!/usr/bin/env bash
# Start a local X Layer mainnet fork with anvil (workbook: dev/rehearse for free).
# The fork carries the REAL TapeOut contracts and circuits, with unlimited free
# OKB — so you can mint/tapeout/deploy against the genuine protocol at no cost.
#
# Requires Foundry (see docs/HARNESS.md). Then:
#   ./scripts/anvil-fork.sh
# and in another shell:
#   FORK_RPC=http://127.0.0.1:8545 npx tsx scripts/read-live.ts
set -euo pipefail

RPC="${XLAYER_RPC_URL:-https://rpc.xlayer.tech}"
PORT="${PORT:-8545}"

echo "Forking X Layer mainnet from $RPC on http://127.0.0.1:$PORT (chainId 196)…"
exec anvil \
  --fork-url "$RPC" \
  --chain-id 196 \
  --host 127.0.0.1 \
  --port "$PORT"

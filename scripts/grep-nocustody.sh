#!/usr/bin/env bash
# T-18 (FR-18): the product contracts contain no custody primitives.
# Authoritative source grep over contracts/src (the product), not test/script tooling.
set -euo pipefail
cd "$(dirname "$0")/.."
PATTERN='payable|\.transfer\(|\.send\(|call\{value|selfdestruct|delegatecall'
# Strip comments first so the prose describing what the contract does NOT do
# (which necessarily names these primitives) is not mistaken for code.
CODE="$(perl -0777 -pe 's{//[^\n]*}{}g; s{/\*.*?\*/}{}gs' contracts/src/*.sol)"
if printf '%s' "$CODE" | grep -nEi "$PATTERN"; then
  echo "T-18 FAIL: custody primitive found in contracts/src" >&2
  exit 1
fi
echo "T-18 PASS: no payable / transfer / call{value} / selfdestruct / delegatecall in contracts/src"

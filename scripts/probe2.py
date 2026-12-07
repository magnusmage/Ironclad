#!/usr/bin/env python3
"""Dump full ABI of the transistors contract + opener, and probe cost getters
to settle per-transistor vs per-call. Reads only."""
import json, re, urllib.request

RPC = "https://rpc.xlayer.tech"
TRANSISTORS = "0x8e71fc45ff47e5a7ba1ad2960793ebadd2739d9e"
TRANS_IMPL  = "0x265bf10fab9ddec0ee0a649c6b9db845f1b9a06b"  # beacon impl
OPENER      = "0x536add8f30f03b69f6fbf29d425a816a0dc50106"


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(RPC, data=body, headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)["result"]


SEL_RE = re.compile(r"63([0-9a-f]{8})14")


def sels(addr):
    return sorted({m.group(1) for m in SEL_RE.finditer(rpc("eth_getCode", [addr, "latest"]).lower())})


def resolve(s):
    if not s:
        return {}
    q = ",".join("0x" + x for x in s)
    with urllib.request.urlopen("https://api.openchain.xyz/signature-database/v1/lookup?filter=true&function=" + q, timeout=30) as r:
        return json.load(r).get("result", {}).get("function", {})


def dump(name, impl_for_code, call_at):
    s = sels(impl_for_code)
    names = resolve(s)
    print(f"\n=== {name}  (call at {call_at}) — {len(s)} selectors ===")
    for x in s:
        cand = names.get("0x" + x) or []
        print(f"  0x{x}  {' | '.join(c['name'] for c in cand) if cand else '(unknown)'}")


dump("transistors ERC-1155", TRANS_IMPL, TRANSISTORS)
dump("opener", OPENER, OPENER)

# Try to read a cost for minting N transistors, if such a view exists.
print("\n--- cost probes on transistors (arg = 1000 transistors) ---")
from itertools import product
# encode uint256(1000)
arg = (1000).to_bytes(32, "big").hex()
# candidate selectors computed from common signatures would need keccak; instead
# just report mintPrice/protocolFee raw and let arithmetic decide.
for sig_sel, label in [("c6ab67a3", "mintPrice()"), ("b0e21e8a", "protocolFee()")]:
    try:
        r = rpc("eth_call", [{"to": TRANSISTORS, "data": "0x" + sig_sel}, "latest"])
        print(f"  {label}: {int(r,16)/1e18:.8f} OKB (raw {int(r,16)})")
    except Exception as e:
        print(f"  {label}: {e}")

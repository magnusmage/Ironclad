#!/usr/bin/env python3
"""Resolve whether transistors.protocolFee is per-mint-CALL or per-TRANSISTOR,
by simulating mint(id, amount) with eth_call at different msg.value. Read-only:
eth_call never changes state and we never send a tx."""
import json, urllib.request

RPC = "https://rpc.xlayer.tech"
TRANSISTORS = "0x8e71fc45ff47e5a7ba1ad2960793ebadd2739d9e"
FROM = "0x1111111111111111111111111111111111111111"

SEL = {
    "mint": "1b2ef1ca",       # mint(uint256,uint256)
    "NAND": "3bcce6c9",
    "mintPrice": "6817c76c",
    "protocolFee": "b0e21e8a",
    "supplyCap": "8f770ad0",
    "minted": "4f02c420",
}


def call(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(RPC, data=body, headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def read_uint(sel):
    r = call("eth_call", [{"to": TRANSISTORS, "data": "0x" + sel}, "latest"])
    return int(r["result"], 16)


def enc(v):
    return format(v, "064x")


def openchain_err(selector):
    try:
        url = "https://api.openchain.xyz/signature-database/v1/lookup?filter=true&function=0x" + selector
        with urllib.request.urlopen(url, timeout=20) as r:
            d = json.load(r).get("result", {}).get("function", {})
        c = d.get("0x" + selector) or []
        return c[0]["name"] if c else "(unknown error)"
    except Exception:
        return "(lookup failed)"


def sim_mint(token_id, amount, value, use_override=True):
    data = "0x" + SEL["mint"] + enc(token_id) + enc(amount)
    tx = {"from": FROM, "to": TRANSISTORS, "data": data, "value": hex(value)}
    params = [tx, "latest"]
    if use_override:
        params.append({FROM: {"balance": hex(10**21)}})  # fund 1000 OKB for the sim
    res = call("eth_call", params)
    if "result" in res:
        return ("OK", res["result"])
    err = res.get("error", {})
    data_field = err.get("data")
    reason = ""
    if isinstance(data_field, str) and data_field.startswith("0x") and len(data_field) >= 10:
        reason = openchain_err(data_field[2:10])
        # try to decode a trailing uint (e.g. required amount)
        if len(data_field) >= 10 + 64:
            try:
                reason += f"  arg0={int(data_field[10:10+64],16)}"
            except Exception:
                pass
    return ("REVERT", f"{err.get('message','')} [{data_field}] {reason}".strip())


def main():
    nand = read_uint(SEL["NAND"])
    mp = read_uint(SEL["mintPrice"])
    pf = read_uint(SEL["protocolFee"])
    try:
        cap = read_uint(SEL["supplyCap"]); minted = read_uint(SEL["minted"])
    except Exception:
        cap = minted = None
    print(f"NAND id={nand}  mintPrice={mp} ({mp/1e18} OKB)  protocolFee={pf} ({pf/1e18} OKB)")
    if cap is not None:
        print(f"supplyCap={cap}  minted={minted}  headroom={cap-minted}")

    for n in (1, 100):
        per_call = mp * n + pf
        per_trans = (mp + pf) * n
        print(f"\n=== amount={n}  per-call needs {per_call} ({per_call/1e18} OKB) | "
              f"per-transistor needs {per_trans} ({per_trans/1e18} OKB) ===")
        tests = [
            ("value=0", 0),
            ("value=per_call-1", per_call - 1),
            ("value=per_call", per_call),
            ("value=per_transistor", per_trans),
        ]
        for label, v in tests:
            # first with state override; if node rejects override, retry without
            st, msg = sim_mint(nand, n, v, use_override=True)
            if st == "REVERT" and ("override" in msg.lower() or "not supported" in msg.lower() or "invalid" in msg.lower() and "params" in msg.lower()):
                st, msg = sim_mint(nand, n, v, use_override=False)
            print(f"  {label:22s} ({v}) -> {st}: {msg}")


if __name__ == "__main__":
    main()

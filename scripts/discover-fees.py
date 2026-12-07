#!/usr/bin/env python3
"""Keyless fee-getter discovery for TapeOut on X Layer.
Reads proxy impl addresses, extracts selectors from impl bytecode, resolves
names via openchain.xyz, then calls zero-arg fee-ish getters live.
All reads: eth_getStorageAt / eth_getCode / eth_call. Signs nothing.
"""
import json, re, urllib.request

RPC = "https://rpc.xlayer.tech"
IMPL_SLOT   = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc"  # eip1967 impl
BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50"  # eip1967 beacon

TARGETS = {
    "factory":   "0x1f09DAeFA827f02CBb40967cc91b259763760761",
    "processor": "0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355",
    "deweb":     "0xe61A9C7213a6Aa616C246a2B569e555B417b25ee",
}

FEE_WORDS = ("fee", "price", "cost", "open", "mint", "tape", "deploy",
             "create", "protocol", "container", "transistor")


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(RPC, data=body, headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        out = json.load(r)
    if "error" in out:
        raise RuntimeError(out["error"])
    return out["result"]


def addr_from_slot(a, slot):
    v = rpc("eth_getStorageAt", [a, slot, "latest"])
    return ("0x" + v[-40:]) if int(v, 16) != 0 else None


def impl_of(a):
    i = addr_from_slot(a, IMPL_SLOT)
    if i:
        return i, "erc1967-impl"
    b = addr_from_slot(a, BEACON_SLOT)
    if b:
        try:
            r = rpc("eth_call", [{"to": b, "data": "0x5c60da1b"}, "latest"])  # implementation()
            return "0x" + r[-40:], "beacon-impl"
        except Exception as e:
            return None, f"beacon@{b} (impl read failed: {e})"
    return a, "direct (no proxy)"


SEL_RE = re.compile(r"63([0-9a-f]{8})14")  # PUSH4 <selector> EQ  (solc dispatcher)


def selectors(code_hex):
    return sorted({m.group(1) for m in SEL_RE.finditer(code_hex.lower())})


def resolve(all_sels):
    if not all_sels:
        return {}
    q = ",".join("0x" + s for s in all_sels)
    url = "https://api.openchain.xyz/signature-database/v1/lookup?filter=true&function=" + q
    with urllib.request.urlopen(url, timeout=30) as r:
        data = json.load(r)
    return data.get("result", {}).get("function", {})


def main():
    print(f"\nblock {int(rpc('eth_blockNumber', []), 16)} on chain {int(rpc('eth_chainId', []), 16)}\n")

    discovered = {}   # target -> list of (selector, [names])
    all_sels = set()
    for name, addr in TARGETS.items():
        impl, src = impl_of(addr)
        code = rpc("eth_getCode", [impl, "latest"]) if impl else "0x"
        sels = selectors(code)
        all_sels.update(sels)
        discovered[name] = {"addr": addr, "impl": impl, "src": src, "sels": sels,
                            "codelen": (len(code) - 2) // 2}
        print(f"[{name}] proxy {addr}")
        print(f"    impl {impl}  ({src}, {discovered[name]['codelen']} code bytes, {len(sels)} selectors)")

    names = resolve(sorted(all_sels))
    print(f"\nresolved {sum(1 for s in all_sels if '0x'+s in names)} / {len(all_sels)} selectors via openchain\n")

    # Per target: list fee-ish, zero-arg getters and read them live.
    for tname, info in discovered.items():
        feeish = []
        for s in info["sels"]:
            cand = names.get("0x" + s) or []
            for c in cand:
                sig = c["name"]
                low = sig.lower()
                zero_arg = sig.endswith("()")
                if zero_arg and any(w in low for w in FEE_WORDS):
                    feeish.append((s, sig))
        if not feeish:
            continue
        print(f"=== {tname} ({info['addr']}) — fee-ish zero-arg getters ===")
        seen = set()
        for sel, sig in feeish:
            if sig in seen:
                continue
            seen.add(sig)
            try:
                raw = rpc("eth_call", [{"to": info["addr"], "data": "0x" + sel}, "latest"])
                val = int(raw, 16) if raw and raw != "0x" else None
                okb = (val / 1e18) if val is not None else None
                shown = f"{okb:.8f} OKB (raw {val})" if val is not None else f"(empty return: {raw})"
            except Exception as e:
                shown = f"(call failed: {e})"
            print(f"    0x{sel}  {sig:40s} -> {shown}")
        print()

    # Also dump ALL resolved names per target for manual scan.
    for tname, info in discovered.items():
        print(f"--- {tname}: all resolved function names ---")
        for s in info["sels"]:
            cand = names.get("0x" + s) or []
            label = " | ".join(c["name"] for c in cand) if cand else "(unknown)"
            print(f"    0x{s}  {label}")
        print()


if __name__ == "__main__":
    main()

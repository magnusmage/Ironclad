#!/usr/bin/env python3
"""Crawl TapeOut's contract graph on X Layer to find the DeWEB container
opener and its fee. BFS over address-returning getters, resolve each contract's
selectors via openchain, read every zero-arg getter live, flag plausible fees.
All reads only. Signs nothing."""
import json, re, urllib.request

RPC = "https://rpc.xlayer.tech"
IMPL_SLOT   = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc"
BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50"

SEEDS = {
    "factory":   "0x1f09DAeFA827f02CBb40967cc91b259763760761",
    "processor": "0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355",
    "deweb":     "0xe61A9C7213a6Aa616C246a2B569e555B417b25ee",
}
FEE_WORDS = ("fee", "price", "cost", "open", "container", "site", "page",
             "payload", "deploy", "tape", "mint", "pod", "register")


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(RPC, data=body, headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        out = json.load(r)
    if "error" in out:
        raise RuntimeError(out["error"])
    return out["result"]


def get_code(a):
    return rpc("eth_getCode", [a, "latest"])


def has_code(a):
    try:
        return len(get_code(a)) > 2
    except Exception:
        return False


def addr_from_slot(a, slot):
    v = rpc("eth_getStorageAt", [a, slot, "latest"])
    return ("0x" + v[-40:]) if int(v, 16) != 0 else None


def impl_of(a):
    i = addr_from_slot(a, IMPL_SLOT)
    if i:
        return i, "erc1967"
    b = addr_from_slot(a, BEACON_SLOT)
    if b:
        try:
            r = rpc("eth_call", [{"to": b, "data": "0x5c60da1b"}, "latest"])
            return "0x" + r[-40:], "beacon"
        except Exception:
            return a, "beacon?"
    return a, "direct"


SEL_RE = re.compile(r"63([0-9a-f]{8})14")


def selectors(code_hex):
    return sorted({m.group(1) for m in SEL_RE.finditer(code_hex.lower())})


def resolve(sels):
    if not sels:
        return {}
    q = ",".join("0x" + s for s in sels)
    url = "https://api.openchain.xyz/signature-database/v1/lookup?filter=true&function=" + q
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return json.load(r).get("result", {}).get("function", {})
    except Exception:
        return {}


def looks_addr(word_hex):
    # 32-byte word: top 12 bytes zero, low 20 nonzero
    if len(word_hex) != 64:
        return None
    if word_hex[:24] != "0" * 24:
        return None
    low = word_hex[24:]
    if int(low, 16) == 0:
        return None
    return "0x" + low


def main():
    print(f"\nblock {int(rpc('eth_blockNumber', []), 16)} chain {int(rpc('eth_chainId', []), 16)}\n")

    labels = dict(SEEDS)  # addr(lower) -> label, grows as we name children
    labels = {v.lower(): k for k, v in SEEDS.items()}
    visited = {}
    queue = [(a, 0) for a in SEEDS.values()]
    plausible = []  # (label, addr, sig, okb)

    while queue and len(visited) < 25:
        addr, depth = queue.pop(0)
        al = addr.lower()
        if al in visited:
            continue
        label = labels.get(al, "?")
        try:
            impl, src = impl_of(addr)
            code = get_code(impl)
        except Exception as e:
            visited[al] = True
            print(f"[{label}] {addr}  (read failed: {e})")
            continue
        sels = selectors(code)
        names = resolve(sels)
        visited[al] = True
        print(f"[{label}] {addr}  impl {impl} ({src}, {len(sels)} selectors)")

        for s in sels:
            cand = names.get("0x" + s) or []
            sig = cand[0]["name"] if cand else None
            if not sig or not sig.endswith("()"):
                continue  # only zero-arg getters
            try:
                raw = rpc("eth_call", [{"to": addr, "data": "0x" + s}, "latest"])
            except Exception:
                continue
            if not raw or raw == "0x":
                continue
            word = raw[2:66] if len(raw) >= 66 else None
            if word is None:
                continue
            child = looks_addr(word)
            if child and child != "0x" + "0" * 40 and has_code(child):
                cl = child.lower()
                nm = sig[:-2]  # getter name → child label
                labels.setdefault(cl, f"{label}.{nm}")
                if depth < 2 and cl not in visited:
                    queue.append((child, depth + 1))
                print(f"    {sig:34s} -> {child}  [follow]")
            else:
                val = int(word, 16)
                okb = val / 1e18
                flagged = any(w in sig.lower() for w in FEE_WORDS)
                # plausible fee band: 0.0005 .. 1 OKB, or explicitly fee-named
                if (5e14 <= val <= 1e18) or (flagged and 0 < val <= 1e18):
                    plausible.append((label, addr, sig, okb))
                    mark = " <== PLAUSIBLE FEE" if (5e14 <= val <= 1e18) else " (fee-named)"
                    print(f"    {sig:34s} -> {okb:.8f} OKB (raw {val}){mark}")
        print()

    print("=" * 70)
    print("PLAUSIBLE FEES (0.0005–1 OKB band), sorted by value:")
    for label, addr, sig, okb in sorted(plausible, key=lambda x: -x[3]):
        near = "  <<< ~0.08, the container-open candidate" if abs(okb - 0.08) < 0.02 else ""
        print(f"  {okb:.8f} OKB  {label:28s} {sig}{near}")
    print("=" * 70 + "\n")


if __name__ == "__main__":
    main()

# Ironclad — TapeOut / X Layer verified interface

**Version:** v0.5
**Date:** 2026-11-25
**Verified at:** X Layer mainnet, block **76,820,703**
**Authority:** subordinate to `xlta-build-workbook.md`. This file is the companion
to `docs/TAPEOUT_INTERFACE.md` named in `xlta-implementation.md` §7 — "what is
verified about TapeOut/X Layer and what is not."

> **How this was derived (no OKLink key needed).** Every address and selector
> below was read live from chain: proxy implementation addresses from the
> ERC-1967 storage slots, implementation bytecode via `eth_getCode`, function
> selectors parsed out of the dispatcher, and names resolved against the public
> openchain.xyz signature database. Every fee value was then read with
> `eth_call`. Reproduce with `scripts/find-opener.py` (see §6). Nothing here was
> signed or sent.
>
> **Confidence.** Addresses, selectors and ABI signatures are **VERIFIED (live)**.
> Fee *values* are live but the contracts are **upgradeable and self-described as
> test-phase**, so re-read them on deploy day (that is what `scripts/preflight-fees.ts`
> is for). One semantic is **UNVERIFIED** — see §5.

---

## 1. Chain

| | |
|---|---|
| Network | X Layer mainnet |
| chainId | **196** (`0xc4`) |
| Gas token | OKB (18 decimals) |
| Primary RPC | `https://rpc.xlayer.tech` |
| Gas price (observed) | **0.02 gwei** — gas is a rounding error here |
| Explorer | OKLink (X Layer) |

X Layer **testnet** (chainId 1952, `https://testrpc.xlayer.tech`) does **not**
have any of these contracts deployed — TapeOut is mainnet-only. See the cost
thread / workbook rationale for why the build targets mainnet (dev on a mainnet
fork, one small real deploy for submission).

---

## 2. Contract map

All are TapeOut **protocol** contracts (external — not Ironclad's own). Most are
proxies; the implementation is where the ABI lives, but you always *call* the
proxy address.

| Role | Call at (proxy) | Implementation | Proxy kind | How found |
|---|---|---|---|---|
| Processor **factory** | `0x1f09DAeFA827f02CBb40967cc91b259763760761` | `0x336e9f0f4c3fee7c8c803377e4dea00293f4ae2a` | ERC-1967 | seed |
| **Processor** (circuit host; example "OrderGuard") | `0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355` | `0x977f217887e085d298cb3819cdad5a0ee35f29b2` | Beacon | seed |
| **Transistors** ERC-1155 (for that processor) | `0x8e71fc45ff47e5a7ba1ad2960793ebadd2739d9e` | `0x265bf10fab9ddec0ee0a649c6b9db845f1b9a06b` | Beacon | processor.transistorsContract() |
| Circuit **beacon** | `0xf70d1ed4f62cf3780157b0b421b7e2f45bd0991c` | → `0x977f…29b2` | UpgradeableBeacon | factory.circuitBeacon() |
| Transistor **beacon** | `0x1059ad62cabb6a6925bb65aa617300556c60a51b` | → `0x265b…a06b` | UpgradeableBeacon | factory.transistorBeacon() |
| **DeWEB hub** | `0xe61A9C7213a6Aa616C246a2B569e555B417b25ee` | `0xf6b86f44bd039bacc8d3670971d556202d579261` | ERC-1967 | seed |
| DeWEB **payments** | `0x13b8afa4fd1b29b09d23a57a75ba8d3078d44858` | (direct) | — | deweb.payments() |
| DeWEB **container opener** | `0x536add8f30f03b69f6fbf29d425a816a0dc50106` | (direct) | — | payments.opener() |
| Account impl (ERC-6551 TBA) | `0xac4f791353ee9f06e2c50ae4c34680d28ea52a57` | (direct) | — | deweb.accountImplementation() |
| ERC-6551 registry (external standard) | `0x000000006551c19487814612e58fe06813775758` | (direct) | — | deweb.registry() |
| BEM (LayerZero OApp; OKB omnichain — tangential) | `0x60e62efa9405d6873c5deabd4e6cc91c25363952` | (direct) | — | factory.bem() |

Notes:
- The **processor and circuits share one implementation** (`0x977f…29b2`): a
  circuit and a processor are the same ERC-721-ish logic behind the circuit
  beacon. `deweb.circuitImplementation()` points at the same address.
- DeWEB sites are **ERC-6551 token-bound accounts** — the opener deploys an
  account per `(token, id)` via the canonical 6551 registry.

---

## 3. Fees (read live, block 76,820,703)

> **⚠ Two tokens — do not collapse them.** `createCPU`'s `deployFee` and the
> factory `protocolFee` are denominated in **BEM** (`0x60e6…3952`, an **8-decimal**
> protocol token), paid via ERC-20 approval, not native value. Everything else is
> native **OKB** (18 decimals). Dividing the BEM raw values by 1e18 (as if OKB) is
> the mistake that makes them look like ~0 — they are not.

| Fee | Contract | Getter | Selector | Raw | Amount | Notes |
|---|---|---|---|---|---|---|
| Processor create | factory | `deployFee()` | `0xeb2a5d2c` | 10,000,000 | **0.1 BEM** | 8-dec BEM, paid via approval; `createCPU(string,string,string,uint256,uint256)` is the write |
| Protocol fee (factory) | factory | `protocolFee()` | `0xb0e21e8a` | 1,000,000 | **0.01 BEM** | 8-dec BEM; factory-level, once per `createCPU` |
| **Tape out a circuit** | processor | `TAPEOUT_FEE()` | `0xadfb2b69` | 1,300,000,000,000,000 | **0.0013 OKB** | native value; constant on shared impl |
| Per-transistor mint price | transistors | `mintPrice()` | `0x6817c76c` | 100,000,000,000,000 | 0.0001 OKB | **creator-set → 0 on your own processor** |
| Protocol fee per mint | transistors | `protocolFee()` | `0xb0e21e8a` | 660,000,000,000,000 | **0.00066 OKB** | native value; flat per mint CALL (VERIFIED, §5) |
| **Open DeWEB container** | opener | `FEE()` | `0xc57981b5` | 80,000,000,000,000,000 | **0.08 OKB** | `open(address,uint256)` is the write |
| (caps) | factory | `MAX_DEPLOY_FEE` / `MAX_MINT_PRICE` / `MAX_PROTOCOL_FEE` | — | 1e10 / 1e12 / 1e9 | — | upper bounds the owner can set |

**Mint cost formula (VERIFIED by simulation, block ~76,820,xxx).** `mint(id, amount)`
requires `msg.value == mintPrice × amount + protocolFee`, exactly — boundary-tested
(`per_call − 1` reverts `"insufficient"`, `per_call` succeeds). So `protocolFee` is
**flat per call** and `mintPrice` is **per transistor** (0 on your own processor):
minting a whole circuit's gates in one call costs just 0.00066 OKB. Reproduce with
`scripts/mintfee.py`.

**Full-demo total** (3 programmes, **7 circuits**, own processor, 1 DeWEB container).
Two tokens:
- **BEM (one-time, at processor create):** 0.1 (deployFee) + 0.01 (factory protocolFee) = **~0.11 BEM**.
- **OKB (native):** 7 × (0.0013 tape-out + 0.00066 mint) + ~0.0003 gas ≈ **~0.014 OKB** on-chain, or **~0.094 OKB** with the DeWEB container (+0.08). At $100/OKB that OKB portion is ~$1.4 (~$9.4 with DeWEB); the BEM is a separate small balance.

Gas across all transactions is ~0.0003 OKB (0.02 gwei). Budget **~0.15 BEM + ~0.1 OKB** for headroom.

---

## 4. Confirmed ABI signatures Ironclad uses

```solidity
// Processor (0x57F3…, impl 0x977f…) — all VERIFIED live
function eval(uint256 circuitId, bytes input) view returns (bytes);        // 0x934d06ea
function step(uint256 circuitId, bytes input, bytes state) view returns (bytes); // 0xe8281a1a
function netlist(uint256 circuitId) view returns (bytes);                  // 0x3fc4be56
function circuitInfo(uint256 circuitId) view returns (/* tuple — confirm shape, §5 */); // 0x084d60f1
function tapeout(bytes netlist, uint32 nIn, uint32 nOut) returns (/* id */);// 0x7bd3ac1d
function TAPEOUT_FEE() view returns (uint256);                             // 0xadfb2b69
function transistorsContract() view returns (address);                     // 0x36e07b61

// Factory (0x1f09…, impl 0x336e…) — all VERIFIED live
function createCPU(string, string, string, uint256, uint256) returns (/* processor */); // 0x47f9b5fd
function isCPU(address) view returns (bool);                               // 0x5f5a364f  (matches impl §1)
function deployFee() view returns (uint256);                               // 0xeb2a5d2c
function circuitBeacon() view returns (address);                           // 0xddcb22fa
function transistorBeacon() view returns (address);                        // 0xb3746a25

// Transistors ERC-1155 (0x8e71…, impl 0x265b…) — all VERIFIED live
function mint(uint256 id, uint256 amount) payable;                         // 0x1b2ef1ca
function burnFrom(address, uint256 id, uint256 amount);                    // 0x124d91e5
function NAND() view returns (uint256);                                    // 0x3bcce6c9  (gate token id)
function LATCH() view returns (uint256);                                   // 0x15f47f4f  (gate token id)
function mintPrice() view returns (uint256);                               // 0x6817c76c
function protocolFee() view returns (uint256);                             // 0xb0e21e8a

// DeWEB container opener (0x536a…) — VERIFIED live
function FEE() view returns (uint256);                                     // 0xc57981b5
function open(address token, uint256 id) payable;                          // 0x0a0e5c9d
function isDeployed(address token, uint256 id) view returns (bool);        // 0xf13906b8
```

---

## 5. What is NOT verified

1. **REF record semantics** (cross-circuit composition) — not exercised; derive
   from a live circuit that uses it before relying on it.
2. **LATCH record layout** — inferred as 4 bytes from circuit 24 (16 NAND×7 +
   2 LATCH×4 = 120 bytes), not decoded. v1 is combinational, so this is moot
   until sequential rules are needed.
3. **Fee stability** — contracts are upgradeable and test-phase. The current
   `deployFee` (0.1 BEM) and all other fees can be raised (up to the caps). Re-run
   `scripts/preflight-fees.ts` on deploy day; keep both a little BEM and a little OKB.

**Resolved by this work:**
- **Netlist format + `circuitInfo` tuple VERIFIED.** NAND record = `0x00` + uint24-BE
  A + uint24-BE B (7 bytes); `circuitInfo(id)` = `(nIn, nOut, nLatch, nGates)`.
  The local evaluator (`src/tap02/`) agrees with on-chain `eval` **bit-for-bit over
  the full input space** of circuits 1/2/3/10 (up to 2⁸ inputs, 4 outputs, 92
  gates) — **workbook C-01 passes** (`scripts/crosscheck-c01.ts`). This retires the
  product's single make-or-break risk (workbook §14).
- **Transistors `protocolFee` is flat per mint call** (not per transistor) —
  verified by simulating `mint(id, amount)` (see §3 and `scripts/mintfee.py`).

---

## 6. How to reproduce

```bash
# full cost preflight (reads every fee live; signs nothing)
npx tsx scripts/preflight-fees.ts            # add OKB_USD=100 for a USD figure

# re-derive the whole contract map + fees from scratch
python3 -I scripts/find-opener.py            # BFS crawl + fee scan
python3 -I scripts/discover-fees.py          # per-contract ABI dump

# spot-check one value with cast
cast call 0x536add8f30f03b69f6fbf29d425a816a0dc50106 "FEE()(uint256)" --rpc-url https://rpc.xlayer.tech
```

---

## 7. Ironclad's own addresses (filled in during the build)

| Item | Address | Stage |
|---|---|---|
| Ironclad processor | *to be created* | build stage 2 (C-05) |
| `TermsRegistry` | *to be deployed* | build stage 3 |
| Terms circuits | *taped out* | build stage 2+ |

Record these in `deployments/xlayer.json` as they are created, with the block
number and the canonical choice noted (evm-primer §6).

<div align="center">

<img src="assets/ironclad-wordmark.svg" alt="Ironclad" width="440">

**Consumer promises published as immutable TapeOut circuits on X Layer.**

[Live app](https://your-user.github.io/ironclad/) ·
[Submission](SUBMISSION.md) ·
[Claims &amp; evidence](CLAIMS.md) ·
[Mainnet runbook](docs/RUNBOOK_MAINNET.md)

![X Layer mainnet — live](https://img.shields.io/badge/X_Layer-mainnet_live-1B2C49)
![chainId 196](https://img.shields.io/badge/chainId-196-C8912F)
![tests 45 passing](https://img.shields.io/badge/tests-45_passing-2C7A3F)
![no custody](https://img.shields.io/badge/custody-none-6B7890)
![license MIT](https://img.shields.io/badge/license-MIT-555)

</div>

---

A loyalty programme, a warranty, a returns policy, a fee schedule — each is a promise published by a strong party to a weak one, on a page the strong party controls and can edit at any time. Ironclad publishes the machine-readable rule of that promise as a **taped-out TapeOut circuit on X Layer**, dated and append-only. Two things follow, and they are the whole product:

1. **A member checks their own standing for free, with no wallet and no account, and their data never leaves the browser.** Ironclad reads the circuit's public netlist with a permissionless, zero-cost `eth_call` — that read carries none of the member's data — and evaluates it **locally in the browser**, so the member's points and dates are never sent anywhere. They get their tier, whether anything expired, and the clause that decided it. The local evaluator is proven bit-for-bit identical to the on-chain `eval` over every possible input, and a member can opt in to confirm their exact input against the chain.
2. **The operator cannot rewrite a promise it has already made.** Circuits are immutable. Changing the rules means taping out a *new* circuit and appending it to the programme's record; the previous circuit stays on chain, still callable, with its publication date. A change becomes a **dated, provable diff** instead of a silent page edit.

## Live on X Layer mainnet

| Contract | Address |
|---|---|
| **TermsRegistry** | [`0xF422c70d81014fdD627D73EBBdD010318B92A5B9`](https://www.oklink.com/x-layer/address/0xF422c70d81014fdD627D73EBBdD010318B92A5B9) |
| **Processor** (Ironclad Terms) | [`0x25A738fD83925b2EA0D0bE92E9275f6043293Acf`](https://www.oklink.com/x-layer/address/0x25A738fD83925b2EA0D0bE92E9275f6043293Acf) |

**3 programmes · 7 rule versions** (circuit ids 1–7). The circuits were taped out through the [TapeOut app](https://tapeout.net) (a fresh processor's Proof-of-Design transistors can't be minted from a plain wallet), which **re-synthesises** the logic — so each on-chain circuit is anchored to its rule **semantically**: proven to decide **all 65,536 inputs** exactly as the published terms, a stronger check than a byte hash. The same pipeline runs byte-identical on a free mainnet fork.

## The honest limitation (stated before a judge states it)

**Ironclad proves the rule. It does not prove the inputs.** The operator's own database still holds the member's point balance, so Ironclad makes the *terms* tamper-evident, not the *ledger*. Balance attestation by Merkle snapshot is **v2, labelled v2, and not claimed for v1** (see [docs/LIMITATIONS.md](docs/LIMITATIONS.md)).

## Verify it yourself, without trusting this app

Every result is reproducible from a raw `eth_call`. For any version shown in the app:

```bash
# read the circuit's on-chain netlist and hash it; it must equal the recorded hash
cast call <PROCESSOR> 'netlist(uint256)(bytes)' <CIRCUIT_ID> --rpc-url https://rpc.xlayer.tech | cast keccak
# evaluate it for yourself (free, no wallet)
cast call <PROCESSOR> 'eval(uint256,bytes)(bytes)' <CIRCUIT_ID> <PACKED_INPUT> --rpc-url https://rpc.xlayer.tech
```

Or prove a whole circuit implements its published rule over its **entire input space**:

```bash
npx tsx scripts/verify-taped.ts --id 1 --spec aurora-rewards/v1   # PASS — 65,536 inputs
```

The **Verify** screen gives the exact per-version commands; the **Archive** screen gives every version's circuit id and recorded hash.

## What's here

| Piece | Where | What it proves |
|---|---|---|
| TAP-02 evaluator | `src/tap02/` | local evaluation that agrees with on-chain `eval` bit-for-bit (C-01, FR-06) |
| Terms compiler | `src/terms/` | a declared spec → NAND netlist, proven against the spec over its full input space (C-04) |
| Semantic anchor | `src/integrity/semantic.ts` | a spec binds to an on-chain circuit only when it decides every input identically — tolerates the app's re-synthesis |
| BLIF export | `src/tap02/blif.ts`, `scripts/export-blif.ts` | hands each rule to the TapeOut app, logic proven identical over the full space (`tests/blif.spec.ts`) |
| `TermsRegistry.sol` | `contracts/src/` | append-only, publisher-gated, **no custody, no admin rewrite** (FR-07/13/18) |
| Static app | `src/` | six read-only member screens + an operator **Publish** screen; a pure function of a results-JSON view (design §6). The app holds no key. |
| Deploy orchestrator | `scripts/deploy.ts` | one command: verifies app-taped circuits semantically, deploys the registry, publishes every version, builds, cross-checks |

## Run it

The app is wired to **X Layer mainnet** in `src/app-config.json`, so it reads the live contracts — no fork, no keys needed:

```bash
npm install
npm run build        # ./dist — the static bundle that ships (relative paths, DeWEB-ready)
npm run preview      # view it at http://localhost:4173
```

> `npm run dev` points at a **local fork** (via `.env.development`); on a fresh machine use `build` + `preview`, or delete `.env.development` to run `dev` against mainnet.

Tests (no chain needed):

```bash
npm test                              # 45 TS tests: evaluator, fail-closed, cold start, semantic anchor, BLIF faithfulness
cd contracts && forge test            # 15 tests incl. T-06/07/13/18 and live fork reads
bash scripts/grep-nocustody.sh        # T-18 source grep
```

Reproduce the full on-chain state on a free mainnet fork (no real OKB), end to end:

```bash
./scripts/anvil-fork.sh               # forks X Layer at :8545, chainId 196
npm run deploy                        # processor + 7 circuits + registry + 3 programmes, verified + cross-checked
```

Deploying to **X Layer mainnet** (your wallet; ≈ 0.11 BEM one-time + ≈ 0.01 OKB) is one documented runbook — tape out in the [TapeOut app](https://tapeout.net), then `scripts/deploy.ts --network mainnet` verifies and publishes: [docs/RUNBOOK_MAINNET.md](docs/RUNBOOK_MAINNET.md).

## Documents

- [SUBMISSION.md](SUBMISSION.md) — judging-criteria mapping, live addresses, circuit ids
- [CLAIMS.md](CLAIMS.md) — every claim with its evidence, and what is **not** verified
- [docs/RUNBOOK_MAINNET.md](docs/RUNBOOK_MAINNET.md) — the one-command mainnet deploy
- [docs/DEPLOY.md](docs/DEPLOY.md) — ship `dist/` to GitHub Pages + DeWEB
- [docs/TAPEOUT_INTERFACE.md](docs/TAPEOUT_INTERFACE.md) — the verified TapeOut/X Layer interface
- [docs/LIMITATIONS.md](docs/LIMITATIONS.md) — the rule-not-the-inputs gap, in full

The real-brand example in the app is an **unaffiliated illustration**, labelled as such on every screen that shows it (FR-19). Ironclad is not a loyalty platform, issues no points, holds no balances, custodies nothing, and has no token.

Built by **Faizan** and **Omaid**. MIT licensed.

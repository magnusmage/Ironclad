# How to verify Ironclad yourself

This is a hands-on checklist. It walks the whole product end to end — **backend first** (the on-chain truth and the proofs), then **frontend** (what a member/operator actually touches) — and tells you, at each step, *what requirement it satisfies* and *what you should see*.

You do not need to trust this app. Every number the UI shows can be reproduced from a raw `eth_call`.

---

## The mental model (read this first)

Ironclad has exactly two moving parts:

1. **A rule, taped out as a circuit on X Layer.** A loyalty/warranty rule is compiled to a NAND netlist and published as an immutable TapeOut circuit. Anyone can evaluate it for free with `eth_call` — no wallet, no gas.
2. **A registry that lists which circuit is the current rule for a programme, append-only.** Changing a rule means *publishing a new circuit and appending it* — the old one stays on chain, callable, dated. An edit becomes a **dated diff**, never a silent overwrite.

So "verifying" means proving four things:

| # | Claim | How you prove it |
|---|---|---|
| A | The rule on chain **is** the rule we say it is | hash the on-chain netlist, compare to the recorded hash |
| B | The rule **computes correctly** | evaluate the circuit and the local spec on the same inputs — they must agree bit-for-bit |
| C | The operator **cannot rewrite** a published rule | read `TermsRegistry.sol` — append-only, no admin rewrite, no custody |
| D | The app **never fabricates** a standing | force a mismatch and watch it refuse to show a tier (fail-closed) |

The rest of this doc is just those four claims, with commands.

---

## 0. One-time setup

```bash
cd /home/mage/Downloads/ironclad
npm install
(cd contracts && forge --version)   # foundry; install from https://getfoundry.sh if missing
```

Everything below runs locally and for free. The only step that costs real money is the *mainnet* deploy, which is your runbook ([RUNBOOK_MAINNET.md](RUNBOOK_MAINNET.md)) — not needed to verify.

---

## PART 1 — BACKEND

### 1.1 Compiler is correct — the rule matches its spec (claim B, C-04)

The compiler turns a declared spec into a NAND netlist. This test checks the netlist against the spec **over the entire input space** (all 2¹⁶ = 65,536 input combinations, for all 7 circuits).

```bash
npm run compile-check
```

**Expect:** every programme/version prints `OK` with a gate count and a netlist hash, and no mismatch is reported. If a single input produced a different tier in the circuit than the spec says, this fails loudly. *(This is why aurora v1 uses expiry 30 months, not 36 — 36 didn't fit the 5-bit months field, and this check caught it.)*

### 1.2 The registry contract — append-only, no custody (claim C, T-06/07/13/18)

`contracts/src/TermsRegistry.sol` is the **only** product contract. These tests prove it is append-only and publisher-gated, and that it holds no money and has no admin backdoor.

```bash
cd contracts
forge test              # 15 tests, incl. live reads against the fork
bash ../scripts/grep-nocustody.sh   # source-level: no payable/transfer/selfdestruct/delegatecall
cd ..
```

**Expect:** all green. Read the contract yourself — it's short on purpose ([TermsRegistry.sol](../contracts/src/TermsRegistry.sol)): you can only `createProgramme`, `publishVersion` (append), and *read*. There is no `updateVersion`, no `owner`-can-rewrite, no `withdraw`. `publishedAt` comes from `block.timestamp`, so backdating is visible.

### 1.3 Stand up the whole chain state on a free mainnet fork

This reproduces the entire backend — the processor, 7 circuits, the registry, 3 programmes — against a **fork of real X Layer mainnet**, spending no real OKB.

```bash
./scripts/anvil-fork.sh        # terminal A: forks X Layer at 127.0.0.1:8545, chainId 196
```
Then in another terminal:
```bash
npm run fork:deploy            # creates the Ironclad processor + tapes out 7 circuits, verifies each
npm run fork:seed              # deploys TermsRegistry, publishes 3 programmes
npm run fork:snapshot          # exports the cold-start snapshot + app config
```

> The fork is **already running** in this session at `127.0.0.1:8545`, already deployed and seeded — so you can skip straight to the cross-check below. Re-run the three commands only if you restart the fork.

### 1.4 Local evaluator == on-chain `eval`, bit-for-bit (claim B, C-01/C-06)

This is the keystone backend proof: it runs *every* input combination through both the local TypeScript evaluator **and** the actual on-chain circuit via `eth_call`, and asserts they're identical.

```bash
npm run crosscheck
```

**Expect:** `C-01/C-06 … full input space … MATCH` with no divergence. This is what lets the UI compute a preview locally and still claim it equals what the chain would say.

### 1.5 Prove claim A by hand (no app involved)

Pick any circuit id and recorded hash from the **Archive** screen (or `deployments/xlayer.json`), then:

```bash
# A — the on-chain netlist hashes to the recorded hash
cast call <PROCESSOR> 'netlist(uint256)(bytes)' <CIRCUIT_ID> --rpc-url http://127.0.0.1:8545 | cast keccak

# B — evaluate it yourself, free, no wallet (the Verify screen gives you the exact <PACKED_INPUT>)
cast call <PROCESSOR> 'eval(uint256,bytes)(bytes)' <CIRCUIT_ID> <PACKED_INPUT> --rpc-url http://127.0.0.1:8545
```

**Expect:** the keccak output equals the hash the Archive screen shows for that version; the `eval` output decodes to the same tier the Check screen showed. On mainnet, swap in `--rpc-url https://rpc.xlayer.tech` and the same commands run verbatim.

### 1.6 The TypeScript test suite (fail-closed + cold start)

```bash
npm test     # 20 tests
```

Covers: evaluator agreement (T-05), **fail-closed** behaviour (T-09/10/11), and **cold start** / snapshot rendering (T-15/16). All green.

---

## PART 2 — FRONTEND

The UI is a **pure function of a results-JSON view** (design §6): the exact same rendering path draws the live chain data and the committed snapshot. There is one code path, so what you test is what a judge sees.

### 2.1 Run the app against the live fork

```bash
npm run dev      # http://localhost:5173
```
> Already running in this session at **http://localhost:5173**.

`npm run dev` reads the fork via `.env.development`. So the app is showing **real circuits you deployed in Part 1**, not a mock.

Walk these screens:

| Screen | Route | What to confirm | Requirement |
|---|---|---|---|
| **Home** | `#/` | Lists the 3 programmes, each with its current version + publish date | FR-01 |
| **Check** | `#/check` | Enter points/months/purchase → get tier, expired flag, and **the clause that decided it**. No wallet prompt, nothing leaves the browser. | FR-02/06 |
| **Archive** | `#/archive` | Every version of a programme, each with its **circuit id + recorded hash** | FR-08 |
| **Timeline** | `#/timeline` | The dated **diff** between versions (e.g. Aurora expiry 24 → 6 months) | FR-09 |
| **Verify** | `#/verify` | Copy-paste `cast`/`curl` commands, per version, to reproduce any result without this app | FR-14 |
| **Publish** | `#/publish` | The operator flow: compile a spec → exhaustive check → **tape out + append a new version live** (see §2.4) | FR-17 |

**The key member test (FR-02/06):** on **Check**, enter `points 4200, months 7, purchase yes` against Aurora v3 → you should get **Gold, not expired, decided by C1**. Change months to `28` with purchase `no` → the standing changes and the *clause code* changes to the expiry clause. Nothing asks for a wallet; open devtools Network and confirm the only calls are read-only `eth_call`s.

### 2.2 Fail-closed — the most important FE behaviour (claim D, FR-11)

The app must **never invent a tier**. If the chain disagrees with the local computation, or a hash doesn't match, it withholds the result and says why.

- Easiest way to see it: stop the fork (Ctrl-C in terminal A) and reload `#/check`. The app flips to the **`◆ OFFLINE SNAPSHOT`** banner and renders recorded data only — it does *not* fabricate a live standing.
- The engineered mismatch cases (hash mismatch, local≠chain) are covered by `npm test` (T-09/10/11); the UI path they drive renders a "withheld — reason" state instead of a tier.

### 2.4 Publish a new rule from the FE (operator write path, FR-17)

The member screens are read-only. The **Publish** screen is the one place that signs transactions, and the app still **holds no key** — signing is either the operator's own injected wallet (OKX Wallet / MetaMask, the real mainnet path) or, on a local fork, a clearly-labelled dev-sign. Publishing is append-only: a new version, never an edit.

On the running fork (`npm run dev`, http://localhost:5173/#/publish):

1. Pick a programme (e.g. **Aurora Rewards**), edit a threshold (e.g. Gold `2500 → 2000`, Expiry `6 → 12`), set an **Effective from** date, click **Compile & check**. The report must show **PASS — 65,536 cases** before publishing is allowed.
2. In **Append to the registry**, click **⚠ LOCAL FORK ONLY: dev-sign** (uses the public anvil account #0 — the seeded publisher, which already holds NAND transistors + approval). On mainnet you'd click **Connect wallet** instead.
3. Click **Tape out & publish**. Watch the log run the three phases: *tape out → verify on chain → publishVersion*. It prints the new **circuitId** and tx hashes, then refreshes the view.
4. Confirm the result:
   - **Timeline** → the new **v4** appears as **CURRENT · ✓ UNCHANGED**, with the diff, and the old version flips to **SUPERSEDED** — the previous circuit is still on chain.
   - **Check** → select **v4** and enter `2200 points` → you get **Gold** (v4's lower threshold), and **"Local TAP-02 evaluator agrees with the chain"** — proving the new on-chain circuit evaluates exactly as its spec.

How it stays honest: the spec you authored in the browser is stored client-side, but the view **only uses it when `compile(spec)` reproduces the netlist hash recorded on chain** (same anchor as the integrity check). The FE can make a *matching* spec renderable; it cannot forge one. The dev-sign path is compiled only into `vite dev` builds and is **dead-code-eliminated from `dist/`** (grep the bundle for the anvil key — it's absent).

The exact same three calls run on mainnet with your wallet; see [RUNBOOK_MAINNET.md](RUNBOOK_MAINNET.md). On mainnet you must first mint NAND transistors via TapeKit (the fork grants them); the screen tells you if the signer is short.

**Where an FE-published rule renders — everywhere.** When you publish from the browser, the rule's full spec (bit layout, tiers, expiry, clause text) is carried **inline in the on-chain `metadataURI`**, content-addressed: `ironclad+meta://<keccak(spec)>?spec=<hex(spec)>` (see `src/terms/metaspec.ts`). Any client — another browser, the deployed GitHub Pages site — reads that URI, decodes the spec, and **still anchors it against the on-chain netlist hash** (`keccak256(compile(spec).netlist) === recordedHash`, the same check used for bundled and locally-authored specs, in `src/view/build.ts`). Only a spec that reproduces the on-chain circuit's hash is shown; a forged or mismatched one is rejected and the version renders `? UNVERIFIABLE`. So a rule published on one machine renders **and evaluates** on every other, with no server and no trust — the clause text travels on chain, the hash keeps it honest. `localStorage` is now only a local cache, not a requirement.

> **Legacy versions.** A version published *before* this feature (its `metadataURI` carries no inline `?spec=`) has no spec to resolve on a client that didn't author it, so it still shows `? UNVERIFIABLE` — its circuit id and recorded hash remain reproducible on **Verify**. It is never dropped and never faked. Re-publishing the same rule mints a fresh version that carries the inline spec.

**Prove the cross-client path yourself.** Publish a version from the Publish screen (fork dev-sign is fine), then in the browser console run `localStorage.removeItem('ironclad-local-specs')` and reload. The version still renders as `UNCHANGED` and still evaluates on **Check** with "Local TAP-02 evaluator agrees with the chain" — resolved entirely from the on-chain inline spec, not from anything in this browser.

### 2.3 The production bundle (what actually ships)

```bash
npm run build     # -> dist/  (relative paths, hash routing, DeWEB-ready)
npm run preview   # http://localhost:4173
```
> Already running at **http://localhost:4173**.

The production build points at **X Layer mainnet**. Since the registry isn't on mainnet yet, it correctly falls back to the committed snapshot and shows the **`◆ OFFLINE SNAPSHOT`** banner — a complete, working product a judge can open today, with no fabricated standing. After you run the mainnet runbook, it goes live with no code change (see [DEPLOY.md](DEPLOY.md)).

---

## One-shot: run every automated check

```bash
npm run compile-check          # C-04  (spec <-> netlist, full input space)
npm test                       # T-05/09/10/11/15/16  (evaluator, fail-closed, cold start)
(cd contracts && forge test)   # T-06/07/13/18  (registry append-only, no custody)
bash scripts/grep-nocustody.sh # T-18  (source grep)
npm run crosscheck             # C-01/C-06  (local evaluator == on-chain eval, full input space)
```

If all five are green, claims A–D hold. The frontend (Part 2) is then just a faithful window onto that verified state.

---

## What is NOT claimed (be honest before a judge is)

Ironclad proves **the rule**, not **the inputs**. The operator's own database still holds the member's point balance, so the *terms* are tamper-evident, not the *ledger*. Balance attestation by Merkle snapshot is **v2**, labelled v2, not claimed for v1. The real-brand example in the app is an **unaffiliated illustration**, labelled on every screen. Full detail: [LIMITATIONS.md](LIMITATIONS.md) and [CLAIMS.md](../CLAIMS.md).

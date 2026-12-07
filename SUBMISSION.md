# Ironclad — submission

**Hackathon:** X Layer TapeOut Accelerate (OKX Build X Series).
**One line:** consumer promises published as immutable TapeOut circuits on X Layer, so an operator can change the rules going forward but cannot rewrite what they already promised, and any member can check their standing for free with no wallet.

## Access

- **App:** `npm install && npm run dev` → http://localhost:5173 (static bundle; reads X Layer live, falls back to a committed snapshot). Build with `npm run build`; deploy `dist/` to GitHub Pages (canonical) + DeWEB (mirror).
- **Repo:** this directory. Everything is reproducible; see README.

## Addresses and circuit ids

Ironclad is **live on X Layer mainnet** (addresses below), and the whole pipeline is also reproducible on a free **mainnet fork** (`npm run fork:deploy && npm run fork:seed`). The mainnet circuits were taped out through the **TapeOut app** (tapeout.net) — a fresh processor's Proof-of-Design transistors can't be minted from a plain wallet — so the app **re-synthesised** each netlist (its on-chain gate counts differ from our compiler's). Each is anchored **semantically**: it decides all 65,536 inputs exactly as its published spec (`npx tsx scripts/verify-taped.ts`, and again at publish time). On the fork the same circuits are byte-identical to our compiler. The deploy orchestrator is [docs/RUNBOOK_MAINNET.md](docs/RUNBOOK_MAINNET.md).

| Item | Mainnet (live) | Fork (current, regenerated each deploy) |
|---|---|---|
| Chain | X Layer, chainId 196 | same |
| Processor factory (external) | `0x1f09DAeFA827f02CBb40967cc91b259763760761` | same |
| **Ironclad processor** | `0x25A738fD83925b2EA0D0bE92E9275f6043293Acf` | `0x3a49e01c0080ff9f99b5df164e7ac27941836603` |
| Ironclad transistors (ERC-1155) | `0x1D8C8b4CBF183F5100641E18005433a956daD521` | `0x174D6c9fB60ED837Ff0666582f9036F6a1Af17eD` |
| **TermsRegistry** | `0xF422c70d81014fdD627D73EBBdD010318B92A5B9` | `0x0e801d84fa97b50751dbf25036d067dcf18858bf` |

| Programme | Versions → circuit ids (mainnet) |
|---|---|
| Aurora Rewards | v1 #1, v2 #2, **v3 #3** (current; expiry 6 months) |
| Harbor Points | v1 #4, v2 #5 |
| Starbucks Rewards *(unaffiliated illustration)* | v1 #6, v2 #7 |

Programmes are **append-only**: publishing a new rule from the operator **Publish** screen adds a dated version live. Every version carries its spec inline in the on-chain `metadataURI`, so it renders and evaluates on any client — not just the browser that authored it.

## Judging-criteria mapping

| Criterion | Where it's served |
|---|---|
| **User value** | The member check (Home + Check): a tier **and the clause that decided it**, free, no wallet. The archive is the "prior reward chart" consumer-law guidance says to keep — by construction, for every member. |
| **Product readiness / UX** | Six member screens + one operator screen, a deliberate ledger/seal design system, fail-closed refusals, a cold-start snapshot so nothing renders empty, full keyboard/contrast a11y. |
| **Innovation** | The inversion: the *member* runs the rule on the *operator*. A rule change is a dated, provable diff with the old circuit still callable (Timeline). The product **withholds** an answer it cannot justify (Verify / CHANGED). |
| **Ecosystem integration (TapeOut)** | Own processor created via the factory; rules compiled to NAND netlists, exported as BLIF, and taped out through the live TapeOut app on X Layer (which re-synthesises them); free permissionless `eval`; netlists are readable on-chain wiring; DeWEB mirror. Each on-chain circuit is anchored to its rule **semantically** (identical over all 65,536 inputs), which tolerates the app's re-synthesis. Compiler credits TapeSynth as the ecosystem alternative. |
| **Commercial potential** | Crypto points + fee-tier programmes first, then challenger brands advertising terms that cannot move; per-programme publish fee + archive/API tier. Regulatory tailwind (CFPB). |

## Test evidence (run these)

| Gate | Command | Result |
|---|---|---|
| C-04 compiler ↔ spec, full input space | `npm run compile-check` | PASS — 7 rules × 65,536 cases |
| C-01 local evaluator ↔ on-chain `eval`, full space (fork) | `npm run crosscheck` (fork) | PASS — circuit #3, 65,536 inputs, bit-for-bit |
| Semantic anchor — mainnet circuits ↔ spec, full input space | `npx tsx scripts/verify-taped.ts --id <n> --spec <pid/label>` | PASS — all 7 app-taped circuits, 65,536 inputs each |
| Exported BLIF ↔ spec, full input space (what the app imports) | `npm test` (tests/blif.spec.ts) | PASS — 7 circuits × 65,536 cases |
| T-05/09/10/10b/11/15/16 + inline-spec codec + parser bounds + offline basis + semantic anchor | `npm test` | 45 pass |
| T-06/07/13/18 + fork reads | `cd contracts && forge test` | 15 pass |
| T-18 source grep | `bash scripts/grep-nocustody.sh` | PASS |

## Honest limitation

Ironclad proves the **rule**, not the operator's **balance data**. Balance attestation by Merkle snapshot is v2, labelled v2. Stated in the README, the UI footer, and [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

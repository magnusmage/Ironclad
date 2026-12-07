# Ironclad — stage-1 build harness

**What this is.** The development environment for workbook §14 **stage 1** ("Gates"):
read the live TapeOut protocol and get the local TAP-02 evaluator agreeing with
the chain (C-01), all before any UI. It has two halves:

1. **A viem read harness** (`scripts/read-live.ts`) — runs *now*, no install, no
   wallet. Reads a real circuit's netlist + hash from X Layer. This is C-02.
2. **A Foundry mainnet-fork** (`contracts/`, `scripts/anvil-fork.sh`) — a local
   chain carrying the *real* TapeOut contracts and circuits with free OKB, so you
   can rehearse writes (mint / tapeout / deploy) at zero cost. Needs Foundry.

Reads are identical on mainnet and a fork, so both halves exercise the same code
path; the fork only matters once you start writing.

---

## 1. Run the read harness now (no install)

```bash
npm install                      # viem + tsx (already pinned)
npx tsx scripts/read-live.ts     # reads circuit #1 on OrderGuard, live
```

Expected: `isCPU = true`, a circuit count, a netlist byte length and its
`keccak256` (the integrity anchor Ironclad records). No wallet is ever touched.

Point it at your fork later with `FORK_RPC=http://127.0.0.1:8545`.

Also available now: `npx tsx scripts/preflight-fees.ts` (live fee budget).

---

## 2. Install Foundry (one command — you run this)

The automated install was intentionally blocked (piping a remote script to a
shell). Run it yourself:

```bash
curl -L https://foundry.paradigm.xyz | bash
foundryup
```

This installs `forge`, `anvil`, and `cast` to `~/.foundry/bin` (add it to PATH if
the installer tells you to). Verify:

```bash
forge --version && anvil --version
```

---

## 3. Start the mainnet fork

```bash
./scripts/anvil-fork.sh           # forks https://rpc.xlayer.tech on :8545, chainId 196
```

Leave it running. In another shell, the read harness against the fork:

```bash
FORK_RPC=http://127.0.0.1:8545 npx tsx scripts/read-live.ts
```

The fork gives every account free OKB, so this is also where you will later
`mint`, `tapeout`, and deploy `TermsRegistry` for free (stages 2–3).

---

## 4. Fork test (reads real circuits in Solidity)

```bash
cd contracts
forge install foundry-rs/forge-std      # first time only
XLAYER_RPC_URL=https://rpc.xlayer.tech forge test --match-contract ForkTapeout -vvv
```

`test/ForkTapeout.t.sol` asserts the processor is a registered CPU, has circuits,
and that circuit #1's netlist is readable and deterministic — i.e. the live
protocol matches Ironclad's assumptions. These are the stage-1 facts the whole
design rests on.

---

## 5. What's verified vs still to do

- **Verified (this harness):** wallet-free reads work (C-02); real circuits are
  readable; netlist hashing works; the fee model (see `docs/TAPEOUT_INTERFACE.md`).
- **Stage-1 gate C-01: PASSING.** The local TAP-02 evaluator (`src/tap02/`) agrees
  with on-chain `eval` bit-for-bit over the full input space of circuits 1/2/3/10 —
  run `npx tsx scripts/crosscheck-c01.ts`. The netlist format is verified (NAND =
  `0x00` + uint24×2; `circuitInfo` = nIn,nOut,nLatch,nGates). This was the
  make-or-break gate (workbook §14); the product is buildable.
- **Never** put a private key in a file; deploy with `--interactive` (evm-primer §6).

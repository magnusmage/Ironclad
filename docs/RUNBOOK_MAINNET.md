# Mainnet deploy runbook (operator)

The whole product is built and verified on an X Layer **mainnet fork** (free). Going to real mainnet is **one vendor step + one command**: you tape out the circuits in the **TapeOut app** (tapeout.net, network = X Layer), then `scripts/deploy.ts --network mainnet` **verifies each taped circuit semantically** and publishes everything. It never holds a key.

> **Why the tape-out is in the app.** TapeOut moved its transistors to a **Proof-of-Design mining** implementation: `mint()` is `onlyProcessor`, so a plain wallet can't mint the NAND a tape-out burns (confirmed on mainnet — `createCPU` succeeds, then the mint simulation reverts). The app handles create + mint + tape-out. The app **re-synthesises** the logic, so each on-chain netlist differs byte-for-byte from our compiler — Ironclad therefore anchors **semantically**: a published version is trusted when the on-chain circuit decides **every one of its inputs** exactly as the spec says (a stronger check than a byte hash, and what makes the private member check valid).

## 1. Fund a wallet (X Layer)

Live-read, tiny ([docs/TAPEOUT_INTERFACE.md](TAPEOUT_INTERFACE.md) §3). All at your operator address **on X Layer**:
- **BEM** (8-decimal protocol token) — one-time **~0.11 BEM** at processor create. BEM is a LayerZero OFT; bridge it from BNB Chain via tapeout.net's cross-chain page.
- **OKB** (native gas) — tape-out `TAPEOUT_FEE` 0.0013 × 7 + mint fee (≈0, `mintPrice` 0 on your own processor) + registry/publish gas ≈ **~0.01 OKB**.

**Budget ~0.15 BEM + ~0.05 OKB.** Check live fees + balances first:

```bash
OPERATOR=0xYourAddress XLAYER_RPC_URL=https://rpc.xlayer.tech npx tsx scripts/preflight-fees.ts
```

## 2. Rehearse free on the fork (recommended)

```bash
npx tsx scripts/deploy.ts          # full pipeline against a local anvil fork (byte-exact)
```

## 3. Tape out your circuits in the TapeOut app

Export the circuits as BLIF (also written automatically on the first mainnet run):

```bash
npx tsx scripts/export-blif.ts     # writes deployments/blif/<pid>__<label>.blif
```

Then at **[tapeout.net](https://tapeout.net)** with the network switched to **X Layer**:

1. **Create** (or select) your processor — `createCPU`, `mintPrice` 0, the one-time ~0.11 BEM fee.
2. Open the **Canvas**, use **"Import BLIF netlist"** to load `deployments/blif/<pid>__<label>.blif`, and **tape out to your processor**. Repeat for all 7 circuits.
3. Record your processor address + each returned circuit id in `deployments/ironclad-mainnet.json`:

```json
{ "processor": "0x…",
  "circuits": { "aurora-rewards/v1": "<id>", "aurora-rewards/v2": "<id>", "aurora-rewards/v3": "<id>",
                "harbor-points/v1": "<id>", "harbor-points/v2": "<id>",
                "illustration-stars/v1": "<id>", "illustration-stars/v2": "<id>" } }
```

> The app re-synthesises the BLIF, so the on-chain gate count/bytes will differ from our compiler — that's expected. The exported BLIF is proven logically identical to each spec over the full input space (`tests/blif.spec.ts`), and step 4 re-checks the **on-chain** circuit the same way before publishing.

## 4. Run the command to verify + publish

```bash
echo 0xYOUR_PRIVATE_KEY > deployments/.operator-key   # gitignored, read once, never logged
npx tsx scripts/deploy.ts --network mainnet
```

It:

1. **verifies every taped circuit SEMANTICALLY** — reads the on-chain netlist and confirms it decides all 65,536 inputs exactly as the spec (refuses to publish any circuit that doesn't, with a counterexample);
2. deploys `TermsRegistry`, then `createProgramme` + `publishVersion` for every version, anchored to the **actual on-chain netlist hash**, spec inline in the metadataURI;
3. writes `src/app-config.json`, builds `dist/`, and cross-checks the current circuit.

It reads your key from `deployments/.operator-key` (or `OPERATOR_PK`) and never logs it; refuses the public anvil key on a non-local RPC; **simulates every write before sending**; and is **resumable** (progress in `deployments/ironclad-mainnet.json` — the registry and each published version are skipped on re-run). Flags: `--full-verify`, `--skip-build`, `--skip-verify`.

If you run it **before** recording the circuit ids, it just (re)writes `deployments/blif/*.blif` + `deployments/tapeout-manifest.json` and stops — that's your cue to do step 3. When it finishes it prints your registry + processor + circuit ids and reminds you to **`rm deployments/.operator-key`**.

## 5. Ship the site

`src/app-config.json` is already pointed at your mainnet addresses and `dist/` is built:

- **GitHub Pages (canonical):** push to your repo; `.github/workflows/pages.yml` builds + publishes on every push (Settings → Pages → Source = GitHub Actions). See [DEPLOY.md](DEPLOY.md).
- **DeWEB (optional mirror):** open a container (~0.08 OKB) and upload `dist/` via TapeKit; dropped if it doesn't resolve (C-07/AD-07).

Finally, fill the mainnet column in [SUBMISSION.md](../SUBMISSION.md) and `deployments/xlayer.json`.

---

## Manual fallback (hardware signer)

Every call the script makes maps 1:1 to a raw call. The tape-out itself (if you do it by hand or in the vendor flow) is `tapeout(bytes,uint32,uint32)` on your processor, paying `TAPEOUT_FEE()` in native OKB:

```bash
cast send <PROCESSOR> 'tapeout(bytes,uint32,uint32)' <NETLIST_HEX> <nIn> <nOut> \
  --value $(cast call <PROCESSOR> 'TAPEOUT_FEE()(uint256)' --rpc-url https://rpc.xlayer.tech) \
  --rpc-url https://rpc.xlayer.tech --interactive   # returns the circuitId
```

The post-tape-out steps:

```bash
cd contracts && forge script script/Deploy.s.sol --rpc-url https://rpc.xlayer.tech --interactive --broadcast   # registry
cast send <REGISTRY> 'createProgramme(string,address)' "Aurora Rewards" <PROCESSOR> --rpc-url https://rpc.xlayer.tech --interactive
cast send <REGISTRY> 'publishVersion(uint256,uint256,bytes32,uint64,string)' \
  <PROGRAMME_ID> <CIRCUIT_ID> <NETLIST_HASH> <EFFECTIVE_FROM> "<METADATA_URI>" --rpc-url https://rpc.xlayer.tech --interactive
```

Get each `<NETLIST_HASH>` from `keccak256(compile(spec).netlist)` and the inline `<METADATA_URI>` from `encodeSpecURI(spec)` (`src/terms/metaspec.ts`) — `ironclad+meta://<keccak(spec)>?spec=<hex(spec)>`. Then build with your mainnet addresses:

```bash
VITE_RPC_URL=https://rpc.xlayer.tech VITE_REGISTRY=<REGISTRY> VITE_PROCESSOR=<PROCESSOR> npm run build
```

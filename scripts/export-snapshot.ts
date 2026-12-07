#!/usr/bin/env -S npx tsx
/**
 * Export the cold-start snapshot (FR-15) + finalize app-config.json.
 *
 * Builds the IroncladView from the live fork via the SAME builder the app uses,
 * records real on-chain `eval` runs for the demo scenarios, and writes the
 * addresses the app reads. The committed snapshot makes the demo deterministic
 * and immune to an RPC outage during judging (workbook §7).
 *
 *   FORK_RPC=http://127.0.0.1:8545 npx tsx scripts/export-snapshot.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { makeClient, hashOf } from '../src/chain/client';
import { buildViewFromChain } from '../src/view/build';
import { CATALOG } from '../src/terms/reference';
import { packInputs, decodeStanding } from '../src/terms/spec';
import type { AppConfig } from '../src/config';
import type { MemberInputs } from '../src/terms/spec';

const RPC = process.env.FORK_RPC ?? 'http://127.0.0.1:8545';
const FACTORY = '0x1f09DAeFA827f02CBb40967cc91b259763760761';

const SCENARIOS: { label: string; m: MemberInputs }[] = [
  { label: 'Gold, active', m: { points: 4200, monthsSinceActivity: 7, qualifyingPurchase: true } },
  { label: 'Silver, active', m: { points: 1500, monthsSinceActivity: 3, qualifyingPurchase: true } },
  { label: 'Bronze', m: { points: 300, monthsSinceActivity: 1, qualifyingPurchase: false } },
  { label: 'Inactive, no purchase', m: { points: 4200, monthsSinceActivity: 28, qualifyingPurchase: false } },
  { label: 'Inactive, retained by purchase', m: { points: 4200, monthsSinceActivity: 28, qualifyingPurchase: true } },
  { label: 'High balance, lapsed window', m: { points: 9000, monthsSinceActivity: 12, qualifyingPurchase: false } },
];

async function main() {
  const base = new URL('..', import.meta.url).pathname;
  const reg = JSON.parse(readFileSync(base + 'fixtures/registry-state.json', 'utf8'));
  const taped = JSON.parse(readFileSync(base + 'fixtures/taped-circuits.json', 'utf8'));
  const registry = reg.registry as `0x${string}`;
  const processor = taped.processor as `0x${string}`;

  const client = makeClient([RPC], registry);
  const config: AppConfig = {
    chainId: 196, rpcUrls: [RPC, 'https://rpc.xlayer.tech'], factory: FACTORY,
    registry, processor, processorImplBaseline: null, tapeNameArea: 2, label: 'fork',
  };

  // processor implementation baseline (FR-20)
  const impl = await client.readProcessorImpl(processor);
  config.processorImplBaseline = impl.ok ? impl.value : null;

  const view = await buildViewFromChain(client, config);
  view.meta.source = 'snapshot';
  // Public recipes/addresses reference mainnet; the recorded data is from a
  // mainnet fork, so once the same circuits are deployed to mainnet (runbook) the
  // cast/curl recipes on the Verify screen run verbatim.
  view.meta.rpc = 'https://rpc.xlayer.tech';
  view.meta.note = 'Recorded from X Layer (anvil mainnet fork) by scripts/export-snapshot.ts. Marked OFFLINE SNAPSHOT in the UI until the registry is live on mainnet.';

  // recorded eval runs for every version × scenario (real eth_call on the fork)
  const runs: any[] = [];
  for (const prog of view.programmes) {
    const cat = CATALOG.find((c) => c.id === prog.id)!;
    for (const ver of prog.versions) {
      const spec = cat.versions[ver.index].spec;
      for (const sc of SCENARIOS) {
        const packed = packInputs(spec, sc.m);
        if (!packed.ok) continue;
        const r = await client.evalCircuit(processor, BigInt(ver.circuitId), packed.hex);
        if (!r.ok) continue;
        const nl = await client.readNetlist(processor, BigInt(ver.circuitId));
        const st = decodeStanding(spec, r.value);
        runs.push({
          programmeId: prog.id, versionIndex: ver.index, circuitId: ver.circuitId,
          scenario: sc.label, inputs: sc.m, inputHex: packed.hex, outputHex: r.value,
          blockNumber: r.blockNumber.toString(), timestamp: new Date().toISOString(),
          netlistHash: nl.ok ? hashOf(nl.value) : ver.netlistHash, processor,
          standing: { tier: st.tierName, expired: st.expired, clauseCode: st.clauseCode },
        });
      }
    }
  }

  writeFileSync(base + 'fixtures/seed-programmes.json', JSON.stringify(view, null, 2));
  writeFileSync(base + 'fixtures/recorded-runs.json', JSON.stringify(runs, null, 2));
  // Production config: mainnet RPCs (no localhost), so the deployed bundle reads
  // X Layer mainnet and falls back to the snapshot until the registry is live.
  // Local dev points at the fork via .env.development (VITE_RPC_URL/REGISTRY/PROCESSOR).
  writeFileSync(base + 'src/app-config.json', JSON.stringify({
    chainId: 196,
    rpcUrls: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'],
    factory: FACTORY, registry, processor,
    processorImplBaseline: config.processorImplBaseline, tapeNameArea: 2,
    label: 'X Layer mainnet (addresses recorded from a mainnet fork; replace registry/processor after the mainnet deploy — docs/RUNBOOK_MAINNET.md)',
  }, null, 2));

  console.log(`snapshot: ${view.programmes.length} programmes, ${runs.length} recorded runs, block ${view.meta.blockNumber}`);
  console.log('wrote fixtures/seed-programmes.json, fixtures/recorded-runs.json, src/app-config.json');
}

main().catch((e) => { console.error(e); process.exit(1); });

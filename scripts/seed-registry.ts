#!/usr/bin/env -S npx tsx
/**
 * Stage 3 — deploy TermsRegistry on the fork and publish the catalogue
 * programmes + versions against the circuits taped out by fork-deploy.ts.
 *
 * Each version's metadataURI carries the spec INLINE and content-addressed
 * (ironclad+meta://<keccak(spec)>?spec=<hex(spec)>), so any client can resolve
 * and hash-anchor the rule — clause text cannot be swapped under a frozen rule,
 * and no external host is needed (impl §5; src/terms/metaspec.ts). A readable
 * metadata JSON is also written under fixtures/metadata/ for reference.
 *
 *   FORK_RPC=http://127.0.0.1:8545 npx tsx scripts/seed-registry.ts
 */
import {
  createPublicClient, createWalletClient, http, parseAbi,
  type Address, type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { CATALOG } from '../src/terms/reference';
import { encodeSpecURI } from '../src/terms/metaspec';

const RPC = process.env.FORK_RPC ?? 'http://127.0.0.1:8545';
const PK = (process.env.ANVIL_PK ?? '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80') as Hex;

const xlayer = {
  id: 196, name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
} as const;

const abi = parseAbi([
  'function createProgramme(string,address) returns (uint256)',
  'function publishVersion(uint256,uint256,bytes32,uint64,string) returns (uint256)',
  'function programmeCount() view returns (uint256)',
  'function versionCount(uint256) view returns (uint256)',
]);

const account = privateKeyToAccount(PK);
const pub = createPublicClient({ chain: xlayer, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: xlayer, transport: http(RPC) });
const wait = (hash: Hex) => pub.waitForTransactionReceipt({ hash });
const unix = (iso: string) => BigInt(Math.floor(new Date(iso + 'T00:00:00Z').getTime() / 1000));

async function main() {
  const base = new URL('..', import.meta.url).pathname;
  const taped = JSON.parse(readFileSync(base + 'fixtures/taped-circuits.json', 'utf8'));
  const processor = taped.processor as Address;
  const byKey = new Map<string, any>();
  for (const r of taped.records) byKey.set(`${r.programmeId}/${r.versionLabel}`, r);

  // deploy TermsRegistry from the forge artifact
  const artifact = JSON.parse(readFileSync(base + 'contracts/out/TermsRegistry.sol/TermsRegistry.json', 'utf8'));
  const deployHash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object as Hex, args: [] });
  const deployRcpt = await wait(deployHash);
  const registry = deployRcpt.contractAddress as Address;
  console.log(`\nTermsRegistry deployed at ${registry} (block ${deployRcpt.blockNumber})\n`);

  mkdirSync(base + 'fixtures/metadata', { recursive: true });
  const programmesOut: any[] = [];

  for (const prog of CATALOG) {
    const { result: programmeId } = await pub.simulateContract({ account, address: registry, abi, functionName: 'createProgramme', args: [prog.name, processor] });
    await wait(await wallet.writeContract({ address: registry, abi, functionName: 'createProgramme', args: [prog.name, processor] }));

    const versionsOut: any[] = [];
    for (const v of prog.versions) {
      const rec = byKey.get(`${prog.id}/${v.label}`);
      if (!rec) throw new Error(`no taped circuit for ${prog.id}/${v.label} — run fork-deploy.ts first`);

      // Content-addressed metadata that carries the spec INLINE, so any client —
      // another browser, the deployed site — can resolve and hash-anchor this rule
      // (not just the browser/operator that published it). Identical to the FE
      // publish path (src/ui/screens/publish.ts via src/terms/metaspec.ts).
      const { uri: metadataURI, hash: metaHash } = encodeSpecURI(v.spec);
      // Also write the human-readable metadata JSON as a reference artifact.
      const metaJson = JSON.stringify({
        programme: prog.name, version: v.label, effectiveFrom: v.effectiveFrom,
        circuitId: rec.circuitId, netlistHash: rec.netlistHash, metadataURI,
        bitLayout: v.spec.bitLayout, tiers: v.spec.tiers, expiry: v.spec.expiry, clauses: v.spec.clauses,
        unaffiliatedIllustration: prog.unaffiliatedIllustration,
      }, null, 2);
      writeFileSync(base + `fixtures/metadata/${prog.id}-${v.label}.json`, metaJson);

      await wait(await wallet.writeContract({
        address: registry, abi, functionName: 'publishVersion',
        args: [programmeId, BigInt(rec.circuitId), rec.netlistHash as Hex, unix(v.effectiveFrom), metadataURI],
      }));
      versionsOut.push({ version: v.label, circuitId: rec.circuitId, netlistHash: rec.netlistHash, effectiveFrom: v.effectiveFrom, metadataURI, metaHash });
    }

    const vc = await pub.readContract({ address: registry, abi, functionName: 'versionCount', args: [programmeId] });
    console.log(`${prog.name}  programmeId=${programmeId}  versions=${vc}  ${versionsOut.map((x) => `${x.version}#${x.circuitId}`).join(' ')}`);
    programmesOut.push({ id: prog.id, name: prog.name, programmeId: programmeId.toString(), publisher: account.address, processor, unaffiliatedIllustration: prog.unaffiliatedIllustration, versions: versionsOut });
  }

  const count = await pub.readContract({ address: registry, abi, functionName: 'programmeCount' });
  const state = { chainId: 196, rpc: RPC, registry, processor, operator: account.address, programmeCount: count.toString(), deployedBlock: deployRcpt.blockNumber.toString(), programmes: programmesOut };
  writeFileSync(base + 'fixtures/registry-state.json', JSON.stringify(state, null, 2));

  // record into deployments
  const dpath = base + 'deployments/xlayer.json';
  const dep = JSON.parse(readFileSync(dpath, 'utf8'));
  dep.ironcladFork = { ...(dep.ironcladFork ?? {}), registry, registryDeployedBlock: deployRcpt.blockNumber.toString(), programmes: programmesOut.map((p) => ({ id: p.id, programmeId: p.programmeId, versions: p.versions.length })) };
  writeFileSync(dpath, JSON.stringify(dep, null, 2));

  console.log(`\nRegistry seeded: ${count} programmes. Wrote fixtures/registry-state.json, fixtures/metadata/, deployments/xlayer.json`);
  console.log(`registry ${registry}`);
}

main().catch((e) => { console.error(e); process.exit(1); });

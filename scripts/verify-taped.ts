#!/usr/bin/env -S npx tsx
/**
 * scripts/verify-taped.ts — read ONE taped circuit off chain and confirm it
 * implements its spec over the FULL input space (semantic anchor). Use it to check
 * each circuit right after taping out in the TapeOut app, before recording its id.
 *
 *   npx tsx scripts/verify-taped.ts --id 1 --spec aurora-rewards/v1 \
 *     [--processor 0x..] [--rpc https://rpc.xlayer.tech]
 *
 * --processor defaults to the processor in deployments/ironclad-mainnet.json.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createPublicClient, http, keccak256, parseAbi, type Address, type Hex } from 'viem';
import { CATALOG } from '../src/terms/reference';
import { implementsSpecHex } from '../src/integrity/semantic';

const base = new URL('..', import.meta.url).pathname;
const args = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };

const RPC = opt('--rpc', 'https://rpc.xlayer.tech')!;
const id = BigInt(opt('--id', '')!);
const specKey = opt('--spec', '')!; // "pid/label"
let processor = opt('--processor');
if (!processor && existsSync(base + 'deployments/ironclad-mainnet.json')) {
  processor = JSON.parse(readFileSync(base + 'deployments/ironclad-mainnet.json', 'utf8')).processor;
}
if (!processor) throw new Error('no --processor and none in deployments/ironclad-mainnet.json');
if (!specKey) throw new Error('pass --spec <pid/label>, e.g. --spec aurora-rewards/v1');

const [pid, label] = specKey.split('/');
const prog = CATALOG.find((p) => p.id === pid);
const ver = prog?.versions.find((v) => v.label === label);
if (!ver) throw new Error(`unknown spec ${specKey}`);

const ABI = parseAbi([
  'function netlist(uint256) view returns (bytes)',
  'function circuitInfo(uint256) view returns (uint256,uint256,uint256,uint256)',
]);
const xlayer = { id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } } as const;

async function main() {
  const pub = createPublicClient({ chain: xlayer, transport: http(RPC) });
  const proc = processor as Address;
  const netlist = (await pub.readContract({ address: proc, abi: ABI, functionName: 'netlist', args: [id] })) as Hex;
  const info = (await pub.readContract({ address: proc, abi: ABI, functionName: 'circuitInfo', args: [id] })) as readonly [bigint, bigint, bigint, bigint];
  const nIn = Number(info[0]), nOut = Number(info[1]), nLatch = Number(info[2]), nGates = Number(info[3]);
  console.log(`\nCircuit #${id} on ${proc}`);
  console.log(`  on-chain: nIn=${nIn} nOut=${nOut} nLatch=${nLatch} gates=${nGates}  hash=${keccak256(netlist)}`);
  console.log(`  checking against ${prog!.name} ${label} over the full input space…`);
  if (nLatch !== 0) { console.log('\n\x1b[31m✗ has latches; v1 rules are combinational.\x1b[0m'); process.exit(1); }
  const res = implementsSpecHex(ver!.spec, netlist, { nIn, nOut, nGates });
  if (res.ok) {
    console.log(`\n\x1b[32m✓ VERIFIED — decides all ${res.casesChecked} inputs exactly as ${prog!.name} ${label}.\x1b[0m`);
    console.log(`  Safe to record:  "${specKey}": "${id}"  in deployments/ironclad-mainnet.json`);
  } else {
    const ce = 'counterexample' in res && res.counterexample ? ` (e.g. points=${res.counterexample.points} months=${res.counterexample.months} purchase=${res.counterexample.purchase})` : '';
    console.log(`\n\x1b[31m✗ MISMATCH — ${res.reason}${ce}. Do NOT record/publish this id.\x1b[0m`);
    process.exit(1);
  }
}
main().catch((e) => { console.error(`\n✗ ${e instanceof Error ? e.message : e}`); process.exit(1); });

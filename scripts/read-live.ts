#!/usr/bin/env -S npx tsx
/**
 * Ironclad — stage-1 live-read harness (workbook §14 stage 1; C-02).
 *
 * Proves the member read path: with NO wallet and NO key, read a real TapeOut
 * circuit's netlist/hash from X Layer and (best-effort) evaluate it. This is the
 * entire member experience in one file (FR-01/FR-02).
 *
 * RPC-AGNOSTIC: set FORK_RPC to point at your local anvil fork and the exact
 * same harness runs against the fork. Reads are identical on mainnet and a fork,
 * so you develop here for free and the fork is only needed for WRITES later.
 *
 *   npx tsx scripts/read-live.ts                 # against mainnet
 *   FORK_RPC=http://127.0.0.1:8545 npx tsx scripts/read-live.ts   # against anvil fork
 *   PROCESSOR=0x… CIRCUIT=3 npx tsx scripts/read-live.ts
 */
import {
  createPublicClient,
  http,
  keccak256,
  parseAbi,
  encodeFunctionData,
  type Address,
  type Hex,
} from 'viem';

const RPC = process.env.FORK_RPC ?? process.env.XLAYER_RPC_URL ?? 'https://rpc.xlayer.tech';
const FACTORY = '0x1f09DAeFA827f02CBb40967cc91b259763760761' as Address;
const PROCESSOR = (process.env.PROCESSOR ?? '0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355') as Address;
const CIRCUIT = BigInt(process.env.CIRCUIT ?? '1');

const factoryAbi = parseAbi(['function isCPU(address) view returns (bool)']);
const procAbi = parseAbi([
  'function nextId() view returns (uint256)',
  'function netlist(uint256) view returns (bytes)',
  'function eval(uint256, bytes) view returns (bytes)', // on-chain circuit eval, not JS eval
]);

const xlayer = {
  id: 196,
  name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
} as const;
const client = createPublicClient({ chain: xlayer, transport: http(RPC) });

async function main() {
  console.log('\nIronclad stage-1 live-read harness — no wallet, no key, read-only\n');
  const chainId = await client.getChainId();
  const block = await client.getBlockNumber();
  console.log(`RPC        : ${RPC}${process.env.FORK_RPC ? '  (FORK)' : ''}`);
  console.log(`chainId    : ${chainId}${chainId === 196 ? ' (X Layer)' : ' (fork/other)'}`);
  console.log(`block      : ${block}\n`);

  // 1. Is the processor a registered CPU? (factory read)
  const isCpu = await client.readContract({
    address: FACTORY, abi: factoryAbi, functionName: 'isCPU', args: [PROCESSOR],
  });
  console.log(`isCPU(${PROCESSOR}) = ${isCpu}`);

  // 2. How many circuits does it host?
  const nextId = await client.readContract({
    address: PROCESSOR, abi: procAbi, functionName: 'nextId',
  });
  console.log(`nextId() = ${nextId}  (circuits 1..${nextId - 1n})`);

  // 3. Read the circuit's on-chain netlist and hash it — the integrity anchor.
  const netlist = (await client.readContract({
    address: PROCESSOR, abi: procAbi, functionName: 'netlist', args: [CIRCUIT],
  })) as Hex;
  const hash = keccak256(netlist);
  console.log(`\ncircuit #${CIRCUIT}`);
  console.log(`  netlist bytes : ${(netlist.length - 2) / 2}`);
  console.log(`  netlist (head): ${netlist.slice(0, 66)}…`);
  console.log(`  netlistHash   : ${hash}   <- this is what TermsRegistry records`);

  // 4. Best-effort eval: input packing depends on the circuit's bit layout
  //    (unverified per docs §5), so try a few short inputs and report.
  console.log('\n  eval() probe (input packing is circuit-specific):');
  for (const input of ['0x', '0x00', '0x01', '0x0001'] as Hex[]) {
    try {
      const out = await client.call({
        to: PROCESSOR,
        data: encodeFunctionData({ abi: procAbi, functionName: 'eval', args: [CIRCUIT, input] }),
      });
      console.log(`    eval(${CIRCUIT}, ${input}) -> ${out.data}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message.split('\n')[0] : String(e);
      console.log(`    eval(${CIRCUIT}, ${input}) -> revert: ${msg}`);
    }
  }

  console.log('\nOK: read a real circuit with no wallet and no signature (C-02 satisfied).');
  console.log('Point FORK_RPC at anvil to prove the identical path against your fork.\n');
}

main().catch((e) => {
  console.error('\nharness failed:', e instanceof Error ? e.message : e, '\n');
  process.exit(1);
});

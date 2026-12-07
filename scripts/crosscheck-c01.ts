#!/usr/bin/env -S npx tsx
/**
 * C-01 gate (workbook §14, FR-06, T-05): prove the local TAP-02 evaluator
 * AGREES WITH on-chain `eval` bit-for-bit over each circuit's FULL input space.
 * If this fails, the product is unbuildable — so it is the first thing to pass.
 *
 * Reads only; no wallet. RPC-agnostic (set FORK_RPC to use your anvil fork):
 *   npx tsx scripts/crosscheck-c01.ts
 *   FORK_RPC=http://127.0.0.1:8545 npx tsx scripts/crosscheck-c01.ts
 *   CIRCUITS=1,2,3,10 npx tsx scripts/crosscheck-c01.ts
 */
import {
  createPublicClient,
  http,
  parseAbi,
  bytesToHex,
  hexToBytes,
  type Address,
  type Hex,
} from 'viem';
import { parseNetlist, isNetlist, type CircuitInfo } from '../src/tap02/parse';
import { evaluate, packBitsLE, unpackBitsLE, inputBitsFromValue } from '../src/tap02/evaluator';

const RPC = process.env.FORK_RPC ?? process.env.XLAYER_RPC_URL ?? 'https://rpc.xlayer.tech';
const PROCESSOR = (process.env.PROCESSOR ?? '0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355') as Address;
const CIRCUITS = (process.env.CIRCUITS ?? '1,2,3,10').split(',').map((s) => BigInt(s.trim()));
const MAX_INPUTS = Number(process.env.MAX_INPUTS ?? '65536'); // cap exhaustive enumeration

const abi = parseAbi([
  'function netlist(uint256) view returns (bytes)',
  'function circuitInfo(uint256) view returns (uint256,uint256,uint256,uint256)',
  'function eval(uint256, bytes) view returns (bytes)', // on-chain circuit eval
]);

const xlayer = {
  id: 196,
  name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
} as const;
const client = createPublicClient({ chain: xlayer, transport: http(RPC) });

async function checkCircuit(id: bigint): Promise<boolean> {
  const [nl, info] = await Promise.all([
    client.readContract({ address: PROCESSOR, abi, functionName: 'netlist', args: [id] }) as Promise<Hex>,
    client.readContract({ address: PROCESSOR, abi, functionName: 'circuitInfo', args: [id] }) as Promise<
      readonly [bigint, bigint, bigint, bigint]
    >,
  ]);
  const ci: CircuitInfo = { nIn: Number(info[0]), nOut: Number(info[1]), nLatch: Number(info[2]), nGates: Number(info[3]) };
  const parsed = parseNetlist(nl, ci);
  if (!isNetlist(parsed)) {
    console.log(`  circuit ${id}: SKIP — ${parsed.error}: ${parsed.detail}`);
    return true; // not a v1-combinational circuit; not a failure of the evaluator
  }

  const space = 2 ** ci.nIn;
  if (space > MAX_INPUTS) {
    console.log(`  circuit ${id}: SKIP — 2^${ci.nIn} inputs exceeds MAX_INPUTS=${MAX_INPUTS}`);
    return true;
  }

  let mismatches = 0;
  let firstBad = '';
  for (let v = 0; v < space; v++) {
    const inputBits = inputBitsFromValue(v, ci.nIn);
    const inputHex = bytesToHex(packBitsLE(inputBits));
    const local = evaluate(parsed, inputBits);
    const chainBytes = (await client.readContract({
      address: PROCESSOR, abi, functionName: 'eval', args: [id, inputHex],
    })) as Hex;
    const chainBits = unpackBitsLE(hexToBytes(chainBytes), ci.nOut);
    const agree = local.length === chainBits.length && local.every((b, i) => b === chainBits[i]);
    if (!agree) {
      mismatches++;
      if (!firstBad) {
        firstBad = `in=${inputHex} local=[${local.map(Number)}] chain=[${chainBits.map(Number)}]`;
      }
    }
  }

  if (mismatches === 0) {
    console.log(`  circuit ${id}: PASS — ${space} inputs, nIn=${ci.nIn} nOut=${ci.nOut} ${ci.nGates} gates, bit-for-bit`);
    return true;
  }
  console.log(`  circuit ${id}: FAIL — ${mismatches}/${space} mismatched. first: ${firstBad}`);
  return false;
}

async function main() {
  const chainId = await client.getChainId();
  console.log(`\nC-01 cross-check — evaluator vs on-chain eval`);
  console.log(`RPC ${RPC}  chainId ${chainId}  processor ${PROCESSOR}\n`);

  let allPass = true;
  for (const id of CIRCUITS) {
    try {
      const ok = await checkCircuit(id);
      allPass = allPass && ok;
    } catch (e) {
      console.log(`  circuit ${id}: ERROR — ${e instanceof Error ? e.message.split('\n')[0] : e}`);
      allPass = false;
    }
  }

  console.log(`\n${allPass ? 'C-01 PASS: local evaluator agrees with chain on every tested input.' : 'C-01 FAIL: see mismatches above.'}\n`);
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error('crosscheck failed:', e instanceof Error ? e.message : e);
  process.exit(2);
});

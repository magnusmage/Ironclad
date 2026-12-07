#!/usr/bin/env -S npx tsx
/**
 * Fork orchestrator (stage 2, workbook §14 / C-05 on a mainnet fork).
 *
 * Reproducibly stands up Ironclad's own TapeOut processor on a local anvil fork
 * and tapes out every catalogue circuit, verifying each on chain. This is the
 * free rehearsal of the operator publish path; the real mainnet version is the
 * same calls with the operator's wallet (see docs/RUNBOOK_MAINNET.md).
 *
 * It uses three FORK-ONLY cheats (anvil_setStorageAt), each the fork analogue of
 * something the operator funds with real OKB/BEM on mainnet:
 *   - fund BEM (the 8-dec protocol fee token) to pay the createCPU deploy fee;
 *   - grant NAND transistors by storage write — a fast, deterministic stand-in for
 *     acquiring transistors. On real mainnet you create the processor and tape out
 *     via the TapeOut app / TapeKit: a freshly-created processor's current
 *     transistor implementation reverts a direct mint() from a plain wallet
 *     (validated on a fork), so that step uses the vendor app;
 *   - nothing is faked about the circuits themselves — they are really taped out
 *     and really read back and evaluated by the unmodified TapeOut contracts.
 *
 *   FORK_RPC=http://127.0.0.1:8545 npx tsx scripts/fork-deploy.ts
 */
import {
  createPublicClient, createWalletClient, createTestClient, http, keccak256,
  encodeAbiParameters, parseAbi, bytesToHex, hexToBytes, pad, toHex,
  type Address, type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { writeFileSync, readFileSync } from 'node:fs';
import { CATALOG } from '../src/terms/reference';
import { compile } from '../src/terms/compile';
import { parseNetlist, isNetlist } from '../src/tap02/parse';
import { evaluate, packBitsLE, unpackBitsLE, inputBitsFromValue } from '../src/tap02/evaluator';

const RPC = process.env.FORK_RPC ?? 'http://127.0.0.1:8545';
const PK = (process.env.ANVIL_PK ?? '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80') as Hex;
const FACTORY = '0x1f09DAeFA827f02CBb40967cc91b259763760761' as Address;
const BEM = '0x60e62Efa9405d6873C5deaBD4E6CC91c25363952' as Address;
const BEM_BALANCES_SLOT = 5n;
// OZ v5 ERC-7201: openzeppelin.storage.ERC1155 (_balances is the first field)
const ERC1155_BASE = '0x88be536d5240c274a3b1d3a1be54482fd9caa294f08c62a7cde569f49a3c4500' as Hex;
const PROC_CREATED = '0x2e8868f18a1eaf0222b5b09484fdf12163e9741393f8457cd79d2ae42b2d2290' as Hex;

const xlayer = {
  id: 196, name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
} as const;

const factoryAbi = parseAbi([
  'function createCPU(string,string,string,uint256,uint256) payable returns (address)',
  'function isCPU(address) view returns (bool)',
]);
const erc20Abi = parseAbi(['function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const procAbi = parseAbi([
  'function eval(uint256,bytes) view returns (bytes)',
  'function netlist(uint256) view returns (bytes)',
  'function circuitInfo(uint256) view returns (uint256,uint256,uint256,uint256)',
  'function tapeout(bytes,uint32,uint32) payable returns (uint256)',
  'function TAPEOUT_FEE() view returns (uint256)',
  'function transistorsContract() view returns (address)',
]);
const transAbi = parseAbi([
  'function setApprovalForAll(address,bool)',
  'function balanceOf(address,uint256) view returns (uint256)',
]);

const account = privateKeyToAccount(PK);
const pub = createPublicClient({ chain: xlayer, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: xlayer, transport: http(RPC) });
const test = createTestClient({ chain: xlayer, mode: 'anvil', transport: http(RPC) });

const mapKey = (keyType: 'address' | 'uint256', key: string | bigint, slot: Hex | bigint): Hex =>
  keccak256(encodeAbiParameters(
    [{ type: keyType }, { type: keyType === 'address' ? 'uint256' : 'uint256' }],
    [key as any, typeof slot === 'bigint' ? slot : BigInt(slot)],
  ));

async function wait(hash: Hex) { return pub.waitForTransactionReceipt({ hash }); }

async function main() {
  const chainId = await pub.getChainId();
  if (chainId !== 196) throw new Error(`expected chainId 196, got ${chainId}`);
  console.log(`\nFork deploy — RPC ${RPC}  chainId ${chainId}  operator ${account.address}\n`);

  // 1) fund BEM to pay the createCPU deploy fee
  const bemKey = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [account.address, BEM_BALANCES_SLOT]));
  await test.setStorageAt({ address: BEM, index: bemKey, value: pad(toHex(10n ** 18n)) });
  const bemBal = await pub.readContract({ address: BEM, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] });
  console.log(`BEM funded: ${bemBal}`);
  await wait(await wallet.writeContract({ address: BEM, abi: erc20Abi, functionName: 'approve', args: [FACTORY, 10n ** 18n] }));

  // 2) create the Ironclad processor (supplyCap, mintPrice=0); value=0 avoids the BEM omnichain path
  const { request } = await pub.simulateContract({
    account, address: FACTORY, abi: factoryAbi, functionName: 'createCPU',
    args: ['Ironclad Terms', 'IRONTERMS', 'Ironclad: immutable consumer promises', 1_000_000n, 0n], value: 0n,
  });
  const createHash = await wallet.writeContract(request);
  const createRcpt = await wait(createHash);
  const ev = createRcpt.logs.find((l) => l.topics[0]?.toLowerCase() === PROC_CREATED.toLowerCase());
  if (!ev) throw new Error('ProcessorCreated event not found');
  const processor = (`0x${ev.topics[1]!.slice(26)}`) as Address;
  const transistors = (`0x${ev.topics[2]!.slice(26)}`) as Address;
  const isCPU = await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: 'isCPU', args: [processor] });
  console.log(`processor ${processor}  transistors ${transistors}  isCPU=${isCPU}  block ${createRcpt.blockNumber}`);

  // 3) grant NAND transistors by storage write — a fast fork stand-in for acquiring
  //    them (on mainnet you tape out via TapeKit; a fresh processor's current impl
  //    reverts a direct mint from a plain wallet — validated on a fork)
  const inner = keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [0n, BigInt(ERC1155_BASE)]));
  const nandKey = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [account.address, BigInt(inner)]));
  await test.setStorageAt({ address: transistors, index: nandKey, value: pad(toHex(1_000_000n)) });
  const nandBal = await pub.readContract({ address: transistors, abi: transAbi, functionName: 'balanceOf', args: [account.address, 0n] });
  console.log(`NAND granted: ${nandBal}`);

  // 4) approve processor to burn transistors
  await wait(await wallet.writeContract({ address: transistors, abi: transAbi, functionName: 'setApprovalForAll', args: [processor, true] }));
  const tapeFee = await pub.readContract({ address: processor, abi: procAbi, functionName: 'TAPEOUT_FEE' }) as bigint;

  // 5) tape out every catalogue circuit and verify on chain
  const records: any[] = [];
  for (const prog of CATALOG) {
    for (const v of prog.versions) {
      const c = compile(v.spec);
      const { result: circuitId } = await pub.simulateContract({
        account, address: processor, abi: procAbi, functionName: 'tapeout', args: [c.netlist, c.nIn, c.nOut], value: tapeFee,
      });
      const rcpt = await wait(await wallet.writeContract({ address: processor, abi: procAbi, functionName: 'tapeout', args: [c.netlist, c.nIn, c.nOut], value: tapeFee }));

      const onNetlist = await pub.readContract({ address: processor, abi: procAbi, functionName: 'netlist', args: [circuitId] }) as Hex;
      const info = await pub.readContract({ address: processor, abi: procAbi, functionName: 'circuitInfo', args: [circuitId] }) as readonly [bigint, bigint, bigint, bigint];
      const recordedHash = keccak256(c.netlist);
      const okBytes = onNetlist.toLowerCase() === c.netlist.toLowerCase();
      const okHash = keccak256(onNetlist) === recordedHash;
      const okInfo = Number(info[0]) === c.nIn && Number(info[1]) === c.nOut && Number(info[2]) === 0 && Number(info[3]) === c.gateCount;

      // eval spot-checks vs local evaluator: boundaries + threshold edges + random
      const parsed = parseNetlist(c.netlist, { nIn: c.nIn, nOut: c.nOut, nLatch: 0, nGates: c.gateCount });
      if (!isNetlist(parsed)) throw new Error('parse failed');
      const space = 2 ** c.nIn;
      const samples = new Set<number>([0, 1, 2, space - 1, space >> 1, 100, 250, 999, 2500, 40000, 65535]);
      for (let i = 0; i < 40; i++) samples.add(Math.floor(Math.random() * space));
      let evalOk = true;
      for (const val of samples) {
        if (val >= space) continue;
        const bits = inputBitsFromValue(val, c.nIn);
        const chain = await pub.readContract({ address: processor, abi: procAbi, functionName: 'eval', args: [circuitId, bytesToHex(packBitsLE(bits))] }) as Hex;
        const chainBits = unpackBitsLE(hexToBytes(chain), c.nOut);
        const local = evaluate(parsed, bits);
        if (!(local.length === chainBits.length && local.every((b, i) => b === chainBits[i]))) { evalOk = false; break; }
      }

      const pass = okBytes && okHash && okInfo && evalOk;
      console.log(`${prog.id}/${v.label}  id=${circuitId}  gates=${c.gateCount}  bytes=${c.netlistBytes}  ${pass ? 'VERIFIED ✓' : `FAIL (bytes=${okBytes} hash=${okHash} info=${okInfo} eval=${evalOk})`}`);
      if (!pass) process.exit(1);

      records.push({
        programmeId: prog.id, versionLabel: v.label, effectiveFrom: v.effectiveFrom,
        circuitId: circuitId.toString(), netlistHash: recordedHash, gateCount: c.gateCount,
        nIn: c.nIn, nOut: c.nOut, netlistBytes: c.netlistBytes, publishedBlock: rcpt.blockNumber.toString(),
      });
    }
  }

  const out = { chainId, rpc: RPC, processor, transistors, operator: account.address, createdBlock: createRcpt.blockNumber.toString(), records };
  const fx = new URL('../fixtures/taped-circuits.json', import.meta.url).pathname;
  writeFileSync(fx, JSON.stringify(out, null, 2));

  // record into deployments/xlayer.json (fork section)
  const dpath = new URL('../deployments/xlayer.json', import.meta.url).pathname;
  const dep = JSON.parse(readFileSync(dpath, 'utf8'));
  dep.ironcladFork = {
    _comment: 'Ironclad processor + circuits on a local anvil mainnet fork (reproducible via scripts/fork-deploy.ts). Mainnet addresses go under `ironclad` after the real deploy.',
    chainId, rpc: RPC, processor, transistors, operator: account.address,
    createdBlock: createRcpt.blockNumber.toString(),
    circuits: records.map((r) => ({ programmeId: r.programmeId, version: r.versionLabel, circuitId: r.circuitId, netlistHash: r.netlistHash, gateCount: r.gateCount })),
  };
  writeFileSync(dpath, JSON.stringify(dep, null, 2));

  console.log(`\nAll ${records.length} circuits taped out and verified on the fork.`);
  console.log(`processor ${processor}`);
  console.log(`wrote ${fx} and deployments/xlayer.json (ironcladFork)`);
}

main().catch((e) => { console.error(e); process.exit(1); });

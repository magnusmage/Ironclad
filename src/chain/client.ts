/**
 * chain/client.ts — the ONLY module that touches the network (impl §5).
 *
 * Every read returns a ReadResult; a failure is a value, never a throw, so the
 * fail-closed contract (FR-11) is impossible to forget. The client pins a block
 * per page load (§11 stale state), tries a documented fallback RPC, and exposes
 * keccak so no other module needs viem for hashing (keeps the boundary legible).
 */
import {
  createPublicClient, http, keccak256, fallback,
  type Address, type Hex, type Abi,
} from 'viem';

export type ReadResult<T> =
  | { ok: true; value: T; blockNumber: bigint }
  | { ok: false; reason: 'rpc_unreachable' | 'reverted' | 'malformed'; detail: string };

export interface OnChainVersion {
  circuitId: bigint;
  netlistHash: Hex;
  effectiveFrom: bigint;
  publishedAt: bigint;
  metadataURI: string;
}
export interface OnChainProgramme {
  publisher: Address;
  processor: Address;
  name: string;
  exists: boolean;
}
export interface CircuitMeta { nIn: number; nOut: number; nLatch: number; nGates: number }

export const REGISTRY_ABI: Abi = [
  { type: 'function', name: 'programmeCount', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'getProgramme', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'tuple', components: [
    { name: 'publisher', type: 'address' }, { name: 'processor', type: 'address' }, { name: 'name', type: 'string' }, { name: 'exists', type: 'bool' }] }] },
  { type: 'function', name: 'getVersions', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'tuple[]', components: [
    { name: 'circuitId', type: 'uint256' }, { name: 'netlistHash', type: 'bytes32' }, { name: 'effectiveFrom', type: 'uint64' }, { name: 'publishedAt', type: 'uint64' }, { name: 'metadataURI', type: 'string' }] }] },
];

export const PROCESSOR_ABI: Abi = [
  { type: 'function', name: 'eval', stateMutability: 'view', inputs: [{ type: 'uint256' }, { type: 'bytes' }], outputs: [{ type: 'bytes' }] },
  { type: 'function', name: 'netlist', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'bytes' }] },
  { type: 'function', name: 'circuitInfo', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }] },
  { type: 'function', name: 'TAPEOUT_FEE', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
];
const FACTORY_ABI: Abi = [
  { type: 'function', name: 'isCPU', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'bool' }] },
];

// ERC-1967 beacon slot and the beacon's implementation() selector (FR-20).
const BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50' as Hex;

export function hashOf(hex: Hex): Hex {
  return keccak256(hex);
}

export interface ChainClient {
  rpc: string;
  pinBlock(): Promise<ReadResult<bigint>>;
  programmeCount(): Promise<ReadResult<number>>;
  getProgramme(id: bigint): Promise<ReadResult<OnChainProgramme>>;
  getVersions(id: bigint): Promise<ReadResult<OnChainVersion[]>>;
  readNetlist(processor: Address, circuitId: bigint): Promise<ReadResult<Hex>>;
  circuitInfo(processor: Address, circuitId: bigint): Promise<ReadResult<CircuitMeta>>;
  evalCircuit(processor: Address, circuitId: bigint, input: Hex): Promise<ReadResult<Hex>>;
  readProcessorImpl(processor: Address): Promise<ReadResult<Address>>; // FR-20
  isCPU(factory: Address, processor: Address): Promise<ReadResult<boolean>>;
  tapeoutFee(processor: Address): Promise<ReadResult<bigint>>;
}

const xlayer = (rpc: string) => ({
  id: 196, name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [rpc] } },
}) as const;

export function makeClient(rpcUrls: readonly string[], registry: Address, blockTag?: bigint): ChainClient {
  const urls = rpcUrls.filter(Boolean);
  const primary = urls[0] ?? 'https://rpc.xlayer.tech';
  const client = createPublicClient({
    chain: xlayer(primary),
    transport: fallback(urls.map((u) => http(u, { timeout: 8000 }))),
  });
  const REGISTRY_ADDR = (): Address => registry;
  let pinned: bigint | undefined = blockTag;

  const reason = (e: unknown): ReadResult<never> => {
    const msg = e instanceof Error ? e.message : String(e);
    if (/revert|execution reverted/i.test(msg)) return { ok: false, reason: 'reverted', detail: msg.split('\n')[0] };
    return { ok: false, reason: 'rpc_unreachable', detail: msg.split('\n')[0] };
  };
  const block = () => pinned;
  const wrap = async <T>(fn: () => Promise<T>): Promise<ReadResult<T>> => {
    try {
      const value = await fn();
      return { ok: true, value, blockNumber: pinned ?? 0n };
    } catch (e) {
      return reason(e);
    }
  };

  return {
    rpc: primary,
    async pinBlock() {
      try {
        const bn = await client.getBlockNumber();
        pinned = bn;
        return { ok: true, value: bn, blockNumber: bn };
      } catch (e) { return reason(e); }
    },
    programmeCount: () => wrap(async () => Number(await client.readContract({ address: REGISTRY_ADDR(), abi: REGISTRY_ABI, functionName: 'programmeCount', blockNumber: block() }) as bigint)),
    getProgramme: (id) => wrap(async () => (await client.readContract({ address: REGISTRY_ADDR(), abi: REGISTRY_ABI, functionName: 'getProgramme', args: [id], blockNumber: block() })) as OnChainProgramme),
    getVersions: (id) => wrap(async () => (await client.readContract({ address: REGISTRY_ADDR(), abi: REGISTRY_ABI, functionName: 'getVersions', args: [id], blockNumber: block() })) as OnChainVersion[]),
    readNetlist: (processor, circuitId) => wrap(async () => (await client.readContract({ address: processor, abi: PROCESSOR_ABI, functionName: 'netlist', args: [circuitId], blockNumber: block() })) as Hex),
    circuitInfo: (processor, circuitId) => wrap(async () => {
      const r = (await client.readContract({ address: processor, abi: PROCESSOR_ABI, functionName: 'circuitInfo', args: [circuitId], blockNumber: block() })) as readonly [bigint, bigint, bigint, bigint];
      return { nIn: Number(r[0]), nOut: Number(r[1]), nLatch: Number(r[2]), nGates: Number(r[3]) };
    }),
    evalCircuit: (processor, circuitId, input) => wrap(async () => (await client.readContract({ address: processor, abi: PROCESSOR_ABI, functionName: 'eval', args: [circuitId, input], blockNumber: block() })) as Hex),
    readProcessorImpl: (processor) => wrap(async () => {
      const raw = await client.getStorageAt({ address: processor, slot: BEACON_SLOT, blockNumber: block() });
      const beacon = (`0x${(raw ?? '0x').slice(-40)}`) as Address;
      // beacon.implementation()
      const impl = await client.readContract({ address: beacon, abi: [{ type: 'function', name: 'implementation', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] }] as Abi, functionName: 'implementation', blockNumber: block() });
      return impl as Address;
    }),
    isCPU: (factory, processor) => wrap(async () => (await client.readContract({ address: factory, abi: FACTORY_ABI, functionName: 'isCPU', args: [processor], blockNumber: block() })) as boolean),
    tapeoutFee: (processor) => wrap(async () => (await client.readContract({ address: processor, abi: PROCESSOR_ABI, functionName: 'TAPEOUT_FEE', blockNumber: block() })) as bigint),
  };
}

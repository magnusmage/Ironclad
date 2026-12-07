/**
 * chain/operator.ts — the operator WRITE path (stage 5, FE publish).
 *
 * The member/read path (chain/client.ts) never signs anything. This module is the
 * only place that builds a wallet client and sends transactions, and it holds no
 * key: the signer is either
 *   - an injected EIP-1193 wallet (OKX Wallet / MetaMask) — the real mainnet path,
 *     the key stays in the user's wallet; or
 *   - a FORK-ONLY dev signer using the public anvil key, available solely in a
 *     Vite dev build pointed at a local fork, and dead-code-eliminated from any
 *     production bundle (see `devSigner` below).
 *
 * Publishing a rule is the two-phase flow the Publish screen reports:
 *   1. tapeout(netlist, nIn, nOut)  -> a new immutable circuitId
 *   2. verify the circuit on chain (netlist bytes + hash + circuitInfo)
 *   3. publishVersion(programmeId, circuitId, keccak256(netlist), effectiveFrom, uri)
 * Nothing is appended to the registry until the circuit verifies (step 2).
 */
import {
  createPublicClient, createWalletClient, custom, http, keccak256,
  parseAbi, type Address, type Hex, type PublicClient, type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export interface Signer {
  kind: 'wallet' | 'dev';
  address: Address;
  wallet: WalletClient;
  label: string; // human description for the UI
}

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
}

const CHAIN = {
  id: 196, name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [] as string[] } },
} as const;

const chainFor = (rpc: string) => ({ ...CHAIN, rpcUrls: { default: { http: [rpc] } } });

export const PROC_WRITE_ABI = parseAbi([
  'function tapeout(bytes,uint32,uint32) payable returns (uint256)',
  'function TAPEOUT_FEE() view returns (uint256)',
  'function transistorsContract() view returns (address)',
  'function netlist(uint256) view returns (bytes)',
  'function circuitInfo(uint256) view returns (uint256,uint256,uint256,uint256)',
]);
export const REG_WRITE_ABI = parseAbi([
  'function createProgramme(string,address) returns (uint256)',
  'function publishVersion(uint256,uint256,bytes32,uint64,string) returns (uint256)',
  'function getProgramme(uint256) view returns ((address publisher,address processor,string name,bool exists))',
]);
export const TRANS_ABI = parseAbi([
  'function balanceOf(address,uint256) view returns (uint256)',
  'function isApprovedForAll(address,address) view returns (bool)',
  'function setApprovalForAll(address,bool)',
]);

export function publicFor(rpc: string): PublicClient {
  return createPublicClient({ chain: chainFor(rpc), transport: http(rpc, { timeout: 12000 }) });
}

/** Dev signing is compiled in ONLY for `vite dev`; the ternary's dead branch
 *  (with the anvil key) is eliminated from production builds by esbuild DCE. */
export const DEV_SIGNING: boolean = import.meta.env.DEV === true;

export const devSigner: ((rpc: string) => Signer) | undefined = import.meta.env.DEV
  ? (rpc: string): Signer => {
      // LOCAL FORK ONLY — the public anvil account #0, which fork-deploy.ts funds
      // with NAND transistors + approval and which publishes the seeded programmes.
      // Never a real key; never shipped (this branch is dropped in prod builds).
      const account = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
      const wallet = createWalletClient({ account, chain: chainFor(rpc), transport: http(rpc) });
      return { kind: 'dev', address: account.address, wallet, label: 'LOCAL FORK dev-sign (anvil #0)' };
    }
  : undefined;

/** True when the active RPC is a local fork (the only place dev-sign is offered). */
export function isLocalFork(rpcUrls: readonly string[]): boolean {
  return rpcUrls.some((u) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(u));
}

export function getInjectedProvider(): Eip1193Provider | null {
  const eth = (globalThis as unknown as { ethereum?: Eip1193Provider }).ethereum;
  return eth ?? null;
}

/** Connect an injected EIP-1193 wallet and ensure it is on X Layer (chainId 196). */
export async function connectWallet(rpc: string): Promise<Signer> {
  const provider = getInjectedProvider();
  if (!provider) throw new Error('No injected wallet found. Install OKX Wallet or MetaMask, or use the fork dev-sign.');
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  const address = accounts?.[0] as Address | undefined;
  if (!address) throw new Error('Wallet returned no account.');

  const chainIdHex = (await provider.request({ method: 'eth_chainId' })) as string;
  if (parseInt(chainIdHex, 16) !== 196) {
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xc4' }] });
    } catch {
      throw new Error('Wallet is not on X Layer (chainId 196). Switch networks and reconnect.');
    }
  }
  const wallet = createWalletClient({ account: address, chain: chainFor(rpc), transport: custom(provider) });
  return { kind: 'wallet', address, wallet, label: `Wallet ${address.slice(0, 6)}…${address.slice(-4)}` };
}

export interface TapeoutReadiness {
  transistors: Address;
  nandBalance: bigint;
  approved: boolean;
  fee: bigint;
  enoughNand: boolean;
}

/** Read whether `address` can tape out `gateCount` NAND gates on `processor`. */
export async function tapeoutReadiness(
  pub: PublicClient, processor: Address, address: Address, gateCount: number,
): Promise<TapeoutReadiness> {
  const transistors = (await pub.readContract({ address: processor, abi: PROC_WRITE_ABI, functionName: 'transistorsContract' })) as Address;
  const nandBalance = (await pub.readContract({ address: transistors, abi: TRANS_ABI, functionName: 'balanceOf', args: [address, 0n] })) as bigint;
  const approved = (await pub.readContract({ address: transistors, abi: TRANS_ABI, functionName: 'isApprovedForAll', args: [address, processor] })) as boolean;
  const fee = (await pub.readContract({ address: processor, abi: PROC_WRITE_ABI, functionName: 'TAPEOUT_FEE' })) as bigint;
  return { transistors, nandBalance, approved, fee, enoughNand: nandBalance >= BigInt(gateCount) };
}

export async function approveTransistors(signer: Signer, pub: PublicClient, transistors: Address, processor: Address): Promise<Hex> {
  const hash = await signer.wallet.writeContract({
    account: signer.wallet.account!, chain: null, address: transistors, abi: TRANS_ABI,
    functionName: 'setApprovalForAll', args: [processor, true],
  });
  await pub.waitForTransactionReceipt({ hash });
  return hash;
}

export interface TapeoutResult { circuitId: bigint; txHash: Hex }

/** Phase 1 — tape out the netlist as a new immutable circuit. */
export async function tapeoutCircuit(
  signer: Signer, pub: PublicClient, processor: Address, netlist: Hex, nIn: number, nOut: number, fee: bigint,
): Promise<TapeoutResult> {
  const { result, request } = await pub.simulateContract({
    account: signer.address, address: processor, abi: PROC_WRITE_ABI, functionName: 'tapeout',
    args: [netlist, nIn, nOut], value: fee,
  });
  const txHash = await signer.wallet.writeContract({ ...request, account: signer.wallet.account ?? signer.address, chain: null });
  await pub.waitForTransactionReceipt({ hash: txHash });
  return { circuitId: result as bigint, txHash };
}

export interface OnChainCheck { netlistMatches: boolean; hashMatches: boolean; infoMatches: boolean; liveHash: Hex }

/** Phase 2 — read the circuit back and confirm it is exactly what we taped out. */
export async function verifyOnChain(
  pub: PublicClient, processor: Address, circuitId: bigint, netlist: Hex, nIn: number, nOut: number, gateCount: number,
): Promise<OnChainCheck> {
  const live = (await pub.readContract({ address: processor, abi: PROC_WRITE_ABI, functionName: 'netlist', args: [circuitId] })) as Hex;
  const info = (await pub.readContract({ address: processor, abi: PROC_WRITE_ABI, functionName: 'circuitInfo', args: [circuitId] })) as readonly [bigint, bigint, bigint, bigint];
  const liveHash = keccak256(live);
  return {
    netlistMatches: live.toLowerCase() === netlist.toLowerCase(),
    hashMatches: liveHash === keccak256(netlist),
    infoMatches: Number(info[0]) === nIn && Number(info[1]) === nOut && Number(info[2]) === 0 && Number(info[3]) === gateCount,
    liveHash,
  };
}

export interface PublishResult { versionIndex: bigint; txHash: Hex }

/** Phase 3 — append the verified circuit to the programme's record (append-only). */
export async function publishVersionTx(
  signer: Signer, pub: PublicClient, registry: Address,
  programmeId: bigint, circuitId: bigint, netlistHash: Hex, effectiveFrom: bigint, metadataURI: string,
): Promise<PublishResult> {
  const { result, request } = await pub.simulateContract({
    account: signer.address, address: registry, abi: REG_WRITE_ABI, functionName: 'publishVersion',
    args: [programmeId, circuitId, netlistHash, effectiveFrom, metadataURI],
  });
  const txHash = await signer.wallet.writeContract({ ...request, account: signer.wallet.account ?? signer.address, chain: null });
  await pub.waitForTransactionReceipt({ hash: txHash });
  return { versionIndex: result as bigint, txHash };
}

/** Read a programme's immutable publisher (to warn before a NotPublisher revert). */
export async function programmePublisher(pub: PublicClient, registry: Address, programmeId: bigint): Promise<Address> {
  const p = (await pub.readContract({ address: registry, abi: REG_WRITE_ABI, functionName: 'getProgramme', args: [programmeId] })) as { publisher: Address };
  return p.publisher;
}

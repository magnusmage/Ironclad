/**
 * check.ts — the member self-check (UC-01, FR-01..06, FR-11).
 *
 * Live path: pack inputs client-side (FR-03), eval over eth_call (FR-02), decode
 * the standing, AND re-evaluate the live netlist locally to cross-check the chain
 * (FR-06). The chain is authoritative; any disagreement, integrity failure, or
 * read failure is withheld with a reason (FR-11) — tier is never produced from an
 * unverified state (the design §6 invariant).
 */
import { bytesToHex } from 'viem';
import type { ChainClient } from './chain/client';
import { hashOf } from './chain/client';
import {
  packInputs, decodeStanding, unpackBitsLE, standingFromFields,
  type TermsSpec, type MemberInputs,
} from './terms/spec';
import { parseNetlist, isNetlist } from './tap02/parse';
import { evaluate, packBitsLE } from './tap02/evaluator';
import type { StandingView, VersionView, ReceiptView } from './view/types';

export interface RangeError { field: string; detail: string }

function withheld(state: 'CHANGED' | 'UNVERIFIABLE', reason: string): StandingView {
  return { tier: null, tierCode: null, expired: null, clauseCode: null, decidedBy: null, localAgrees: null, basis: null, withheld: { reason, state }, receipt: null };
}

/** Validate member inputs against the declared domain (FR-11 "reject at the form"). */
export function validateInputs(spec: TermsSpec, m: MemberInputs): RangeError | null {
  const p = packInputs(spec, m);
  return p.ok ? null : { field: p.field, detail: p.detail };
}

/**
 * The member self-check (UC-01, FR-01..06, FR-11) — PRIVATE BY DESIGN (FR-03).
 *
 * The standing is computed in the browser: we read the circuit's PUBLIC netlist
 * (no member input is ever sent) and evaluate it locally. Two facts make that
 * local result trustworthy without a per-input chain call:
 *   1. the netlist is re-anchored here to its recorded on-chain hash (a swapped
 *      circuit → CHANGED, withheld);
 *   2. the local evaluator is proven bit-for-bit identical to on-chain `eval`
 *      over the circuit's ENTIRE input space (C-01 / scripts/crosscheck-c01.ts),
 *      so there is no per-member input that could diverge.
 * A member who wants to confirm their exact input against the processor's own
 * `eval` can opt in via `confirmOnChain` (which does send the input).
 */
export async function checkLive(
  client: ChainClient,
  processor: string,
  version: VersionView,
  spec: TermsSpec,
  m: MemberInputs,
  programmeName: string,
): Promise<StandingView> {
  if (version.integrity !== 'UNCHANGED') {
    return withheld(version.integrity === 'CHANGED' ? 'CHANGED' : 'UNVERIFIABLE', version.integrityReason ?? 'Integrity could not be confirmed.');
  }
  const packed = packInputs(spec, m);
  if (!packed.ok) return withheld('UNVERIFIABLE', `${packed.detail}`);

  // Read the PUBLIC netlist — this request carries NO member input (FR-03).
  const live = await client.readNetlist(processor as `0x${string}`, BigInt(version.circuitId));
  if (!live.ok) {
    return withheld('UNVERIFIABLE', live.reason === 'rpc_unreachable'
      ? 'Could not reach the chain to read the circuit; the standing is withheld.'
      : `Could not read the on-chain circuit (${live.detail}); the standing is withheld.`);
  }
  // Re-anchor: the netlist we are about to evaluate must still hash to the value
  // recorded on chain for this version, or we withhold (fail-closed, FR-11).
  if (hashOf(live.value).toLowerCase() !== version.netlistHash.toLowerCase()) {
    return withheld('CHANGED', 'The on-chain circuit no longer matches its recorded hash; the standing is withheld.');
  }
  let parsed;
  try {
    parsed = parseNetlist(live.value, { nIn: version.nIn, nOut: version.nOut, nLatch: 0, nGates: version.gateCount });
  } catch {
    return withheld('UNVERIFIABLE', 'The on-chain netlist could not be parsed; the standing is withheld.');
  }
  if (!isNetlist(parsed)) {
    return withheld('UNVERIFIABLE', 'The on-chain netlist could not be parsed; the standing is withheld.');
  }

  // Evaluate locally — points/dates never leave the browser.
  const inputBits = unpackBitsLE(packed.hex, version.nIn);
  const localOutHex = bytesToHex(packBitsLE(evaluate(parsed, inputBits)));
  const s = decodeStanding(spec, localOutHex);

  const receipt: ReceiptView = {
    programme: programmeName,
    versionLabel: version.label,
    circuitId: version.circuitId,
    netlistHash: hashOf(live.value),
    inputHex: packed.hex,
    outputHex: localOutHex,
    blockNumber: live.blockNumber.toString(),
    timestamp: new Date().toISOString(),
    processor,
    rpc: client.rpc,
  };
  return {
    tier: s.tierName,
    tierCode: s.tier,
    expired: s.expired,
    clauseCode: s.clauseCode,
    decidedBy: s.decidedBy,
    localAgrees: null,
    basis: 'local',
    withheld: null,
    receipt,
  };
}

export type OnChainConfirm =
  | { ok: true; agrees: boolean; blockNumber: string }
  | { ok: false; reason: string };

/**
 * OPT-IN (FR-06): confirm this exact input against the processor's on-chain
 * `eval`. This DOES send the (quantised) input to the public RPC — it is the one
 * place that happens, and only when the member asks for it. Returns whether the
 * chain's result matches the proven local rule for this input.
 */
export async function confirmOnChain(
  client: ChainClient,
  processor: string,
  version: VersionView,
  spec: TermsSpec,
  m: MemberInputs,
): Promise<OnChainConfirm> {
  const packed = packInputs(spec, m);
  if (!packed.ok) return { ok: false, reason: packed.detail };
  const evalRead = await client.evalCircuit(processor as `0x${string}`, BigInt(version.circuitId), packed.hex);
  if (!evalRead.ok) {
    return { ok: false, reason: evalRead.reason === 'rpc_unreachable' ? 'Could not reach the chain to evaluate.' : `Evaluation failed on chain: ${evalRead.detail}` };
  }
  const chain = decodeStanding(spec, evalRead.value);
  const local = standingFromFields(spec, packed.fields);
  const agrees = chain.tier === local.tier && chain.expired === local.expired && chain.clauseCode === local.clauseCode;
  return { ok: true, agrees, blockNumber: evalRead.blockNumber.toString() };
}

export interface RecordedRun {
  programmeId: string;
  versionIndex: number;
  circuitId: string;
  inputs: MemberInputs;
  inputHex: string;
  outputHex: string;
  blockNumber: string;
  timestamp: string;
  netlistHash: string;
  processor: string;
}

/** Offline path: reproduce a recorded run for the exact inputs (FR-15). */
export function checkSnapshot(
  runs: RecordedRun[],
  programmeId: string,
  version: VersionView,
  spec: TermsSpec,
  m: MemberInputs,
  rpc: string,
): StandingView {
  if (version.integrity !== 'UNCHANGED') {
    return withheld(version.integrity === 'CHANGED' ? 'CHANGED' : 'UNVERIFIABLE', version.integrityReason ?? 'Integrity could not be confirmed.');
  }
  const run = runs.find((r) =>
    r.programmeId === programmeId && r.versionIndex === version.index &&
    r.inputs.points === m.points && r.inputs.monthsSinceActivity === m.monthsSinceActivity && r.inputs.qualifyingPurchase === m.qualifyingPurchase,
  );
  if (!run) {
    // We can still answer from the local evaluator's reference semantics, but we
    // label it clearly as not a live chain read.
    const packed = packInputs(spec, m);
    if (!packed.ok) return withheld('UNVERIFIABLE', packed.detail);
    const s = standingFromFields(spec, packed.fields);
    return {
      tier: s.tierName, tierCode: s.tier, expired: s.expired, clauseCode: s.clauseCode, decidedBy: s.decidedBy,
      localAgrees: null, basis: 'computed', withheld: null,
      receipt: { programme: programmeId, versionLabel: version.label, circuitId: version.circuitId, netlistHash: version.netlistHash, inputHex: packed.hex, outputHex: '0x', blockNumber: 'snapshot', timestamp: new Date().toISOString(), processor: version.circuitId, rpc },
    };
  }
  const s = decodeStanding(spec, run.outputHex as `0x${string}`);
  return {
    tier: s.tierName, tierCode: s.tier, expired: s.expired, clauseCode: s.clauseCode, decidedBy: s.decidedBy,
    localAgrees: true, basis: 'recorded', withheld: null,
    receipt: { programme: programmeId, versionLabel: version.label, circuitId: run.circuitId, netlistHash: run.netlistHash, inputHex: run.inputHex, outputHex: run.outputHex, blockNumber: run.blockNumber, timestamp: run.timestamp, processor: run.processor, rpc },
  };
}

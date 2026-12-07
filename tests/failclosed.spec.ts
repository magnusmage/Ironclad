/**
 * Fail-closed + private behaviour: T-02 (member input never leaves the browser,
 * FR-03), T-09 (CHANGED), T-10 (UNVERIFIABLE on read failure), FR-06 opt-in
 * confirmation. The member standing is computed locally from the anchored
 * netlist; no Standing is ever produced from an unverified state (design §6).
 */
import { describe, it, expect } from 'vitest';
import { keccak256 } from 'viem';
import type { Hex } from 'viem';
import { verifyVersion } from '../src/integrity/verify';
import { hashOf, type ChainClient, type ReadResult } from '../src/chain/client';
import { checkLive, checkSnapshot, confirmOnChain, type RecordedRun } from '../src/check';
import { CATALOG } from '../src/terms/reference';
import { compile } from '../src/terms/compile';
import { parseNetlist, isNetlist } from '../src/tap02/parse';
import { evaluate, packBitsLE, inputBitsFromValue } from '../src/tap02/evaluator';
import { packInputs, unpackBitsLE } from '../src/terms/spec'; // hex-based unpack (matches checkLive)
import { bytesToHex } from 'viem';
import type { VersionView } from '../src/view/types';

const spec = CATALOG[0].versions[2].spec; // aurora v3
const c = compile(spec);
const RECORDED = keccak256(c.netlist);

function versionView(over: Partial<VersionView> = {}): VersionView {
  return {
    index: 2, label: 'v3', circuitId: '3', netlistHash: RECORDED, liveNetlistHash: RECORDED,
    integrity: 'UNCHANGED', effectiveFrom: '2026-10-01T00:00:00.000Z', publishedAt: '2026-11-25T00:00:00.000Z',
    gateCount: c.gateCount, netlistBytes: c.netlistBytes, nIn: c.nIn, nOut: c.nOut,
    bitLayout: { inputs: spec.bitLayout.inputs, outputs: spec.bitLayout.outputs }, clauses: spec.clauses,
    tiers: spec.tiers as any, expiry: spec.expiry, metadataURI: 'ironclad+meta://x',
    diffFromPrevious: null, supersededBy: null, specAvailable: true, ...over,
  };
}

/** A mock client with per-method overrides. */
function mockClient(over: Partial<Record<keyof ChainClient, any>>): ChainClient {
  const ok = <T>(value: T): ReadResult<T> => ({ ok: true, value, blockNumber: 123n });
  const base: ChainClient = {
    rpc: 'mock',
    pinBlock: async () => ok(123n),
    programmeCount: async () => ok(1),
    getProgramme: async () => ({ ok: false, reason: 'reverted', detail: 'n/a' }),
    getVersions: async () => ({ ok: false, reason: 'reverted', detail: 'n/a' }),
    readNetlist: async () => ok(c.netlist),
    circuitInfo: async () => ok({ nIn: c.nIn, nOut: c.nOut, nLatch: 0, nGates: c.gateCount }),
    evalCircuit: async () => ok('0x00' as Hex),
    readProcessorImpl: async () => ok('0x0000000000000000000000000000000000000000'),
    isCPU: async () => ok(true),
    tapeoutFee: async () => ok(1300000000000000n),
  };
  return { ...base, ...over } as ChainClient;
}

const member = { points: 4200, monthsSinceActivity: 7, qualifyingPurchase: true };

describe('T-09 CHANGED: live netlist hash != recorded', () => {
  it('verifyVersion reports CHANGED and withholds', () => {
    const tampered: ReadResult<Hex> = { ok: true, value: (c.netlist + '00') as Hex, blockNumber: 1n };
    const r = verifyVersion(RECORDED, tampered, hashOf);
    expect(r.state).toBe('CHANGED');
    expect(r.reason).toBeTruthy();
  });
  it('checkLive on a CHANGED version returns withheld with tier null', async () => {
    const client = mockClient({});
    const s = await checkLive(client, '0xproc', versionView({ integrity: 'CHANGED', integrityReason: 'x' }), spec, member, 'Aurora');
    expect(s.withheld?.state).toBe('CHANGED');
    expect(s.tier).toBeNull();
  });
});

describe('T-02 privacy (FR-03): the member check sends NO input to the chain', () => {
  it('checkLive never calls evalCircuit — points/dates never leave the browser', async () => {
    let evalCalled = false;
    const client = mockClient({ evalCircuit: async () => { evalCalled = true; return { ok: true, value: '0x00' as Hex, blockNumber: 1n }; } });
    const s = await checkLive(client, '0xproc', versionView(), spec, member, 'Aurora');
    expect(evalCalled).toBe(false);        // the input-carrying call was never made
    expect(s.basis).toBe('local');
    expect(s.tier).toBe('Gold');           // computed locally from the public netlist
  });
});

describe('T-10 UNVERIFIABLE: cannot read the public circuit', () => {
  it('verifyVersion is UNVERIFIABLE when the live read failed', () => {
    const r = verifyVersion(RECORDED, { ok: false, reason: 'rpc_unreachable', detail: 'timeout' }, hashOf);
    expect(r.state).toBe('UNVERIFIABLE');
  });
  it('checkLive withholds when the netlist read cannot be reached', async () => {
    const client = mockClient({ readNetlist: async () => ({ ok: false, reason: 'rpc_unreachable', detail: 'timeout' }) });
    const s = await checkLive(client, '0xproc', versionView(), spec, member, 'Aurora');
    expect(s.withheld?.state).toBe('UNVERIFIABLE');
    expect(s.tier).toBeNull();
  });
});

describe('T-09b CHANGED: the live circuit no longer matches its recorded hash', () => {
  it('checkLive withholds (CHANGED) when the netlist read returns different bytes', async () => {
    const client = mockClient({ readNetlist: async () => ({ ok: true, value: '0xdeadbeef' as Hex, blockNumber: 9n }) });
    const s = await checkLive(client, '0xproc', versionView(), spec, member, 'Aurora');
    expect(s.withheld?.state).toBe('CHANGED');
    expect(s.tier).toBeNull();
  });
});

describe('member check is local + not swayed by a lying eval; FR-06 confirm catches it', () => {
  const packed = packInputs(spec, member); if (!packed.ok) throw new Error('pack');
  const parsed = parseNetlist(c.netlist, { nIn: c.nIn, nOut: c.nOut, nLatch: 0, nGates: c.gateCount });
  if (!isNetlist(parsed)) throw new Error('parse');
  const bits = unpackBitsLE(packed.hex, c.nIn);
  const correct = bytesToHex(packBitsLE(evaluate(parsed, bits)));
  const wrong = bytesToHex(packBitsLE(evaluate(parsed, bits).map((b, i) => (i === 0 ? !b : b))));

  it('checkLive returns the correct local standing even if eval would lie', async () => {
    // eval returns a tampered output, but checkLive never consults it.
    const client = mockClient({ evalCircuit: async () => ({ ok: true, value: wrong, blockNumber: 1n }) });
    const s = await checkLive(client, '0xproc', versionView(), spec, member, 'Aurora');
    expect(s.withheld).toBeNull();
    expect(s.tier).toBe('Gold');           // from the anchored netlist, not from eval
    expect(s.basis).toBe('local');
    // T-16: receipt has all seven required fields
    expect(s.receipt).toBeTruthy();
    for (const f of ['circuitId', 'netlistHash', 'inputHex', 'outputHex', 'blockNumber', 'timestamp', 'processor'] as const) {
      expect(s.receipt![f]).toBeTruthy();
    }
  });

  it('confirmOnChain (opt-in, FR-06) flags a processor whose eval disagrees', async () => {
    const client = mockClient({ evalCircuit: async () => ({ ok: true, value: wrong, blockNumber: 1n }) });
    const r = await confirmOnChain(client, '0xproc', versionView(), spec, member);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.agrees).toBe(false);
  });

  it('confirmOnChain agrees when the processor eval matches the proven rule', async () => {
    const client = mockClient({ evalCircuit: async () => ({ ok: true, value: correct, blockNumber: 7n }) });
    const r = await confirmOnChain(client, '0xproc', versionView(), spec, member);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.agrees).toBe(true);
  });
});

describe('offline basis is labelled honestly (never passed off as a live read)', () => {
  const parsed = parseNetlist(c.netlist, { nIn: c.nIn, nOut: c.nOut, nLatch: 0, nGates: c.gateCount });
  if (!isNetlist(parsed)) throw new Error('parse');
  const packed = packInputs(spec, member); if (!packed.ok) throw new Error('pack');
  const correctHex = bytesToHex(packBitsLE(evaluate(parsed, unpackBitsLE(packed.hex, c.nIn))));
  const v = versionView();

  it("a recorded input is labelled basis 'recorded'", () => {
    const run: RecordedRun = {
      programmeId: 'aurora', versionIndex: 2, circuitId: '3', inputs: member, inputHex: packed.hex,
      outputHex: correctHex, blockNumber: '100', timestamp: '2026-11-01T00:00:00.000Z', netlistHash: RECORDED, processor: '0xproc',
    };
    const s = checkSnapshot([run], 'aurora', v, spec, member, 'mock');
    expect(s.basis).toBe('recorded');
    expect(s.withheld).toBeNull();
    expect(s.tier).toBe('Gold');
  });

  it("an un-recorded input is labelled basis 'computed', not implied live", () => {
    const s = checkSnapshot([], 'aurora', v, spec, member, 'mock');
    expect(s.basis).toBe('computed');
    expect(s.withheld).toBeNull(); // the proven rule still answers
    expect(s.tier).toBe('Gold');
  });
});

void inputBitsFromValue; // referenced for parity with the on-chain cross-check

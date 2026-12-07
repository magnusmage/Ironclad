/**
 * Terms compiler — TermsSpec -> NAND netlist (impl §6, AD-04, workbook §6.4).
 *
 * A minimal, dependency-free synthesiser for the declared tier-and-expiry spec
 * subset. We write this rather than taking TapeSynth as a dependency (workbook
 * C-04 fallback) because the bundle ships to DeWEB byte-for-byte and we want an
 * exhaustively verifiable, zero-dependency build; TapeSynth is credited as the
 * ecosystem alternative in docs.
 *
 * Output discipline, matching the verified format (docs/TAPEOUT_INTERFACE.md):
 *   - only NAND records (0x00 + uint24-BE A + uint24-BE B), v1 is combinational;
 *   - signal 0 = const 0, signal 1 = const 1, inputs at 2..(1+nIn);
 *   - every gate references only lower-numbered signals (pure feed-forward);
 *   - the circuit's outputs are forced to be the LAST nOut signals, in output
 *     bit order, and are never read by an internal gate ("outputs are the last
 *     elements", impl §3).
 *
 * The compiled truth table is proven against the spec's reference semantics over
 * the ENTIRE input space before anyone tapes it out (proveAgainstSpec, C-04),
 * and then against on-chain `eval` after tapeout (scripts/tapeout.ts, C-01/FR-06).
 */
import type { Hex } from 'viem';
import {
  type TermsSpec,
  type FieldInputs,
  FIELDS,
  field,
  outputField,
  nIn as specNIn,
  nOut as specNOut,
  inputBitBase,
  baseTier,
  evalSpecFields,
} from './spec';
import { parseNetlist, isNetlist } from '../tap02/parse';
import { evaluate } from '../tap02/evaluator';

const CONST0 = 0;
const CONST1 = 1;

/** Feed-forward NAND builder with constant folding. */
class Builder {
  readonly gates: { a: number; b: number; out: number }[] = [];
  private readonly base: number;
  constructor(readonly nIn: number) {
    this.base = 2 + nIn;
  }
  /** Signal index of global input bit i (LSB-first, field-major). */
  input(i: number): number {
    return 2 + i;
  }
  /** Emit a NAND unconditionally (used for output buffers). */
  rawNand(a: number, b: number): number {
    const out = this.base + this.gates.length;
    this.gates.push({ a, b, out });
    return out;
  }
  not(x: number): number {
    if (x === CONST0) return CONST1;
    if (x === CONST1) return CONST0;
    return this.rawNand(x, x);
  }
  nand(a: number, b: number): number {
    if (a === CONST0 || b === CONST0) return CONST1;
    if (a === CONST1 && b === CONST1) return CONST0;
    if (a === CONST1) return this.not(b);
    if (b === CONST1) return this.not(a);
    return this.rawNand(a, b);
  }
  and(a: number, b: number): number {
    if (a === CONST0 || b === CONST0) return CONST0;
    if (a === CONST1) return b;
    if (b === CONST1) return a;
    if (a === b) return a;
    return this.not(this.nand(a, b));
  }
  or(a: number, b: number): number {
    if (a === CONST1 || b === CONST1) return CONST1;
    if (a === CONST0) return b;
    if (b === CONST0) return a;
    if (a === b) return a;
    return this.nand(this.not(a), this.not(b));
  }
  mux(sel: number, ifTrue: number, ifFalse: number): number {
    if (sel === CONST1) return ifTrue;
    if (sel === CONST0) return ifFalse;
    return this.or(this.and(sel, ifTrue), this.and(this.not(sel), ifFalse));
  }
  /** Unsigned (value of `bits`, LSB-first) >= constant K. */
  geConst(bits: number[], K: number): number {
    const n = bits.length;
    if (K <= 0) return CONST1; // every unsigned value >= 0
    if (K >> n) return CONST0; // K needs a bit above this field: unreachable -> never >=
    let r = CONST1; // bits examined so far (MSB->) all equal to K's
    let gt = CONST0; // X strictly greater established at some higher bit
    for (let j = n - 1; j >= 0; j--) {
      const xj = bits[j];
      const kj = (K >> j) & 1;
      if (kj === 1) {
        // can't become greater here; equal requires xj = 1
        r = this.and(r, xj);
      } else {
        gt = this.or(gt, this.and(r, xj));
        r = this.and(r, this.not(xj));
      }
    }
    return this.or(gt, r); // >  OR  == (all bits equal)
  }
}

export interface CompileResult {
  netlist: Hex;
  nIn: number;
  nOut: number;
  gateCount: number;
  netlistBytes: number;
}

export function compile(spec: TermsSpec): CompileResult {
  const nIn = specNIn(spec);
  const nOut = specNOut(spec);
  const b = new Builder(nIn);

  const pf = field(spec, FIELDS.points);
  const mf = field(spec, FIELDS.months);

  const pointsBits: number[] = [];
  for (let i = 0; i < pf.bits; i++) pointsBits.push(b.input(inputBitBase(spec, FIELDS.points) + i));
  const monthsBits: number[] = [];
  for (let i = 0; i < mf.bits; i++) monthsBits.push(b.input(inputBitBase(spec, FIELDS.months) + i));
  const purchase = b.input(inputBitBase(spec, FIELDS.purchase));

  // expiry
  const expiryField = Math.floor(spec.expiry.months / mf.unit);
  const monthsExpired = b.geConst(monthsBits, expiryField);
  const expired = spec.expiry.resetOnQualifyingPurchase
    ? b.and(monthsExpired, b.not(purchase))
    : monthsExpired;
  const notExp = b.not(expired);

  // tier selection (priority: highest attained tier), thresholds ascending
  const tiersAsc = [...spec.tiers].sort((a, c) => a.minPoints - c.minPoints);
  const ge = tiersAsc.map((t) => b.geConst(pointsBits, Math.floor(t.minPoints / pf.unit)));
  // sel_i = ge_i AND NOT ge_{i+1}  (top tier: ge_top)
  const sel = tiersAsc.map((_, i) =>
    i === tiersAsc.length - 1 ? ge[i] : b.and(ge[i], b.not(ge[i + 1])),
  );

  const tierF = outputField(spec, 'tier');
  const base = baseTier(spec);

  // computed tier code bits, then override to base tier when expired
  const tierBits: number[] = [];
  for (let k = 0; k < tierF.bits; k++) {
    let bit: number = CONST0;
    tiersAsc.forEach((t, i) => {
      if ((t.code >> k) & 1) bit = b.or(bit, sel[i]);
    });
    const baseBit = (base.code >> k) & 1 ? CONST1 : CONST0;
    tierBits.push(b.mux(expired, baseBit, bit)); // expired -> base tier
  }

  // clause bits: exactly one outcome active
  const clauseF = outputField(spec, 'clause');
  const clauseNum = (code: string): number => parseInt(code.replace(/^C/i, ''), 10) || 0;
  const outcomes: { gate: number; num: number }[] = [
    { gate: expired, num: clauseNum(spec.expiry.clause) },
    ...tiersAsc.map((t, i) => ({ gate: b.and(sel[i], notExp), num: clauseNum(t.clause) })),
  ];
  const clauseBits: number[] = [];
  for (let k = 0; k < clauseF.bits; k++) {
    let bit: number = CONST0;
    for (const o of outcomes) if ((o.num >> k) & 1) bit = b.or(bit, o.gate);
    clauseBits.push(bit);
  }

  // assemble output drivers in global output-bit order (field-major, LSB-first)
  const drivers: number[] = [];
  for (const f of spec.bitLayout.outputs) {
    if (f.name === 'tier') drivers.push(...tierBits);
    else if (f.name === 'expired') drivers.push(expired);
    else if (f.name === 'clause') drivers.push(...clauseBits);
    else throw new Error(`unknown output field ${f.name}`);
  }
  if (drivers.length !== nOut) throw new Error(`driver/nOut mismatch ${drivers.length} != ${nOut}`);

  // force outputs to be the LAST nOut signals via two-stage buffers
  const firstStage = drivers.map((d) => b.rawNand(d, d)); // NOT d
  for (const f of firstStage) b.rawNand(f, f); // NOT NOT d = d  -> last nOut signals

  const netlist = serialize(b.gates);
  return {
    netlist,
    nIn,
    nOut,
    gateCount: b.gates.length,
    netlistBytes: (netlist.length - 2) / 2,
  };
}

function serialize(gates: { a: number; b: number }[]): Hex {
  const u24 = (v: number) =>
    ((v >> 16) & 0xff).toString(16).padStart(2, '0') +
    ((v >> 8) & 0xff).toString(16).padStart(2, '0') +
    (v & 0xff).toString(16).padStart(2, '0');
  let s = '0x';
  for (const g of gates) s += '00' + u24(g.a) + u24(g.b);
  return s as Hex;
}

// ---- exhaustive proof against the spec (C-04) ----------------------------

export type ProofResult =
  | { ok: true; casesChecked: number; gateCount: number; nIn: number; nOut: number }
  | {
      ok: false;
      counterexample: FieldInputs;
      expected: { tier: number; expired: boolean; clauseCode: string };
      got: { tier: number; expired: boolean; clause: number };
    };

/**
 * Compile, round-trip through the real parser, then evaluate EVERY input and
 * compare to the spec's reference semantics. Re-parsing proves the wire format
 * is well-formed; enumerating the whole space is what C-04 requires.
 */
export function proveAgainstSpec(spec: TermsSpec): ProofResult {
  const c = compile(spec);
  const info = { nIn: c.nIn, nOut: c.nOut, nLatch: 0, nGates: c.gateCount };
  const parsed = parseNetlist(c.netlist, info);
  if (!isNetlist(parsed)) {
    throw new Error(`compiled netlist failed to parse: ${(parsed as any).detail}`);
  }

  const pf = field(spec, FIELDS.points);
  const mf = field(spec, FIELDS.months);
  const qf = field(spec, FIELDS.purchase);
  const pMax = 1 << pf.bits;
  const mMax = 1 << mf.bits;
  const qMax = 1 << qf.bits;

  const basePoints = inputBitBase(spec, FIELDS.points);
  const baseMonths = inputBitBase(spec, FIELDS.months);
  const basePurchase = inputBitBase(spec, FIELDS.purchase);

  const clauseNum = (code: string) => parseInt(code.replace(/^C/i, ''), 10) || 0;
  let checked = 0;

  for (let p = 0; p < pMax; p++) {
    for (let m = 0; m < mMax; m++) {
      for (let q = 0; q < qMax; q++) {
        const inputBits = new Array<boolean>(spec && specNIn(spec)).fill(false);
        for (let i = 0; i < pf.bits; i++) inputBits[basePoints + i] = ((p >> i) & 1) === 1;
        for (let i = 0; i < mf.bits; i++) inputBits[baseMonths + i] = ((m >> i) & 1) === 1;
        for (let i = 0; i < qf.bits; i++) inputBits[basePurchase + i] = ((q >> i) & 1) === 1;

        const outBits = evaluate(parsed, inputBits);
        const got = readOutputs(spec, outBits);
        const exp = evalSpecFields(spec, { points: p, months: m, purchase: q });

        if (got.tier !== exp.tier || got.expired !== exp.expired || got.clause !== clauseNum(exp.clauseCode)) {
          return { ok: false, counterexample: { points: p, months: m, purchase: q }, expected: exp, got };
        }
        checked++;
      }
    }
  }
  return { ok: true, casesChecked: checked, gateCount: c.gateCount, nIn: c.nIn, nOut: c.nOut };
}

export function readOutputs(spec: TermsSpec, bits: boolean[]): { tier: number; expired: boolean; clause: number } {
  let base = 0;
  let tier = 0;
  let expired = false;
  let clause = 0;
  for (const f of spec.bitLayout.outputs) {
    let v = 0;
    for (let i = 0; i < f.bits; i++) if (bits[base + i]) v |= 1 << i;
    base += f.bits;
    if (f.name === 'tier') tier = v;
    else if (f.name === 'expired') expired = v === 1;
    else if (f.name === 'clause') clause = v;
  }
  return { tier, expired, clause };
}

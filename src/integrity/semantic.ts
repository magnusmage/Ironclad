/**
 * integrity/semantic.ts — SEMANTIC anchoring (the app-tape-out trust rule).
 *
 * Byte-exact anchoring (keccak256 of our compiler's netlist == the recorded hash)
 * holds when WE tape out our own netlist (the fork rehearsal). But a circuit taped
 * out through the TapeOut app is re-synthesised: same logic, DIFFERENT bytes and
 * gate count. For that case a version is trusted when the ON-CHAIN netlist computes
 * the SAME standing as the published spec over the circuit's ENTIRE input space —
 * a stronger, behaviour-level proof than a byte hash, and exactly what makes the
 * member self-check (which packs per the spec's bit layout and evaluates the
 * on-chain netlist) valid: equivalence here proves the on-chain circuit uses the
 * spec's input/output bit layout AND decides every case as the spec says.
 */
import {
  type TermsSpec,
  FIELDS,
  field,
  inputBitBase,
  nIn as specNIn,
  nOut as specNOut,
  evalSpecFields,
} from '../terms/spec';
import { readOutputs } from '../terms/compile';
import { parseNetlist, isNetlist, type Netlist } from '../tap02/parse';
import { evaluate } from '../tap02/evaluator';
import type { Hex } from 'viem';

const clauseNum = (code: string) => parseInt(code.replace(/^C/i, ''), 10) || 0;

export type SemanticResult =
  | { ok: true; casesChecked: number; nIn: number; nOut: number }
  | { ok: false; casesChecked: number; reason: string; counterexample?: { points: number; months: number; purchase: number } };

/**
 * Does `parsed` (an already-parsed on-chain netlist) decide every input exactly as
 * `spec` says? Enumerates the full points × months × purchase space. The netlist's
 * input/output widths must match the spec's bit layout, so a reordered or
 * differently-shaped circuit fails here rather than being silently accepted.
 */
export function implementsSpec(spec: TermsSpec, parsed: Netlist): SemanticResult {
  const wantIn = specNIn(spec);
  const wantOut = specNOut(spec);
  if (parsed.nIn !== wantIn) return { ok: false, casesChecked: 0, reason: `input width ${parsed.nIn} != spec ${wantIn}` };
  if (parsed.nOut !== wantOut) return { ok: false, casesChecked: 0, reason: `output width ${parsed.nOut} != spec ${wantOut}` };

  const pf = field(spec, FIELDS.points);
  const mf = field(spec, FIELDS.months);
  const qf = field(spec, FIELDS.purchase);
  const pMax = 1 << pf.bits;
  const mMax = 1 << mf.bits;
  const qMax = 1 << qf.bits;
  const basePoints = inputBitBase(spec, FIELDS.points);
  const baseMonths = inputBitBase(spec, FIELDS.months);
  const basePurchase = inputBitBase(spec, FIELDS.purchase);

  let checked = 0;
  for (let p = 0; p < pMax; p++) {
    for (let m = 0; m < mMax; m++) {
      for (let q = 0; q < qMax; q++) {
        const inputBits = new Array<boolean>(wantIn).fill(false);
        for (let i = 0; i < pf.bits; i++) inputBits[basePoints + i] = ((p >> i) & 1) === 1;
        for (let i = 0; i < mf.bits; i++) inputBits[baseMonths + i] = ((m >> i) & 1) === 1;
        for (let i = 0; i < qf.bits; i++) inputBits[basePurchase + i] = ((q >> i) & 1) === 1;

        const got = readOutputs(spec, evaluate(parsed, inputBits));
        const exp = evalSpecFields(spec, { points: p, months: m, purchase: q });
        if (got.tier !== exp.tier || got.expired !== exp.expired || got.clause !== clauseNum(exp.clauseCode)) {
          return { ok: false, casesChecked: checked, reason: 'standing mismatch', counterexample: { points: p, months: m, purchase: q } };
        }
        checked++;
      }
    }
  }
  return { ok: true, casesChecked: checked, nIn: wantIn, nOut: wantOut };
}

/** Parse a raw on-chain netlist with its on-chain circuitInfo, then check it
 *  implements the spec. Returns ok:false (never throws) on a malformed netlist. */
export function implementsSpecHex(
  spec: TermsSpec,
  netlist: Hex,
  info: { nIn: number; nOut: number; nGates: number },
): SemanticResult {
  let parsed;
  try {
    parsed = parseNetlist(netlist, { nIn: info.nIn, nOut: info.nOut, nLatch: 0, nGates: info.nGates });
  } catch (e) {
    return { ok: false, casesChecked: 0, reason: `netlist parse threw: ${e instanceof Error ? e.message : e}` };
  }
  if (!isNetlist(parsed)) return { ok: false, casesChecked: 0, reason: 'netlist malformed' };
  return implementsSpec(spec, parsed);
}

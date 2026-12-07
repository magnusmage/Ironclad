/**
 * BLIF faithfulness. The mainnet tape-out imports deployments/blif/*.blif into the
 * TapeOut app, which re-synthesises them. If the exported BLIF didn't encode the
 * exact rule, the whole route would publish a wrong circuit. This test evaluates
 * the exported BLIF itself (a tiny interpreter for the dialect we emit) over the
 * FULL input space and asserts it decides every case exactly as the spec — so what
 * the operator hands the app is provably the right logic, with the right I/O order.
 */
import { describe, it, expect } from 'vitest';
import { CATALOG } from '../src/terms/reference';
import { compile, readOutputs } from '../src/terms/compile';
import { netlistToBlif } from '../src/tap02/blif';
import {
  FIELDS, field, inputBitBase, nIn as specNIn, evalSpecFields, type TermsSpec,
} from '../src/terms/spec';

const clauseNum = (code: string) => parseInt(code.replace(/^C/i, ''), 10) || 0;

/** Compile the BLIF dialect we emit into a fast index-based evaluator. */
function compileBlif(text: string) {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  let inputs: string[] = [];
  let outputs: string[] = [];
  const blocks: { inNames: string[]; outName: string; rows: string[] }[] = [];
  let cur: { inNames: string[]; outName: string; rows: string[] } | null = null;
  for (const l of lines) {
    if (l.startsWith('.model')) continue;
    if (l.startsWith('.inputs')) { inputs = l.split(/\s+/).slice(1); continue; }
    if (l.startsWith('.outputs')) { outputs = l.split(/\s+/).slice(1); continue; }
    if (l.startsWith('.names')) {
      const args = l.split(/\s+/).slice(1);
      cur = { inNames: args.slice(0, -1), outName: args[args.length - 1], rows: [] };
      blocks.push(cur);
      continue;
    }
    if (l.startsWith('.end')) { cur = null; continue; }
    if (cur) { const t = l.split(/\s+/); cur.rows.push(t.length >= 2 ? t[0] : ''); }
  }

  const idx = new Map<string, number>();
  inputs.forEach((n) => idx.set(n, idx.size));
  const getIdx = (n: string) => { if (!idx.has(n)) idx.set(n, idx.size); return idx.get(n)!; };
  const compiled = blocks.map((b) => ({
    inIdx: b.inNames.map(getIdx),
    outIdx: getIdx(b.outName),
    rows: b.rows.map((r) => [...r] as ('0' | '1' | '-')[]),
  }));
  const outIdx = outputs.map((o) => idx.get(o)!);
  const numNets = idx.size;

  return function evalBlif(inBits: boolean[]): boolean[] {
    const val = new Uint8Array(numNets);
    for (let i = 0; i < inputs.length; i++) val[i] = inBits[i] ? 1 : 0;
    for (const b of compiled) {
      const on = b.rows.some((row) => row.every((c, i) => c === '-' || (c === '1' ? val[b.inIdx[i]] === 1 : val[b.inIdx[i]] === 0)));
      val[b.outIdx] = on ? 1 : 0;
    }
    return outIdx.map((o) => val[o] === 1);
  };
}

function checkFullSpace(spec: TermsSpec): { checked: number } {
  const c = compile(spec);
  const evalBlif = compileBlif(netlistToBlif('m', c.netlist, c.nIn, c.nOut, c.gateCount));
  const pf = field(spec, FIELDS.points), mf = field(spec, FIELDS.months), qf = field(spec, FIELDS.purchase);
  const basePoints = inputBitBase(spec, FIELDS.points), baseMonths = inputBitBase(spec, FIELDS.months), basePurchase = inputBitBase(spec, FIELDS.purchase);
  let checked = 0;
  for (let p = 0; p < 1 << pf.bits; p++) {
    for (let m = 0; m < 1 << mf.bits; m++) {
      for (let q = 0; q < 1 << qf.bits; q++) {
        const inBits = new Array<boolean>(specNIn(spec)).fill(false);
        for (let i = 0; i < pf.bits; i++) inBits[basePoints + i] = ((p >> i) & 1) === 1;
        for (let i = 0; i < mf.bits; i++) inBits[baseMonths + i] = ((m >> i) & 1) === 1;
        for (let i = 0; i < qf.bits; i++) inBits[basePurchase + i] = ((q >> i) & 1) === 1;
        const got = readOutputs(spec, evalBlif(inBits));
        const exp = evalSpecFields(spec, { points: p, months: m, purchase: q });
        if (got.tier !== exp.tier || got.expired !== exp.expired || got.clause !== clauseNum(exp.clauseCode)) {
          throw new Error(`BLIF mismatch at points=${p} months=${m} purchase=${q}: got ${JSON.stringify(got)} vs spec tier=${exp.tier} expired=${exp.expired} clause=${clauseNum(exp.clauseCode)}`);
        }
        checked++;
      }
    }
  }
  return { checked };
}

describe('exported BLIF is logically faithful to the spec (full input space)', () => {
  for (const prog of CATALOG) {
    for (const v of prog.versions) {
      it(`${prog.id}/${v.label}`, () => {
        const { checked } = checkFullSpace(v.spec);
        expect(checked).toBe(2 ** specNIn(v.spec));
      }, 30000);
    }
  }
});

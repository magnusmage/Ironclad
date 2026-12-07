/**
 * TAP-02 parser bounds (AD-05). A combinational netlist is feed-forward: every
 * operand must reference an already-existing signal. A forward/self reference, an
 * out-of-range index, or a truncated/unknown record is rejected — never parsed
 * into a Netlist that would make `evaluate` read an undefined signal.
 */
import { describe, it, expect } from 'vitest';
import type { Hex } from 'viem';
import { parseNetlist, isNetlist } from '../src/tap02/parse';
import { compile } from '../src/terms/compile';
import { CATALOG } from '../src/terms/reference';

const info = { nIn: 2, nOut: 1, nLatch: 0, nGates: 1 };
// one NAND record: 0x00 | A:uint24-BE | B:uint24-BE. Signals 0/1 const, 2/3 inputs,
// this gate's output is signal 4, so valid operands are < 4.
const rec = (a: number, b: number): Hex =>
  (`0x00${a.toString(16).padStart(6, '0')}${b.toString(16).padStart(6, '0')}`) as Hex;

describe('parser feed-forward bounds', () => {
  it('accepts operands that reference earlier signals', () => {
    const r = parseNetlist(rec(2, 3), info);
    expect(isNetlist(r)).toBe(true);
  });

  it('rejects a self reference (operand == own output index)', () => {
    const r = parseNetlist(rec(4, 3), info);
    expect(isNetlist(r)).toBe(false);
    expect((r as { error: string }).error).toBe('malformed');
  });

  it('rejects a forward reference (operand > own output index)', () => {
    const r = parseNetlist(rec(3, 9), info);
    expect(isNetlist(r)).toBe(false);
    expect((r as { error: string }).error).toBe('malformed');
  });

  it('still accepts every genuine compiled rule (no false positives)', () => {
    for (const p of CATALOG) {
      for (const v of p.versions) {
        const c = compile(v.spec);
        const r = parseNetlist(c.netlist as Hex, { nIn: c.nIn, nOut: c.nOut, nLatch: 0, nGates: c.gateCount });
        expect(isNetlist(r)).toBe(true);
      }
    }
  });
});

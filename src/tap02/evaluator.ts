/**
 * Local TAP-02 evaluator (workbook C-01, FR-06; impl §6).
 *
 * Evaluates a parsed combinational netlist in pure TypeScript, so a member's
 * standing can be shown instantly and cross-checked against on-chain `eval`.
 * The chain is always authoritative; this must AGREE with it bit-for-bit over a
 * circuit's full input space (test: scripts/crosscheck-c01.ts, T-05).
 */
import type { Netlist } from './parse';

/** Evaluate the netlist for one input assignment. inputBits[i] -> signal 2+i. */
export function evaluate(nl: Netlist, inputBits: boolean[]): boolean[] {
  const s = new Array<boolean>(nl.totalSignals);
  s[0] = false; // constant 0
  s[1] = true; // constant 1
  for (let i = 0; i < nl.nIn; i++) s[2 + i] = inputBits[i] ?? false;

  for (const g of nl.elements) {
    // NAND
    s[g.out] = !(s[g.a] && s[g.b]);
  }

  // Outputs are the last nOut signals, lowest signal index = output bit 0.
  const out: boolean[] = [];
  for (let i = nl.totalSignals - nl.nOut; i < nl.totalSignals; i++) out.push(s[i]);
  return out;
}

/** Pack bits LSB-first into bytes (bit i -> byte[i>>3] bit (i&7)). */
export function packBitsLE(bits: boolean[]): Uint8Array {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  bits.forEach((bit, i) => {
    if (bit) out[i >> 3] |= 1 << (i & 7);
  });
  return out;
}

/** Unpack `n` bits LSB-first from bytes. */
export function unpackBitsLE(bytes: Uint8Array, n: number): boolean[] {
  const bits: boolean[] = [];
  for (let i = 0; i < n; i++) bits.push(((bytes[i >> 3] >> (i & 7)) & 1) === 1);
  return bits;
}

/** The nIn input bits for integer value v, LSB-first (bit 0 = signal 2). */
export function inputBitsFromValue(v: number, nIn: number): boolean[] {
  const bits: boolean[] = [];
  for (let i = 0; i < nIn; i++) bits.push(((v >> i) & 1) === 1);
  return bits;
}

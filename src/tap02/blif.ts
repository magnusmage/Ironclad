/**
 * tap02/blif.ts — render a TAP-02 NAND netlist as standard BLIF.
 *
 * Used to hand our compiled circuits to the TapeOut app's "Import BLIF netlist"
 * (the mainnet tape-out path). The logic is exactly the compiled circuit; inputs
 * and outputs are named and ORDERED to match the spec's bit layout (in00 = input
 * bit 0 = signal 2, …; out0 = output bit 0 = the first of the last nOut signals),
 * so the app's re-synthesis lands on the same I/O mapping and Ironclad's semantic
 * check (src/integrity/semantic.ts) passes. Names are zero-padded so declaration
 * order and lexical order agree, whichever the importer relies on.
 */
import type { Hex } from 'viem';
import { parseNetlist, isNetlist } from './parse';

const pad2 = (n: number) => String(n).padStart(2, '0');

/** BLIF net name for a TAP-02 signal index (0/1 = constants, 2..1+nIn = inputs). */
export function netName(idx: number, nIn: number): string {
  if (idx === 0) return 'n0';
  if (idx === 1) return 'n1';
  if (idx < 2 + nIn) return `in${pad2(idx - 2)}`;
  return `s${idx}`;
}

export function netlistToBlif(model: string, netlist: Hex, nIn: number, nOut: number, nGates: number): string {
  const parsed = parseNetlist(netlist, { nIn, nOut, nLatch: 0, nGates });
  if (!isNetlist(parsed)) throw new Error(`${model}: netlist failed to parse`);

  const lines: string[] = [];
  lines.push(`.model ${model}`);
  lines.push(`.inputs ${Array.from({ length: nIn }, (_, i) => `in${pad2(i)}`).join(' ')}`);
  lines.push(`.outputs ${Array.from({ length: nOut }, (_, k) => `out${k}`).join(' ')}`);

  // Constant nets only if referenced: n0 = constant 0 (empty cover); n1 = constant 1.
  if (parsed.elements.some((g) => g.a === 0 || g.b === 0)) lines.push('.names n0');
  if (parsed.elements.some((g) => g.a === 1 || g.b === 1)) lines.push('.names n1', '1');

  // Each NAND gate: y = 1 unless both inputs are 1.
  for (const g of parsed.elements) {
    lines.push(`.names ${netName(g.a, nIn)} ${netName(g.b, nIn)} s${g.out}`, '0- 1', '-0 1');
  }

  // The last nOut signals are the outputs (bit 0 = lowest). Buffer to named outputs.
  const firstOut = parsed.totalSignals - nOut;
  for (let k = 0; k < nOut; k++) {
    lines.push(`.names ${netName(firstOut + k, nIn)} out${k}`, '1 1');
  }

  lines.push('.end', '');
  return lines.join('\n');
}

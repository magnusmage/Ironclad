/**
 * TAP-02 netlist parser (workbook C-01; impl §3).
 *
 * Format VERIFIED live against X Layer circuits 1/2/3/10 (combinational) and
 * 24 (has LATCHes) — see docs/TAPEOUT_INTERFACE.md. A netlist is a byte string
 * of element records:
 *   NAND  : 0x00  A:uint24-BE  B:uint24-BE          (7 bytes)
 *   LATCH : 0x01  <4 bytes total>                   (sequential; v1 does NOT use)
 * Signals: 0 and 1 are constants; inputs are signals 2..(1+nIn); each element
 * appends its output at the next signal index; the last nOut signals are the
 * circuit's outputs. circuitInfo(id) returns (nIn, nOut, nLatch, nGates).
 *
 * Ironclad v1 rules are combinational (nLatch === 0), so only NAND is parsed
 * here; a LATCH/REF opcode throws loudly rather than guessing (AD-05).
 */
import { hexToBytes, type Hex } from 'viem';

export interface CircuitInfo {
  nIn: number;
  nOut: number;
  nLatch: number;
  nGates: number;
}

export interface Gate {
  op: 'NAND';
  a: number; // operand A signal index
  b: number; // operand B signal index
  out: number; // signal index this gate's output occupies
}

export interface Netlist extends CircuitInfo {
  elements: Gate[];
  totalSignals: number;
}

export type ParseResult = Netlist | { error: 'malformed' | 'unsupported'; at: number; detail: string };

export function parseNetlist(hex: Hex, info: CircuitInfo): ParseResult {
  if (info.nLatch !== 0) {
    return { error: 'unsupported', at: 0, detail: `nLatch=${info.nLatch}: sequential circuits (LATCH) are out of scope for combinational v1` };
  }
  const bytes = hexToBytes(hex);
  const elements: Gate[] = [];
  let off = 0;
  let sig = 2 + info.nIn; // first appended output signal

  while (off < bytes.length) {
    const op = bytes[off];
    if (op === 0x00) {
      if (off + 7 > bytes.length) {
        return { error: 'malformed', at: off, detail: 'truncated NAND record' };
      }
      const a = (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3];
      const b = (bytes[off + 4] << 16) | (bytes[off + 5] << 8) | bytes[off + 6];
      // Feed-forward invariant (AD-05): a combinational netlist may only
      // reference signals that already exist — constants/inputs or an EARLIER
      // gate's output (index < this gate's own output `sig`). A forward or self
      // reference is malformed; rejecting it here keeps `evaluate` from indexing
      // an undefined signal (which would silently read as a deterministic-but-
      // garbage output instead of being caught).
      if (a >= sig || b >= sig) {
        return { error: 'malformed', at: off, detail: `operand out of range at gate ${sig}: a=${a}, b=${b}, must be < ${sig} (feed-forward)` };
      }
      elements.push({ op: 'NAND', a, b, out: sig });
      off += 7;
      sig += 1;
    } else {
      return { error: 'unsupported', at: off, detail: `opcode 0x${op.toString(16).padStart(2, '0')} (only NAND/0x00 is supported in v1)` };
    }
  }

  if (elements.length !== info.nGates) {
    return { error: 'malformed', at: off, detail: `parsed ${elements.length} gates, circuitInfo says ${info.nGates}` };
  }

  return { ...info, elements, totalSignals: 2 + info.nIn + elements.length };
}

export function isNetlist(r: ParseResult): r is Netlist {
  return (r as Netlist).elements !== undefined;
}

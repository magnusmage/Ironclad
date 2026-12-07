/**
 * Terms spec — the operator's declared rule, the source of truth (impl §6, AD-04).
 *
 * A TermsSpec is a small declarative description of a loyalty tier-and-expiry
 * policy: field widths, thresholds, expiry window and clause text. From it we
 * derive three things that MUST agree with each other and with the chain:
 *   1. the declared bit layout, published in the version metadata (FR-08);
 *   2. the reference semantics `evalSpec` — the intended truth table;
 *   3. the compiled NAND netlist (terms/compile.ts), proven against (2) over the
 *      full input space (C-04) and against on-chain `eval` after tapeout (C-01/FR-06).
 *
 * The reference semantics operate in FIELD space (the quantised integers the
 * circuit actually sees), so quantisation can never silently diverge the three.
 * Member-facing packing floors real values onto that grid and range-checks them.
 */

/** One packed field in the circuit's input or output byte string. */
export interface FieldSpec {
  name: string;
  label: string;
  bits: number;
  /** Real-world units per least-significant bit (e.g. 10 points per LSB). */
  unit: number;
  /** Inclusive real-world domain, declared and shown to the member. */
  min: number;
  max: number;
}

export interface TierSpec {
  /** Tier code as it appears in the output `tier` field (0,1,2,…). */
  code: number;
  name: string;
  /** Minimum real-world points to attain this tier. */
  minPoints: number;
  clause: string; // clause code that grants this tier, e.g. "C1"
}

export interface ExpirySpec {
  months: number; // points lapse after this many months of inactivity
  resetOnQualifyingPurchase: boolean;
  clause: string; // clause code for the expiry rule, e.g. "C4"
}

export interface TermsSpec {
  version: 1;
  /** Programme-local label for this rule version, e.g. "v1". */
  label: string;
  bitLayout: { inputs: FieldSpec[]; outputs: FieldSpec[] };
  tiers: TierSpec[]; // ascending by minPoints; first is the base tier (minPoints 0)
  expiry: ExpirySpec;
  clauses: Record<string, string>; // clauseCode -> published text
}

/** What a member enters. Real-world units, not field units. */
export interface MemberInputs {
  points: number;
  monthsSinceActivity: number;
  qualifyingPurchase: boolean;
}

/** The circuit's output for one member. */
export interface Standing {
  tier: number | null; // tier code; null when withheld
  tierName: string | null;
  expired: boolean | null;
  clauseCode: string | null;
  decidedBy: string | null; // resolved clause text
}

// ---- field helpers -------------------------------------------------------

export const FIELDS = {
  points: 'points',
  months: 'monthsSinceActivity',
  purchase: 'qualifyingPurchase',
} as const;

export function field(spec: TermsSpec, name: string): FieldSpec {
  const f = spec.bitLayout.inputs.find((x) => x.name === name);
  if (!f) throw new Error(`no input field "${name}" in spec ${spec.label}`);
  return f;
}

export function outputField(spec: TermsSpec, name: string): FieldSpec {
  const f = spec.bitLayout.outputs.find((x) => x.name === name);
  if (!f) throw new Error(`no output field "${name}" in spec ${spec.label}`);
  return f;
}

export const nIn = (spec: TermsSpec): number =>
  spec.bitLayout.inputs.reduce((s, f) => s + f.bits, 0);
export const nOut = (spec: TermsSpec): number =>
  spec.bitLayout.outputs.reduce((s, f) => s + f.bits, 0);

/** Global input bit index (0-based, LSB-first, field-major) of a field's bit. */
export function inputBitBase(spec: TermsSpec, name: string): number {
  let base = 0;
  for (const f of spec.bitLayout.inputs) {
    if (f.name === name) return base;
    base += f.bits;
  }
  throw new Error(`no input field "${name}"`);
}

/** Convert a real value to its floored field value, or report out-of-range. */
export function toField(f: FieldSpec, real: number): number | { error: string } {
  if (!Number.isFinite(real) || real < f.min || real > f.max) {
    return { error: `${f.label} must be between ${f.min} and ${f.max} ${f.unit > 1 ? `(in steps of ${f.unit})` : ''}`.trim() };
  }
  const v = Math.floor(real / f.unit);
  const maxField = (1 << f.bits) - 1;
  return Math.min(v, maxField);
}

// ---- reference semantics (field space) -----------------------------------

/** Field-space member representation the circuit actually evaluates. */
export interface FieldInputs {
  points: number; // field units
  months: number; // field units
  purchase: number; // 0 | 1
}

/**
 * The intended truth table, in field space. This is the spec's authoritative
 * meaning; the compiled circuit is proven to match it exhaustively (C-04).
 */
export function evalSpecFields(spec: TermsSpec, fi: FieldInputs): {
  tier: number;
  expired: boolean;
  clauseCode: string;
} {
  const pf = field(spec, FIELDS.points);
  const mf = field(spec, FIELDS.months);

  // thresholds in field units (thresholds are declared as multiples of unit)
  const tiersDesc = [...spec.tiers].sort((a, b) => b.minPoints - a.minPoints);
  const expiryField = Math.floor(spec.expiry.months / mf.unit);

  const monthsExpired = fi.months >= expiryField;
  const expired =
    monthsExpired && !(spec.expiry.resetOnQualifyingPurchase && fi.purchase === 1);

  if (expired) {
    const base = baseTier(spec);
    return { tier: base.code, expired: true, clauseCode: spec.expiry.clause };
  }

  for (const t of tiersDesc) {
    const thr = Math.floor(t.minPoints / pf.unit);
    if (fi.points >= thr) {
      return { tier: t.code, expired: false, clauseCode: t.clause };
    }
  }
  const base = baseTier(spec);
  return { tier: base.code, expired: false, clauseCode: base.clause };
}

export function baseTier(spec: TermsSpec): TierSpec {
  return [...spec.tiers].sort((a, b) => a.minPoints - b.minPoints)[0];
}

export function tierName(spec: TermsSpec, code: number): string | null {
  return spec.tiers.find((t) => t.code === code)?.name ?? null;
}

// ---- member-facing packing / decoding ------------------------------------

/** Pack member inputs LSB-first, field-major, into a byte string. */
export function packInputs(
  spec: TermsSpec,
  m: MemberInputs,
): { ok: true; hex: `0x${string}`; fields: FieldInputs } | { ok: false; field: string; detail: string } {
  const pf = field(spec, FIELDS.points);
  const mf = field(spec, FIELDS.months);
  const qf = field(spec, FIELDS.purchase);

  const pv = toField(pf, m.points);
  if (typeof pv !== 'number') return { ok: false, field: pf.name, detail: pv.error };
  const mv = toField(mf, m.monthsSinceActivity);
  if (typeof mv !== 'number') return { ok: false, field: mf.name, detail: mv.error };
  const qv = m.qualifyingPurchase ? 1 : 0;
  void qf;

  const fields: FieldInputs = { points: pv, months: mv, purchase: qv };
  const bits: boolean[] = [];
  const push = (val: number, width: number) => {
    for (let i = 0; i < width; i++) bits.push(((val >> i) & 1) === 1);
  };
  // field-major, in declared input order
  for (const f of spec.bitLayout.inputs) {
    if (f.name === FIELDS.points) push(pv, f.bits);
    else if (f.name === FIELDS.months) push(mv, f.bits);
    else if (f.name === FIELDS.purchase) push(qv, f.bits);
    else throw new Error(`unknown input field ${f.name}`);
  }
  return { ok: true, hex: packBitsLE(bits), fields };
}

/** Decode the circuit's packed output byte string into a Standing. */
export function decodeStanding(spec: TermsSpec, outputHex: `0x${string}`): Standing {
  const total = nOut(spec);
  const bits = unpackBitsLE(outputHex, total);
  let base = 0;
  const read = (f: FieldSpec): number => {
    let v = 0;
    for (let i = 0; i < f.bits; i++) if (bits[base + i]) v |= 1 << i;
    base += f.bits;
    return v;
  };
  let tier = 0;
  let expired = false;
  let clause = 0;
  for (const f of spec.bitLayout.outputs) {
    if (f.name === 'tier') tier = read(f);
    else if (f.name === 'expired') expired = read(f) === 1;
    else if (f.name === 'clause') clause = read(f);
    else read(f);
  }
  const clauseCode = `C${clause}`;
  return {
    tier,
    tierName: tierName(spec, tier),
    expired,
    clauseCode,
    decidedBy: spec.clauses[clauseCode] ?? null,
  };
}

/** Standing straight from the reference semantics (local, no chain). */
export function standingFromFields(spec: TermsSpec, fi: FieldInputs): Standing {
  const r = evalSpecFields(spec, fi);
  return {
    tier: r.tier,
    tierName: tierName(spec, r.tier),
    expired: r.expired,
    clauseCode: r.clauseCode,
    decidedBy: spec.clauses[r.clauseCode] ?? null,
  };
}

// ---- bit packing (LSB-first; matches tap02/evaluator.ts) ------------------

export function packBitsLE(bits: boolean[]): `0x${string}` {
  const out = new Uint8Array(Math.ceil(bits.length / 8) || 0);
  bits.forEach((bit, i) => {
    if (bit) out[i >> 3] |= 1 << (i & 7);
  });
  let s = '0x';
  for (const b of out) s += b.toString(16).padStart(2, '0');
  return s as `0x${string}`;
}

export function unpackBitsLE(hex: `0x${string}`, n: number): boolean[] {
  const bytes = hexBytes(hex);
  const bits: boolean[] = [];
  for (let i = 0; i < n; i++) bits.push((((bytes[i >> 3] ?? 0) >> (i & 7)) & 1) === 1);
  return bits;
}

function hexBytes(hex: `0x${string}`): Uint8Array {
  const h = hex.slice(2);
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

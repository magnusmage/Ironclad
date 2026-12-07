/**
 * Version diff (FR-09, workbook §6.4, DR-02). Names each changed threshold with
 * its old and new value, threshold by threshold, so a rule change reads as a
 * dated, provable diff rather than a silent page edit.
 */
import type { TermsSpec } from './spec';

export interface DiffEntry {
  field: string;
  label: string;
  before: string | number | null;
  after: string | number | null;
  kind: 'changed' | 'added' | 'removed';
  clauseBefore?: string;
  clauseAfter?: string;
}

export function diff(a: TermsSpec, b: TermsSpec): DiffEntry[] {
  const out: DiffEntry[] = [];

  // tier thresholds, matched by tier code
  const byCode = (s: TermsSpec) => new Map(s.tiers.map((t) => [t.code, t]));
  const ta = byCode(a);
  const tb = byCode(b);
  const codes = new Set<number>([...ta.keys(), ...tb.keys()]);
  for (const code of [...codes].sort((x, y) => x - y)) {
    const x = ta.get(code);
    const y = tb.get(code);
    if (x && y) {
      if (x.minPoints !== y.minPoints) {
        out.push({
          field: `tier.${code}.minPoints`,
          label: `${y.name} tier threshold (points)`,
          before: x.minPoints,
          after: y.minPoints,
          kind: 'changed',
        });
      }
    } else if (y && !x) {
      out.push({ field: `tier.${code}`, label: `${y.name} tier`, before: null, after: y.minPoints, kind: 'added' });
    } else if (x && !y) {
      out.push({ field: `tier.${code}`, label: `${x.name} tier`, before: x.minPoints, after: null, kind: 'removed' });
    }
  }

  // expiry window
  if (a.expiry.months !== b.expiry.months) {
    out.push({
      field: 'expiry.months',
      label: 'Points expiry',
      before: `${a.expiry.months} months`,
      after: `${b.expiry.months} months`,
      kind: 'changed',
      clauseBefore: a.expiry.clause,
      clauseAfter: b.expiry.clause,
    });
  }
  if (a.expiry.resetOnQualifyingPurchase !== b.expiry.resetOnQualifyingPurchase) {
    out.push({
      field: 'expiry.resetOnQualifyingPurchase',
      label: 'Qualifying purchase resets expiry',
      before: String(a.expiry.resetOnQualifyingPurchase),
      after: String(b.expiry.resetOnQualifyingPurchase),
      kind: 'changed',
    });
  }

  return out;
}

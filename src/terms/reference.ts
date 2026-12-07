/**
 * Reference terms catalogue — the declared rules the demo publishes.
 *
 * One shared bit layout (nIn=16, nOut=6) so every rule is exhaustively checkable
 * on-chain within the eval cross-check cap (workbook C-01, §15 T-05):
 *   inputs : points (10b, 10/LSB -> 0..10230), months (5b -> 0..31), purchase (1b)
 *   outputs: tier (2b: 0 base, 1 silver, 2 gold), expired (1b), clause (3b)
 *
 * Three programmes per workbook §7: two clearly fictional, one built from a real
 * programme's publicly published terms as an unaffiliated illustration (FR-19).
 * Aurora Rewards carries the signature beat (DR-02): a later version shortens the
 * expiry window while every earlier version stays on chain and callable.
 */
import type { TermsSpec, FieldSpec } from './spec';

const INPUTS: FieldSpec[] = [
  { name: 'points', label: 'Points balance', bits: 10, unit: 10, min: 0, max: 10230 },
  { name: 'monthsSinceActivity', label: 'Months since last qualifying activity', bits: 5, unit: 1, min: 0, max: 31 },
  { name: 'qualifyingPurchase', label: 'Qualifying purchase in current window', bits: 1, unit: 1, min: 0, max: 1 },
];

const OUTPUTS: FieldSpec[] = [
  { name: 'tier', label: 'Tier', bits: 2, unit: 1, min: 0, max: 2 },
  { name: 'expired', label: 'Points expired', bits: 1, unit: 1, min: 0, max: 1 },
  { name: 'clause', label: 'Deciding clause', bits: 3, unit: 1, min: 0, max: 7 },
];

interface RuleParams {
  label: string;
  silverPoints: number;
  goldPoints: number;
  silverName?: string;
  goldName?: string;
  baseName?: string;
  expiryMonths: number;
  lapseClause: string; // e.g. "C4"
}

export function makeSpec(p: RuleParams): TermsSpec {
  const clauses: Record<string, string> = {
    C1: `${p.goldName ?? 'Gold'} tier granted at ${p.goldPoints.toLocaleString()} points or more.`,
    C2: `${p.silverName ?? 'Silver'} tier granted at ${p.silverPoints.toLocaleString()} points or more.`,
    C3: `${p.baseName ?? 'Bronze'} is the base tier below ${p.silverPoints.toLocaleString()} points.`,
    [p.lapseClause]: `Points expire after ${p.expiryMonths} months without a qualifying purchase.`,
  };
  return {
    version: 1,
    label: p.label,
    bitLayout: { inputs: INPUTS, outputs: OUTPUTS },
    tiers: [
      { code: 0, name: p.baseName ?? 'Bronze', minPoints: 0, clause: 'C3' },
      { code: 1, name: p.silverName ?? 'Silver', minPoints: p.silverPoints, clause: 'C2' },
      { code: 2, name: p.goldName ?? 'Gold', minPoints: p.goldPoints, clause: 'C1' },
    ],
    expiry: { months: p.expiryMonths, resetOnQualifyingPurchase: true, clause: p.lapseClause },
    clauses,
  };
}

export interface CatalogVersion {
  label: string;
  effectiveFrom: string; // ISO 8601 UTC date
  spec: TermsSpec;
}

export interface CatalogProgramme {
  id: string;
  name: string;
  publisherLabel: string; // self-asserted operator identity (FR-14)
  publisherUrl?: string;
  unaffiliatedIllustration: boolean;
  unaffiliatedNotice?: string;
  versions: CatalogVersion[];
}

export const CATALOG: CatalogProgramme[] = [
  {
    id: 'aurora-rewards',
    name: 'Aurora Rewards',
    publisherLabel: 'Aurora Labs (self-asserted)',
    publisherUrl: 'https://example.com/aurora/terms',
    unaffiliatedIllustration: false,
    versions: [
      { label: 'v1', effectiveFrom: '2024-01-01', spec: makeSpec({ label: 'v1', silverPoints: 1000, goldPoints: 2500, expiryMonths: 30, lapseClause: 'C4' }) },
      { label: 'v2', effectiveFrom: '2025-06-01', spec: makeSpec({ label: 'v2', silverPoints: 1000, goldPoints: 2500, expiryMonths: 24, lapseClause: 'C5' }) },
      { label: 'v3', effectiveFrom: '2026-10-01', spec: makeSpec({ label: 'v3', silverPoints: 1000, goldPoints: 2500, expiryMonths: 6, lapseClause: 'C6' }) },
    ],
  },
  {
    id: 'harbor-points',
    name: 'Harbor Points',
    publisherLabel: 'Harbor Co-op (self-asserted)',
    publisherUrl: 'https://example.com/harbor/terms',
    unaffiliatedIllustration: false,
    versions: [
      { label: 'v1', effectiveFrom: '2025-03-01', spec: makeSpec({ label: 'v1', silverPoints: 500, goldPoints: 2000, expiryMonths: 12, lapseClause: 'C4' }) },
      { label: 'v2', effectiveFrom: '2026-02-01', spec: makeSpec({ label: 'v2', silverPoints: 500, goldPoints: 1500, expiryMonths: 12, lapseClause: 'C4' }) },
    ],
  },
  {
    id: 'illustration-stars',
    name: 'Starbucks Rewards',
    publisherLabel: 'Unaffiliated illustration',
    unaffiliatedIllustration: true,
    unaffiliatedNotice:
      'Unaffiliated illustration. Not affiliated with, endorsed by, or connected to Starbucks. ' +
      'Built from publicly reported programme terms to demonstrate Ironclad; uses no logo, branding, or domain.',
    versions: [
      // Illustrative of the publicly reported Stars expiry change; tiers simplified to the shared layout.
      { label: 'v1', effectiveFrom: '2024-01-01', spec: makeSpec({ label: 'v1', silverPoints: 2000, goldPoints: 4000, baseName: 'Member', silverName: 'Green', goldName: 'Gold', expiryMonths: 12, lapseClause: 'C4' }) },
      { label: 'v2', effectiveFrom: '2025-05-01', spec: makeSpec({ label: 'v2', silverPoints: 2000, goldPoints: 4000, baseName: 'Member', silverName: 'Green', goldName: 'Gold', expiryMonths: 6, lapseClause: 'C5' }) },
    ],
  },
];

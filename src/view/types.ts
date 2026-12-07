/**
 * The results-JSON contract (design §6). The UI is a pure function of
 * `IroncladView`, which is what makes the cold-start snapshot (FR-15) render
 * without a second code path and keeps the chain-reads-only boundary honest.
 *
 * Two invariants the renderer MUST enforce (they are requirements, not styling):
 *  - Standing.tier is non-null ONLY when withheld === null AND integrity === 'UNCHANGED'.
 *  - integrityReason is present whenever integrity !== 'UNCHANGED' (FR-11).
 */

export type IntegrityState = 'UNCHANGED' | 'CHANGED' | 'UNVERIFIABLE';

export interface FieldSpecView {
  name: string;
  label: string;
  bits: number;
  unit: number;
  min: number;
  max: number;
}

export interface IroncladView {
  meta: {
    source: 'chain' | 'snapshot';
    chainId: 196;
    rpc: string;
    blockNumber: string | null; // pinned per page load; null when snapshot
    readAt: string; // ISO 8601 UTC
    registry: string;
    factory: string;
    processor: string;
    processorImpl: string | null; // FR-20
    processorImplBaseline: string | null; // recorded impl; mismatch => substitution
    tapeoutFee?: string | null;
    note?: string;
  };
  programmes: ProgrammeView[];
}

export interface ProgrammeView {
  id: string;
  programmeId: string; // on-chain id
  name: string;
  processor: string;
  publisher: string;
  publisherClaim: { label: string; url?: string; verified: false }; // always false (FR-14)
  unaffiliatedIllustration: boolean;
  unaffiliatedNotice?: string;
  versions: VersionView[];
}

export interface VersionView {
  index: number;
  label: string;
  circuitId: string;
  netlistHash: string; // recorded at publication
  liveNetlistHash: string | null; // read now; null when unread
  integrity: IntegrityState;
  integrityReason?: string;
  effectiveFrom: string; // ISO 8601 UTC
  publishedAt: string; // ISO 8601 UTC, from the block
  gateCount: number;
  netlistBytes: number;
  nIn: number;
  nOut: number;
  bitLayout: { inputs: FieldSpecView[]; outputs: FieldSpecView[] };
  clauses: Record<string, string>;
  tiers: { code: number; name: string; minPoints: number; clause: string }[];
  expiry: { months: number; resetOnQualifyingPurchase: boolean; clause: string };
  metadataURI: string;
  diffFromPrevious: DiffEntryView[] | null;
  supersededBy: number | null;
  /** False when this on-chain version's published spec is not available to this
   *  client (e.g. authored from another browser). Its clause text and thresholds
   *  cannot be shown or evaluated here; the circuit + hash are still on chain. */
  specAvailable: boolean;
}

export interface DiffEntryView {
  field: string;
  label: string;
  before: string | number | null;
  after: string | number | null;
  kind: 'changed' | 'added' | 'removed';
  clauseBefore?: string;
  clauseAfter?: string;
}

export interface StandingView {
  tier: string | null;
  tierCode: number | null;
  expired: boolean | null;
  clauseCode: string | null;
  decidedBy: string | null;
  localAgrees: boolean | null; // local evaluator vs chain (FR-06)
  /**
   * How this standing was derived — shown to the member so nothing is implied
   * to be a live read, and so the privacy property (FR-03) is explicit:
   *  - 'local'    : computed in the browser from the on-chain circuit's netlist.
   *                 The member's inputs are NEVER sent anywhere; the netlist is
   *                 hash-anchored on chain and the local evaluator is proven
   *                 identical to on-chain `eval` over the whole input space (C-01).
   *                 This is the default member check.
   *  - 'live'     : the member opted in to confirm this exact input against the
   *                 processor's on-chain `eval` (which does send the input).
   *  - 'recorded' : replayed from a recorded on-chain read in the offline snapshot;
   *  - 'computed' : computed from the published rule (offline, input not in the
   *                 recorded set) — proven to match the on-chain circuit over its
   *                 full input space (C-04), but this exact input was not read live.
   *  - null       : withheld.
   */
  basis: 'local' | 'live' | 'recorded' | 'computed' | null;
  withheld: { reason: string; state: 'CHANGED' | 'UNVERIFIABLE' } | null;
  receipt: ReceiptView | null;
}

export interface ReceiptView {
  programme: string;
  versionLabel: string;
  circuitId: string;
  netlistHash: string;
  inputHex: string;
  outputHex: string;
  blockNumber: string;
  timestamp: string; // ISO 8601 UTC
  processor: string;
  rpc: string;
}

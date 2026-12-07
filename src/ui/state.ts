/** App state shared across screens. */
import type { ChainClient } from '../chain/client';
import type { IroncladView, VersionView, ProgrammeView } from '../view/types';
import type { RecordedRun } from '../check';
import type { TermsSpec } from '../terms/spec';
import type { AppConfig } from '../config';

export interface AppState {
  view: IroncladView;
  runs: RecordedRun[];
  client: ChainClient | null;
  source: 'chain' | 'snapshot';
  config: AppConfig;
  /** Rebuild the live view from chain and re-render (set by main.ts). Used after
   *  the operator publishes a new version from the FE so it appears immediately. */
  reload?: () => Promise<void>;
}

/**
 * The spec to display/evaluate for a version — reconstructed from the VERSION
 * VIEW, which the builder already hash-anchored against the on-chain netlist
 * (src/view/build.ts). Sourcing the spec from the view (not a fresh catalog /
 * localStorage lookup) means a version shown as verifiable is the only one that
 * yields a spec here (FR-15, one source of truth), and a version the client
 * can't anchor (`specAvailable === false`) correctly yields null — the screens
 * then withhold evaluation instead of guessing.
 */
export function specFromVersion(v: VersionView): TermsSpec | null {
  if (v.specAvailable === false) return null;
  if (v.bitLayout.inputs.length === 0 || v.bitLayout.outputs.length === 0) return null;
  return {
    version: 1,
    label: v.label,
    bitLayout: {
      inputs: v.bitLayout.inputs.map((f) => ({ ...f })),
      outputs: v.bitLayout.outputs.map((f) => ({ ...f })),
    },
    tiers: v.tiers.map((t) => ({ ...t })),
    expiry: { ...v.expiry },
    clauses: { ...v.clauses },
  };
}

export function findProgramme(state: AppState, id: string): ProgrammeView | undefined {
  return state.view.programmes.find((p) => p.id === id);
}

export function findVersion(prog: ProgrammeView, idx: number): VersionView | undefined {
  return prog.versions.find((v) => v.index === idx);
}

export interface Screen {
  render(state: AppState, params: URLSearchParams): string;
  mount?(state: AppState, root: HTMLElement, params: URLSearchParams): void;
}

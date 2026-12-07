/**
 * operator/localspecs.ts — a hash-anchored client-side store for specs published
 * from the browser (stage 5, FE operator path).
 *
 * The view is a pure function of on-chain state + the bundled published spec whose
 * identity is anchored by the on-chain netlist hash (view/build.ts). A rule the
 * operator authors and publishes from the FE is not in the bundle, so without this
 * store it could not render its clause text or be evaluated on the Check screen.
 *
 * The integrity contract is preserved exactly: an entry here is USED only when
 * `compile(spec)` reproduces the netlist hash recorded on chain for that version
 * (checked by the caller). A stored spec whose hash does not match what is on
 * chain is ignored — this store can make a matching spec renderable, never forge
 * one. It is per-browser (localStorage); it is not a source of truth, the chain is.
 */
import type { TermsSpec } from '../terms/spec';

export interface LocalSpecEntry {
  netlistHash: string;   // lowercased keccak256 of the compiled netlist (the anchor)
  programmeId: string;   // catalog id of the programme this version belongs to
  versionIndex: number;  // on-chain version index
  label: string;         // e.g. "v4"
  circuitId: string;
  effectiveFrom: string; // ISO day
  publishedTx: string;   // tapeout/publish tx hash, for the operator's own record
  spec: TermsSpec;
}

const KEY = 'ironclad-local-specs';

function readAll(): LocalSpecEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as LocalSpecEntry[]) : [];
  } catch {
    return [];
  }
}

function writeAll(entries: LocalSpecEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(KEY, JSON.stringify(entries));
}

export function allLocalSpecs(): LocalSpecEntry[] {
  return readAll();
}

/** By the on-chain netlist hash — the anchor view/build.ts verifies against. */
export function getLocalSpecByHash(netlistHash: string): LocalSpecEntry | undefined {
  const h = netlistHash.toLowerCase();
  return readAll().find((e) => e.netlistHash.toLowerCase() === h);
}

/** By programme + version index — for specFor() on the Check/Verify screens. */
export function getLocalSpec(programmeId: string, versionIndex: number): LocalSpecEntry | undefined {
  return readAll().find((e) => e.programmeId === programmeId && e.versionIndex === versionIndex);
}

/** Record a spec published from the FE. Upserts on (programmeId, versionIndex). */
export function putLocalSpec(entry: LocalSpecEntry): void {
  const entries = readAll().filter(
    (e) => !(e.programmeId === entry.programmeId && e.versionIndex === entry.versionIndex),
  );
  entries.push({ ...entry, netlistHash: entry.netlistHash.toLowerCase() });
  writeAll(entries);
}

export function clearLocalSpecs(): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(KEY);
}

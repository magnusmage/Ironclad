/**
 * view/build.ts — assemble the IroncladView (design §6) from chain reads matched
 * to the published specs. The SAME builder produces the live view and (via
 * scripts/export-snapshot.ts) the cold-start snapshot, so there is one rendering
 * path (FR-15). Clause text / bit layout come from the bundled published spec
 * whose identity is anchored by the on-chain netlist hash (integrity below).
 */
import type { Address } from 'viem';
import type { ChainClient } from '../chain/client';
import { hashOf } from '../chain/client';
import { verifyVersion } from '../integrity/verify';
import { CATALOG, type CatalogProgramme } from '../terms/reference';
import { compile } from '../terms/compile';
import { diff } from '../terms/diff';
import type { TermsSpec } from '../terms/spec';
import { getLocalSpec } from '../operator/localspecs';
import { decodeSpecURI } from '../terms/metaspec';
import { parseNetlist, isNetlist, type Netlist } from '../tap02/parse';
import { implementsSpec } from '../integrity/semantic';
import type { AppConfig } from '../config';
import type { IroncladView, ProgrammeView, VersionView, FieldSpecView } from './types';

const isoDay = (unixSeconds: bigint): string => new Date(Number(unixSeconds) * 1000).toISOString();
const fieldView = (f: { name: string; label: string; bits: number; unit: number; min: number; max: number }): FieldSpecView => ({ ...f });

function catalogByName(name: string): CatalogProgramme | undefined {
  return CATALOG.find((p) => p.name === name) ?? CATALOG.find((p) => p.id === name);
}

/**
 * Resolve the published spec for version `i` from any of three sources, each
 * anchored to the on-chain circuit by one of TWO rules (first that holds wins):
 *   - BYTE-EXACT: `keccak256(compile(spec).netlist) === the recorded hash` — holds
 *     when we taped out our own compiler's netlist (the fork rehearsal);
 *   - SEMANTIC: the ON-CHAIN netlist decides every input exactly as the spec says
 *     (full input space) — holds when the circuit was taped out through the
 *     TapeOut app, which re-synthesises the logic to different bytes/gate count.
 * The semantic rule is behaviour-level and also proves the on-chain circuit uses
 * the spec's input/output bit layout, which is what makes the member self-check
 * valid. A spec that neither reproduces the hash nor matches the on-chain
 * behaviour is never rendered, whatever its source:
 *   1. the bundled catalog spec (a programme that merely squats a catalog *name*
 *      with a different circuit cannot borrow its clause text);
 *   2. a spec published from THIS browser (FE operator path, localStorage);
 *   3. the spec carried INLINE in the on-chain metadataURI (lets any client
 *      render a rule it did not author).
 * Returns null when nothing anchors — the version renders UNVERIFIABLE, never
 * dropped and never forged.
 */
function resolveSpec(
  cat: CatalogProgramme,
  i: number,
  recordedHash: string,
  metadataURI: string,
  onChain: Netlist | null,
): { spec: TermsSpec; label: string } | null {
  const want = recordedHash.toLowerCase();
  const anchors = (spec: TermsSpec): boolean => {
    try { if (hashOf(compile(spec).netlist).toLowerCase() === want) return true; } catch { /* fall through */ }
    if (onChain) { try { return implementsSpec(spec, onChain).ok; } catch { return false; } }
    return false;
  };
  const bundled = cat.versions[i];
  if (bundled && anchors(bundled.spec)) return { spec: bundled.spec, label: bundled.label };
  const local = getLocalSpec(cat.id, i);
  if (local && anchors(local.spec)) return { spec: local.spec, label: local.label };
  const inline = decodeSpecURI(metadataURI);
  if (inline && anchors(inline)) return { spec: inline, label: `v${i + 1}` };
  return null;
}

export async function buildViewFromChain(client: ChainClient, config: AppConfig): Promise<IroncladView> {
  const pin = await client.pinBlock();
  const blockNumber = pin.ok ? pin.value : null;
  if (!pin.ok) throw new Error(`pinBlock failed: ${pin.detail}`);

  const factory = config.factory as Address;
  const processor = config.processor as Address;

  const implRead = await client.readProcessorImpl(processor);
  const processorImpl = implRead.ok ? implRead.value : null;
  const feeRead = await client.tapeoutFee(processor);

  const countRead = await client.programmeCount();
  if (!countRead.ok) throw new Error(`programmeCount failed: ${countRead.detail}`);
  const count = countRead.value;

  const programmes: ProgrammeView[] = [];
  for (let pid = 1; pid <= count; pid++) {
    const pRead = await client.getProgramme(BigInt(pid));
    const vRead = await client.getVersions(BigInt(pid));
    if (!pRead.ok || !vRead.ok) continue;
    const prog = pRead.value;
    const cat = catalogByName(prog.name);
    if (!cat) continue; // only render programmes whose published spec we hold

    // Pre-read each version's live netlist + its ON-CHAIN circuit shape. The shape
    // (nIn/nOut/nGates) is taken from the chain, never from our compiler: an
    // app-taped circuit is re-synthesised, so its gate count and byte length
    // differ from what compile() would produce for the same spec. The parsed
    // on-chain netlist feeds the semantic anchor below.
    const lives = [] as { live: Awaited<ReturnType<typeof client.readNetlist>>; info: { nIn: number; nOut: number; nLatch: number; nGates: number }; parsed: Netlist | null; bytes: number }[];
    for (const v of vRead.value) {
      const live = await client.readNetlist(prog.processor, v.circuitId);
      const infoRead = await client.circuitInfo(prog.processor, v.circuitId);
      const info = infoRead.ok ? infoRead.value : { nIn: 0, nOut: 0, nLatch: 0, nGates: 0 };
      let parsed: Netlist | null = null;
      if (live.ok) {
        const pr = parseNetlist(live.value, { nIn: info.nIn, nOut: info.nOut, nLatch: 0, nGates: info.nGates });
        parsed = isNetlist(pr) ? pr : null;
      }
      const bytes = live.ok ? (live.value.length - 2) / 2 : 0;
      lives.push({ live, info, parsed, bytes });
    }

    // Resolve each on-chain version to a published spec (bundled, FE-published, or
    // inline), anchored byte-exact OR semantically to the on-chain circuit. A
    // version with no matching spec is rendered UNVERIFIABLE (clause text cannot be
    // shown here) rather than dropped.
    const resolved = vRead.value.map((v, i) => resolveSpec(cat, i, v.netlistHash, v.metadataURI, lives[i].parsed));
    const lastIndex = vRead.value.length - 1;

    const versions: VersionView[] = [];
    for (let i = 0; i < vRead.value.length; i++) {
      const v = vRead.value[i];
      const r = resolved[i];
      const { live, info, bytes } = lives[i];
      const verdict = verifyVersion(v.netlistHash, live, hashOf);
      const supersededBy = i < lastIndex ? i + 1 : null;

      if (!r) {
        // Spec not available to this client (e.g. authored from another browser).
        // Show the on-chain facts; withhold clause text and evaluation (not forged).
        versions.push({
          index: i,
          label: `v${i + 1}`,
          circuitId: v.circuitId.toString(),
          netlistHash: v.netlistHash,
          liveNetlistHash: verdict.liveHash,
          integrity: 'UNVERIFIABLE',
          integrityReason: "This version's published rule is not available to this browser, so its clause text and thresholds cannot be shown or evaluated here. The circuit and its recorded hash are on chain — reproduce them on the Verify screen, or open the app where this rule was published.",
          effectiveFrom: isoDay(v.effectiveFrom),
          publishedAt: isoDay(v.publishedAt),
          gateCount: info.nGates,
          netlistBytes: bytes,
          nIn: info.nIn,
          nOut: info.nOut,
          bitLayout: { inputs: [], outputs: [] },
          clauses: {},
          tiers: [],
          expiry: { months: 0, resetOnQualifyingPurchase: false, clause: '' },
          metadataURI: v.metadataURI,
          diffFromPrevious: null,
          supersededBy,
          specAvailable: false,
        });
        continue;
      }

      const spec = r.spec;
      const prev = resolved[i - 1];

      versions.push({
        index: i,
        label: r.label,
        circuitId: v.circuitId.toString(),
        netlistHash: v.netlistHash,
        liveNetlistHash: verdict.liveHash,
        integrity: verdict.state,
        integrityReason: verdict.reason,
        effectiveFrom: isoDay(v.effectiveFrom),
        publishedAt: isoDay(v.publishedAt),
        // Circuit shape from the CHAIN (an app-taped circuit differs from compile()).
        gateCount: info.nGates,
        netlistBytes: bytes,
        nIn: info.nIn,
        nOut: info.nOut,
        bitLayout: { inputs: spec.bitLayout.inputs.map(fieldView), outputs: spec.bitLayout.outputs.map(fieldView) },
        clauses: spec.clauses,
        tiers: spec.tiers.map((t) => ({ code: t.code, name: t.name, minPoints: t.minPoints, clause: t.clause })),
        expiry: { months: spec.expiry.months, resetOnQualifyingPurchase: spec.expiry.resetOnQualifyingPurchase, clause: spec.expiry.clause },
        metadataURI: v.metadataURI,
        // Diff only when BOTH this and the previous version have a known spec.
        diffFromPrevious: i === 0 || !prev ? null : diff(prev.spec, spec),
        supersededBy,
        specAvailable: true,
      });
    }

    programmes.push({
      id: cat.id,
      programmeId: String(pid),
      name: prog.name,
      processor: prog.processor,
      publisher: prog.publisher,
      publisherClaim: { label: cat.publisherLabel, url: cat.publisherUrl, verified: false },
      unaffiliatedIllustration: cat.unaffiliatedIllustration,
      unaffiliatedNotice: cat.unaffiliatedNotice,
      versions,
    });
  }

  return {
    meta: {
      source: 'chain',
      chainId: 196,
      rpc: client.rpc,
      blockNumber: blockNumber ? blockNumber.toString() : null,
      readAt: new Date().toISOString(),
      registry: config.registry,
      factory: config.factory,
      processor: config.processor,
      processorImpl,
      processorImplBaseline: config.processorImplBaseline,
      tapeoutFee: feeRead.ok ? feeRead.value.toString() : null,
    },
    programmes,
  };
}

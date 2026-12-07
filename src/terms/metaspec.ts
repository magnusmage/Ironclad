/**
 * metaspec.ts — carry the published spec INLINE in the on-chain metadataURI, so
 * any client (another browser, the deployed site) can resolve and render a rule
 * it did not author — not just the browser that published it.
 *
 * The URI is `ironclad+meta://<keccak(json)>?spec=<hex(json)>`:
 *   - the hash is the content address (tamper-evident on its own);
 *   - the inline `?spec=` payload is the full TermsSpec, hex-encoded (URL-safe,
 *     node + browser, no extra deps).
 *
 * This is NOT a trust anchor by itself. A reader decodes the spec here, then the
 * view builder STILL checks `keccak256(compile(spec).netlist) === recordedHash`
 * (the on-chain circuit's hash) before rendering it — identical to the bundled
 * and local-spec paths. A forged or mismatched inline spec is rejected there and
 * the version renders UNVERIFIABLE. The inline payload only makes the spec
 * *available*; the chain hash makes it *trusted*.
 */
import { keccak256, toHex, fromHex, type Hex } from 'viem';
import type { TermsSpec } from './spec';

const SCHEME = 'ironclad+meta://';
const SPEC_Q = '?spec=';

/** Build a content-addressed metadataURI that carries the spec inline. */
export function encodeSpecURI(spec: TermsSpec): { uri: string; json: string; hash: Hex } {
  const json = JSON.stringify(spec);
  const specHex = toHex(json); // 0x…
  const hash = keccak256(specHex);
  return { uri: `${SCHEME}${hash.slice(2)}${SPEC_Q}${specHex.slice(2)}`, json, hash };
}

/**
 * Decode the inline spec from a metadataURI, verifying the URI's own content
 * address (embedded hash === keccak of embedded payload). Returns null for a
 * legacy/opaque URI (no `?spec=`), a malformed payload, or any inconsistency.
 * The caller MUST still anchor the returned spec against the on-chain netlist
 * hash before trusting it.
 */
export function decodeSpecURI(uri: string | undefined | null): TermsSpec | null {
  if (!uri || !uri.startsWith(SCHEME)) return null;
  const rest = uri.slice(SCHEME.length);
  const q = rest.indexOf(SPEC_Q);
  if (q < 0) return null;
  const embeddedHash = rest.slice(0, q).toLowerCase();
  const specHex = rest.slice(q + SPEC_Q.length);
  if (!/^[0-9a-fA-F]*$/.test(specHex) || specHex.length === 0 || specHex.length % 2 !== 0) return null;
  try {
    // content-address self-check: the embedded hash must match the payload
    if (keccak256(`0x${specHex}` as Hex).slice(2).toLowerCase() !== embeddedHash) return null;
    const json = fromHex(`0x${specHex}` as Hex, 'string');
    const spec = JSON.parse(json) as TermsSpec;
    if (!spec || spec.version !== 1 || !spec.bitLayout?.inputs?.length || !spec.bitLayout?.outputs?.length || !spec.clauses) {
      return null;
    }
    return spec;
  } catch {
    return null;
  }
}

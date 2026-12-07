/**
 * Inline metadata spec (cross-client rendering). The URI carries the spec so any
 * client can resolve it; the on-chain netlist hash is still what makes it trusted.
 * These tests pin the codec's self-consistency and its refusals.
 */
import { describe, it, expect } from 'vitest';
import { keccak256, toHex } from 'viem';
import { encodeSpecURI, decodeSpecURI } from '../src/terms/metaspec';
import { CATALOG } from '../src/terms/reference';
import { compile } from '../src/terms/compile';

const spec = CATALOG[0].versions[2].spec; // aurora v3

describe('encodeSpecURI / decodeSpecURI', () => {
  it('round-trips a spec through the URI', () => {
    const { uri } = encodeSpecURI(spec);
    expect(uri.startsWith('ironclad+meta://')).toBe(true);
    const back = decodeSpecURI(uri);
    expect(back).not.toBeNull();
    expect(JSON.stringify(back)).toBe(JSON.stringify(spec));
  });

  it('the decoded spec still reproduces the on-chain netlist hash (the real anchor)', () => {
    const recorded = keccak256(compile(spec).netlist).toLowerCase();
    const back = decodeSpecURI(encodeSpecURI(spec).uri)!;
    expect(keccak256(compile(back).netlist).toLowerCase()).toBe(recorded);
  });

  it('rejects a legacy/opaque URI with no inline spec', () => {
    expect(decodeSpecURI('ironclad+meta://abc123')).toBeNull();
    expect(decodeSpecURI('')).toBeNull();
    expect(decodeSpecURI(undefined)).toBeNull();
    expect(decodeSpecURI('https://example.com/x')).toBeNull();
  });

  it('rejects a tampered inline payload (content address mismatch)', () => {
    const { uri } = encodeSpecURI(spec);
    // keep the original hash, swap in a different (valid) payload
    const evilHex = toHex(JSON.stringify({ ...spec, clauses: { C6: 'tampered' } })).slice(2);
    const hashPart = uri.slice('ironclad+meta://'.length, uri.indexOf('?spec='));
    const forged = `ironclad+meta://${hashPart}?spec=${evilHex}`;
    expect(decodeSpecURI(forged)).toBeNull();
  });

  it('rejects malformed hex / non-spec JSON', () => {
    expect(decodeSpecURI('ironclad+meta://aa?spec=zzzz')).toBeNull();
    const notSpecHex = toHex(JSON.stringify({ hello: 'world' })).slice(2);
    const h = keccak256(`0x${notSpecHex}`).slice(2);
    expect(decodeSpecURI(`ironclad+meta://${h}?spec=${notSpecHex}`)).toBeNull();
  });
});

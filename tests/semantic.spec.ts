/**
 * Semantic anchoring (the app tape-out trust rule). A circuit taped out through
 * the TapeOut app is re-synthesised, so it won't byte-match our compiler; it is
 * trusted when it decides EVERY input exactly as the spec says. These tests pin
 * that implementsSpec accepts a faithful circuit, rejects an equivalent-looking
 * but different rule, and never throws on malformed bytes.
 */
import { describe, it, expect } from 'vitest';
import { CATALOG } from '../src/terms/reference';
import { compile } from '../src/terms/compile';
import { parseNetlist, isNetlist, type Netlist } from '../src/tap02/parse';
import { implementsSpec, implementsSpecHex } from '../src/integrity/semantic';
import type { TermsSpec } from '../src/terms/spec';

function parse(spec: TermsSpec): { netIn: number; parsed: Netlist } {
  const c = compile(spec);
  const p = parseNetlist(c.netlist, { nIn: c.nIn, nOut: c.nOut, nLatch: 0, nGates: c.gateCount });
  if (!isNetlist(p)) throw new Error('compiled netlist failed to parse');
  return { netIn: c.nIn, parsed: p };
}

describe('implementsSpec', () => {
  it('accepts every compiled circuit as implementing its own spec, over the full input space', () => {
    for (const prog of CATALOG) {
      for (const v of prog.versions) {
        const { netIn, parsed } = parse(v.spec);
        const r = implementsSpec(v.spec, parsed);
        expect(r.ok, `${prog.id}/${v.label}`).toBe(true);
        if (r.ok) expect(r.casesChecked).toBe(2 ** netIn);
      }
    }
  });

  it('rejects a circuit that implements a DIFFERENT version of the same programme', () => {
    const aurora = CATALOG.find((p) => p.id === 'aurora-rewards')!;
    const { parsed: v1Circuit } = parse(aurora.versions[0].spec);
    // The v1 circuit must NOT be accepted as the v3 rule (expiry 30mo vs 6mo differ).
    const r = implementsSpec(aurora.versions[2].spec, v1Circuit);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.counterexample).toBeDefined();
  });

  it('rejects a netlist whose input width differs from the spec', () => {
    const aurora = CATALOG.find((p) => p.id === 'aurora-rewards')!;
    const { parsed } = parse(aurora.versions[0].spec);
    const wrong = { ...parsed, nIn: parsed.nIn - 1 } as Netlist;
    expect(implementsSpec(aurora.versions[0].spec, wrong).ok).toBe(false);
  });

  it('implementsSpecHex returns ok:false (not throw) on malformed bytes', () => {
    const v = CATALOG[0].versions[0];
    const c = compile(v.spec);
    const r = implementsSpecHex(v.spec, '0xdead', { nIn: c.nIn, nOut: c.nOut, nGates: c.gateCount });
    expect(r.ok).toBe(false);
  });
});

/**
 * T-15 cold start: the committed snapshot is a complete, valid IroncladView that
 * every screen can render from, with the design §6 invariants intact.
 */
import { describe, it, expect } from 'vitest';
import seed from '../fixtures/seed-programmes.json';
import runs from '../fixtures/recorded-runs.json';
import type { IroncladView } from '../src/view/types';

const view = seed as unknown as IroncladView;

describe('T-15 cold-start snapshot', () => {
  it('is marked as a snapshot', () => {
    expect(view.meta.source).toBe('snapshot');
  });

  it('has the three seeded programmes with versions', () => {
    expect(view.programmes.length).toBe(3);
    expect(view.programmes.flatMap((p) => p.versions).length).toBe(7);
  });

  it('every version carries the fields the screens need', () => {
    for (const p of view.programmes) {
      expect(p.publisherClaim.verified).toBe(false); // FR-14
      for (const v of p.versions) {
        expect(v.circuitId).toBeTruthy();
        expect(v.netlistHash).toMatch(/^0x[0-9a-f]{64}$/i);
        expect(v.gateCount).toBeGreaterThan(0);
        expect(Object.keys(v.clauses).length).toBeGreaterThan(0);
        expect(v.bitLayout.inputs.length).toBeGreaterThan(0);
        // design invariant: a non-UNCHANGED integrity MUST carry a reason (FR-11)
        if (v.integrity !== 'UNCHANGED') expect(v.integrityReason, `${p.id}/${v.label} missing reason`).toBeTruthy();
      }
    }
  });

  it('exactly one programme is an unaffiliated illustration, and it has a notice (FR-19)', () => {
    const illus = view.programmes.filter((p) => p.unaffiliatedIllustration);
    expect(illus.length).toBe(1);
    expect(illus[0].unaffiliatedNotice).toBeTruthy();
  });

  it('recorded runs exist and carry a packed output (FR-15 deterministic demo)', () => {
    expect(Array.isArray(runs)).toBe(true);
    expect((runs as any[]).length).toBeGreaterThan(0);
    for (const r of runs as any[]) {
      expect(r.outputHex).toMatch(/^0x[0-9a-f]+$/i);
      expect(r.inputHex).toMatch(/^0x[0-9a-f]+$/i);
    }
  });
});

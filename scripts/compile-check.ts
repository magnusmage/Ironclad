#!/usr/bin/env -S npx tsx
/**
 * C-04 gate: compile every catalogue rule to a NAND netlist and prove the
 * compiled truth table against the spec's reference semantics over the ENTIRE
 * input space (2^16 per rule). Exits non-zero on any disagreement.
 *
 *   npx tsx scripts/compile-check.ts
 */
import { CATALOG } from '../src/terms/reference';
import { compile, proveAgainstSpec } from '../src/terms/compile';
import { diff } from '../src/terms/diff';

let failed = false;
console.log('\nC-04 compile + exhaustive truth-table check\n');

for (const prog of CATALOG) {
  console.log(`${prog.name} (${prog.id})${prog.unaffiliatedIllustration ? '  [unaffiliated illustration]' : ''}`);
  for (const v of prog.versions) {
    const c = compile(v.spec);
    const r = proveAgainstSpec(v.spec);
    if (r.ok) {
      console.log(
        `  ${v.label}  gates=${String(c.gateCount).padStart(4)}  bytes=${String(c.netlistBytes).padStart(5)}  nIn=${c.nIn} nOut=${c.nOut}  cases=${r.casesChecked}  PASS`,
      );
    } else {
      failed = true;
      console.log(`  ${v.label}  FAIL`);
      console.log(`    counterexample ${JSON.stringify(r.counterexample)}`);
      console.log(`    expected ${JSON.stringify(r.expected)}  got ${JSON.stringify(r.got)}`);
    }
  }
  // show the diffs between consecutive versions (FR-09)
  for (let i = 1; i < prog.versions.length; i++) {
    const d = diff(prog.versions[i - 1].spec, prog.versions[i].spec);
    const summary = d.map((e) => `${e.label}: ${e.before} -> ${e.after}`).join('; ');
    console.log(`    diff ${prog.versions[i - 1].label}->${prog.versions[i].label}: ${summary || '(none)'}`);
  }
  console.log('');
}

console.log(failed ? 'C-04 FAIL' : 'C-04 PASS: every compiled rule matches its spec on every input.');
process.exit(failed ? 1 : 0);

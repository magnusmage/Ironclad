#!/usr/bin/env -S npx tsx
/**
 * scripts/export-blif.ts — write each catalogue circuit as a BLIF netlist for
 * import into the TapeOut app's Canvas ("Import BLIF netlist").
 *
 * WHY: on mainnet the tape-out happens in the app (a fresh processor's transistors
 * can't be minted from a plain wallet). The app re-synthesises the logic to its own
 * NAND netlist, so the on-chain bytes differ from our compiler — Ironclad then
 * anchors SEMANTICALLY (src/integrity/semantic.ts). This exporter emits standard
 * BLIF whose logic is exactly our compiled circuit, with inputs/outputs named and
 * ORDERED to match the spec's bit layout (in00 = input bit 0 = signal 2, …;
 * out0 = output bit 0), so the app's re-synthesis lands on the same I/O mapping and
 * the semantic check passes. Names are zero-padded so declaration order and lexical
 * order agree, whichever the importer uses.
 *
 *   npx tsx scripts/export-blif.ts            # writes deployments/blif/<pid>__<label>.blif
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { CATALOG } from '../src/terms/reference';
import { compile } from '../src/terms/compile';
import { netlistToBlif } from '../src/tap02/blif';

const OUT_DIR = new URL('../deployments/blif/', import.meta.url).pathname;

function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  let count = 0;
  for (const p of CATALOG) {
    for (const v of p.versions) {
      const c = compile(v.spec);
      const model = `${p.id}_${v.label}`.replace(/[^A-Za-z0-9_]/g, '_');
      const blif = netlistToBlif(model, c.netlist, c.nIn, c.nOut, c.gateCount);
      writeFileSync(`${OUT_DIR}${p.id}__${v.label}.blif`, blif);
      console.log(`  ${p.id}/${v.label}  nIn=${c.nIn} nOut=${c.nOut} gates=${c.gateCount}  → deployments/blif/${p.id}__${v.label}.blif`);
      count++;
    }
  }
  console.log(`\nWrote ${count} BLIF file(s) to deployments/blif/. Import each in the TapeOut Canvas (network: X Layer).`);
}

main();

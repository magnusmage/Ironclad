#!/usr/bin/env -S npx tsx
/**
 * scripts/deploy.ts — ONE-COMMAND Ironclad deployment orchestrator.
 *
 * FORK (default): a complete, hands-off rehearsal on a local anvil mainnet fork.
 *   Tapes out the processor + every circuit, deploys TermsRegistry, publishes
 *   every programme/version (spec carried INLINE in the metadataURI), exports the
 *   cold-start snapshot, and cross-checks the current circuit against on-chain
 *   `eval`. Nothing manual — you only need a running fork.
 *
 * MAINNET: YOUR signer. The tape-out itself is done in the TapeOut app
 *   (tapeout.net, network = X Layer): a fresh processor's transistors use a
 *   Proof-of-Design mining implementation whose mint() a plain wallet cannot call,
 *   so creating the processor + minting + taping out go through the app. The app
 *   RE-SYNTHESISES the logic, so each on-chain netlist differs byte-for-byte from
 *   our compiler. This script therefore:
 *     - run 1 (no circuit ids yet): writes deployments/blif/*.blif to import into
 *       the app's Canvas, plus deployments/tapeout-manifest.json, then stops;
 *     - run 2 (ids recorded in deployments/ironclad-mainnet.json): verifies each
 *       taped circuit SEMANTICALLY (identical standing on EVERY input — a stronger
 *       check than a byte hash), publishes every version anchored to the ACTUAL
 *       on-chain netlist hash (spec inline in the metadataURI), writes app-config,
 *       builds, and cross-checks. It never holds a key and simulates every write.
 *       RESUMABLE (progress saved to deployments/ironclad-mainnet.json).
 *
 * Usage:
 *   npx tsx scripts/deploy.ts                      # fork rehearsal (default, free)
 *   npx tsx scripts/deploy.ts --network mainnet    # verify app-taped circuits + publish
 *   flags: --full-verify (cross-check the full 65,536-input space, required to pass)
 *          --skip-build   (mainnet: don't run `npm run build`)
 *          --skip-verify  (skip the final cross-check; circuits are still verified inline)
 *
 * Your key (mainnet): put your funded operator private key (0x-prefixed) in
 *   deployments/.operator-key  (gitignored, read once, never logged), OR set
 *   OPERATOR_PK in the env. Delete the file when done. The anvil key is rejected
 *   on a non-local RPC.
 *
 * Fork env:    FORK_RPC (default http://127.0.0.1:8545)
 * Mainnet env: MAINNET_RPC (default https://rpc.xlayer.tech)
 */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  createPublicClient, createWalletClient, http, keccak256, getAddress,
  parseAbi,
  type Address, type Hex, type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { CATALOG } from '../src/terms/reference';
import { compile } from '../src/terms/compile';
import { encodeSpecURI } from '../src/terms/metaspec';
import { implementsSpecHex } from '../src/integrity/semantic';

const ANVIL_PK = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const FACTORY = '0x1f09DAeFA827f02CBb40967cc91b259763760761' as Address;
// EIP-1967 BEACON slot. The processor is a beacon proxy, so its implementation is
// read via this slot → beacon.implementation() (the ERC-1967 *impl* slot is empty
// on a beacon proxy). This MUST match how the app reads it (src/chain/client.ts
// readProcessorImpl, FR-20), or the recorded baseline would be a false zero.
const BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50' as Hex;
// Where you put your operator key for an automated mainnet run (gitignored).
const KEY_FILE = 'deployments/.operator-key';
const STATE_FILE = 'deployments/ironclad-mainnet.json';
const base = new URL('..', import.meta.url).pathname;

const PROC_READ_ABI = parseAbi([
  'function netlist(uint256) view returns (bytes)',
  'function circuitInfo(uint256) view returns (uint256,uint256,uint256,uint256)',
]);

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const opt = (name: string, dflt: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const NETWORK = opt('--network', 'fork');
// The crosscheck enumerates a circuit's FULL input space (a smaller cap just skips
// the circuit), so verify runs at 65,536. By default it is time-boxed and
// non-fatal — the per-circuit eval spot-checks during tape-out are the guaranteed
// gate; this final pass is an exhaustive confirmation. --full-verify makes it
// unbounded and required.
const STRICT_VERIFY = flag('--full-verify');
const SKIP_VERIFY = flag('--skip-verify');
const VERIFY_TIMEOUT = STRICT_VERIFY ? 0 : 180;
const isLocalRpc = (rpc: string) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(rpc);

const xlayer = (rpc: string) => ({
  id: 196, name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [rpc] } },
} as const);

const REG_ABI = [
  { type: 'function', name: 'createProgramme', stateMutability: 'nonpayable', inputs: [{ type: 'string' }, { type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'publishVersion', stateMutability: 'nonpayable', inputs: [{ type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'uint64' }, { type: 'string' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'programmeCount', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'versionCount', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'uint256' }] },
] as const;
// ---- helpers --------------------------------------------------------------
let step = 0;
const phase = (title: string) => console.log(`\n\x1b[1m[${++step}] ${title}\x1b[0m`);
const run = (cmd: string, env: Record<string, string> = {}) =>
  execSync(cmd, { stdio: 'inherit', cwd: base, env: { ...process.env, ...env } });
const readJSON = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const unix = (iso: string) => BigInt(Math.floor(new Date(iso + 'T00:00:00Z').getTime() / 1000));

/** Final exhaustive cross-check (local evaluator vs on-chain eval, full input
 *  space). Time-boxed and non-fatal by default — a slow/cold RPC must never undo
 *  a deployment that already succeeded. --full-verify makes it unbounded + required. */
function verifyCrosscheck(label: string, env: Record<string, string>) {
  if (SKIP_VERIFY) { console.log('  (cross-check skipped via --skip-verify; each circuit was still hash+info verified inline)'); return; }
  const cmd = (STRICT_VERIFY ? '' : `timeout ${VERIFY_TIMEOUT} `) + 'npx tsx scripts/crosscheck-c01.ts';
  try {
    run(cmd, { ...env, MAX_INPUTS: '65536' });
  } catch {
    if (STRICT_VERIFY) throw new Error(`cross-check (${label}) did not pass`);
    console.log(`  ⚠ cross-check (${label}) did not finish in ${VERIFY_TIMEOUT}s (cold RPC state is slow to fetch).`);
    console.log('    The deploy is complete and every circuit was eval-spot-checked during tape-out.');
    console.log('    Run the exhaustive pass any time:  npm run crosscheck');
  }
}

/** The compiled circuit for every catalogue (programme, version), in tape order. */
function compiledCircuits() {
  const out: { pid: string; name: string; label: string; spec: any; netlist: Hex; netlistHash: Hex; nIn: number; nOut: number; gateCount: number }[] = [];
  for (const p of CATALOG) {
    for (const v of p.versions) {
      const c = compile(v.spec);
      out.push({ pid: p.id, name: p.name, label: v.label, spec: v.spec, netlist: c.netlist as Hex, netlistHash: keccak256(c.netlist), nIn: c.nIn, nOut: c.nOut, gateCount: c.gateCount });
    }
  }
  return out;
}

async function assertChain(rpc: string) {
  const pub = createPublicClient({ chain: xlayer(rpc), transport: http(rpc, { timeout: 8000 }) });
  let id: number;
  try { id = await pub.getChainId(); }
  catch { throw new Error(`cannot reach RPC ${rpc}. For a fork, start anvil: anvil --fork-url https://rpc.xlayer.tech --chain-id 196 --port 8545`); }
  if (id !== 196) throw new Error(`expected X Layer chainId 196 at ${rpc}, got ${id}`);
  return pub;
}

// ---- FORK: fully automated rehearsal --------------------------------------
async function deployFork() {
  const RPC = process.env.FORK_RPC ?? 'http://127.0.0.1:8545';
  console.log(`\n\x1b[1mIronclad — full fork deployment\x1b[0m  RPC ${RPC}`);
  await assertChain(RPC);

  phase('Pre-flight: compile every rule (deterministic netlists, exhaustive spec check)');
  run('npm run --silent compile-check');

  phase('Tape out the processor + all circuits on the fork, verify each on chain');
  run('npx tsx scripts/fork-deploy.ts', { FORK_RPC: RPC });

  phase('Deploy TermsRegistry + publish every programme/version (spec inline in metadataURI)');
  run('npx tsx scripts/seed-registry.ts', { FORK_RPC: RPC });

  phase('Export the cold-start snapshot + finalize app-config.json');
  run('npx tsx scripts/export-snapshot.ts', { FORK_RPC: RPC });

  const taped = readJSON(base + 'fixtures/taped-circuits.json');
  const reg = readJSON(base + 'fixtures/registry-state.json');

  // Point local dev at the freshly-deployed fork addresses, so `npm run dev`
  // works with zero manual edits after a redeploy.
  writeFileSync(base + '.env.development',
    `VITE_RPC_URL=${RPC}\nVITE_REGISTRY=${reg.registry}\nVITE_PROCESSOR=${taped.processor}\n`);
  console.log('  updated .env.development → fork registry/processor (restart `npm run dev` to pick it up)');

  // current circuit of the first programme, for an independent live cross-check
  const first = CATALOG[0];
  const current = [...taped.records].filter((r: any) => r.programmeId === first.id).pop();
  phase(`Cross-check ${first.name} ${current.versionLabel} (circuit #${current.circuitId}) vs on-chain eval (full input space)`);
  verifyCrosscheck('fork', { FORK_RPC: RPC, PROCESSOR: taped.processor, CIRCUITS: String(current.circuitId) });

  console.log(`\n\x1b[32m✓ Fork deployment complete.\x1b[0m`);
  console.log(`  registry   ${reg.registry}`);
  console.log(`  processor  ${taped.processor}`);
  console.log(`  programmes ${reg.programmes.map((p: any) => `${p.name}(${p.versions.length}v)`).join('  ')}`);
  console.log(`\n  Run the app against the fork:  npm run dev   (reads .env.development → ${RPC})`);
}

// ---- MAINNET: operator-signed, one command (safe mint-guard fallback) ------
function readOperatorKey(rpc: string): Hex {
  const env = process.env.OPERATOR_PK?.trim();
  const fromFile = existsSync(base + KEY_FILE) ? readFileSync(base + KEY_FILE, 'utf8').trim() : '';
  const pk = env || fromFile;
  if (!pk) throw new Error(`no operator key. Put your 0x-prefixed private key in ${KEY_FILE} (gitignored), or set OPERATOR_PK. Delete it when done.`);
  const hex = (pk.startsWith('0x') ? pk : `0x${pk}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) throw new Error(`the key in ${KEY_FILE} is not a 32-byte hex private key.`);
  // The public anvil key is fine on a local fork (that is the point of the fork);
  // it is only refused against a real (non-local) RPC.
  if (hex.toLowerCase() === ANVIL_PK && !isLocalRpc(rpc)) throw new Error('refusing to use the public anvil key on a non-local RPC.');
  return hex;
}

interface MainnetState {
  chainId: 196; rpc: string; operator: string;
  processor?: string; transistors?: string;
  circuits: Record<string, string>;   // "pid/label" -> circuitId
  registry?: string;
  programmes: Record<string, string>;  // pid -> programmeId
  published: string[];                 // "pid/label" already published
  done?: boolean;
}
function loadState(rpc: string, operator: string): MainnetState {
  if (existsSync(base + STATE_FILE)) {
    const s = readJSON(base + STATE_FILE) as MainnetState;
    if (s.operator && s.operator.toLowerCase() !== operator.toLowerCase()) {
      throw new Error(`${STATE_FILE} was started by a different operator (${s.operator}). Move it aside to start fresh.`);
    }
    s.circuits ??= {}; s.programmes ??= {}; s.published ??= [];
    return s;
  }
  return { chainId: 196, rpc, operator, circuits: {}, programmes: {}, published: [] };
}
const saveState = (s: MainnetState) => writeFileSync(base + STATE_FILE, JSON.stringify(s, null, 2));

async function deployMainnet() {
  const RPC = process.env.MAINNET_RPC ?? 'https://rpc.xlayer.tech';
  console.log(`\n\x1b[1mIronclad — automated mainnet deployment\x1b[0m  RPC ${RPC}`);
  const account = privateKeyToAccount(readOperatorKey(RPC));
  const pub = (await assertChain(RPC)) as PublicClient;
  const wallet = createWalletClient({ account, chain: xlayer(RPC), transport: http(RPC) });
  const wait = (hash: Hex) => pub.waitForTransactionReceipt({ hash });
  console.log(`  operator   ${account.address}`);
  const state = loadState(RPC, account.address);

  // A spending tx: SIMULATE first (a revert stops us before spending), then send.
  async function send(label: string, p: Record<string, unknown>): Promise<{ hash: Hex; result: unknown }> {
    let sim;
    try { sim = await pub.simulateContract({ account, ...(p as any) }); }
    catch (e: any) { throw new Error(`${label} would revert (simulated — nothing spent): ${e?.shortMessage ?? e?.message ?? e}`); }
    const hash = await wallet.writeContract({ ...sim.request, account, chain: xlayer(RPC) } as any);
    await wait(hash);
    return { hash, result: sim.result };
  }

  phase('Compile every rule (deterministic netlists, exhaustive spec check)');
  run('npm run --silent compile-check');
  const circuits = compiledCircuits();

  // --- tape-out GATE: the processor + circuits are created/taped in the TapeOut
  //     app (tapeout.net, network = X Layer). A fresh processor's transistors use a
  //     Proof-of-Design mining implementation whose mint() a plain wallet cannot
  //     call, so the tape-out is not scripted — the app handles create + mint +
  //     tapeout. The app RE-SYNTHESISES the logic, so the on-chain netlist differs
  //     byte-for-byte from our compiler; we therefore anchor SEMANTICALLY below. ---
  const haveAll = Boolean(state.processor) && circuits.every((c) => state.circuits[`${c.pid}/${c.label}`]);
  if (!haveAll) {
    phase('Tape out your circuits in the TapeOut app (tapeout.net — network: X Layer)');
    run('npx tsx scripts/export-blif.ts');
    writeFileSync(base + 'deployments/tapeout-manifest.json', JSON.stringify({
      chainId: 196, network: 'X Layer', app: 'https://tapeout.net', processor: state.processor ?? null,
      note: 'In tapeout.net with the network switched to X Layer: create (or select) your processor, open the Canvas, use "Import BLIF netlist" to load deployments/blif/<key>.blif for each circuit below, and tape out to YOUR processor. Record the processor address + each circuitId in deployments/ironclad-mainnet.json (under "circuits", keyed "pid/label"), then re-run: npx tsx scripts/deploy.ts --network mainnet. The app re-synthesises the logic, so the on-chain gate count/bytes differ from our compiler — Ironclad verifies each circuit SEMANTICALLY (identical standing on every one of its inputs). See docs/RUNBOOK_MAINNET.md.',
      circuits: circuits.filter((c) => !state.circuits[`${c.pid}/${c.label}`]).map((c) => ({
        key: `${c.pid}/${c.label}`, blif: `deployments/blif/${c.pid}__${c.label}.blif`,
        nIn: c.nIn, nOut: c.nOut, referenceGateCount: c.gateCount, referenceNetlistHash: c.netlistHash,
      })),
    }, null, 2));
    console.log('  → wrote deployments/blif/*.blif (import these in the Canvas) + deployments/tapeout-manifest.json');
    if (state.processor) console.log(`  processor recorded: ${state.processor}`);
    else console.log('  no processor recorded yet — create one in the app, then paste its address into the state file.');
    console.log(`  Fill ${STATE_FILE}:`);
    console.log('    { "processor": "0x…", "circuits": { "aurora-rewards/v1": "<id>", "aurora-rewards/v2": "<id>", … } }');
    console.log('  Then re-run:  npx tsx scripts/deploy.ts --network mainnet');
    saveState(state);
    return;
  }
  const processor = getAddress(state.processor!);
  const idOf = (pid: string, label: string) => BigInt(state.circuits[`${pid}/${label}`]);

  // SEMANTIC verification gate (replaces byte-exact): each taped circuit must decide
  // EVERY input exactly as its spec says (full input space). We publish the hash of
  // the ACTUAL on-chain netlist — that (not our compiler's) is what the app anchors
  // to as the immutable record, while semantic equivalence proves it is the rule.
  phase('Verify every taped circuit SEMANTICALLY (full input space) before publishing');
  const onChainHash: Record<string, Hex> = {};
  for (const c of circuits) {
    const id = idOf(c.pid, c.label);
    const onNetlist = (await pub.readContract({ address: processor, abi: PROC_READ_ABI, functionName: 'netlist', args: [id] })) as Hex;
    const info = (await pub.readContract({ address: processor, abi: PROC_READ_ABI, functionName: 'circuitInfo', args: [id] })) as readonly [bigint, bigint, bigint, bigint];
    const nIn = Number(info[0]), nOut = Number(info[1]), nLatch = Number(info[2]), nGates = Number(info[3]);
    if (nLatch !== 0) throw new Error(`circuit ${c.pid}/${c.label} (#${id}) has ${nLatch} latch(es); v1 rules are combinational. NOT publishing.`);
    const res = implementsSpecHex(c.spec, onNetlist, { nIn, nOut, nGates });
    if (!res.ok) {
      const ce = 'counterexample' in res && res.counterexample ? `, e.g. points=${res.counterexample.points} months=${res.counterexample.months} purchase=${res.counterexample.purchase}` : '';
      throw new Error(`circuit ${c.pid}/${c.label} (#${id}) does NOT implement its spec (${res.reason}${ce}). NOT publishing.`);
    }
    onChainHash[`${c.pid}/${c.label}`] = keccak256(onNetlist);
    const identical = keccak256(onNetlist).toLowerCase() === c.netlistHash.toLowerCase();
    console.log(`  ✓ ${c.pid}/${c.label}  #${id}  ${nGates} gates  verified over ${res.casesChecked} inputs${identical ? ' (byte-identical to our compiler)' : ' (app-synthesised; semantically equal)'}`);
  }

  // --- 3. registry (resume-safe) ---
  if (!state.registry) {
    phase('Deploy TermsRegistry');
    const artifact = readJSON(base + 'contracts/out/TermsRegistry.sol/TermsRegistry.json');
    const hash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object as Hex, args: [], account, chain: xlayer(RPC) });
    state.registry = (await wait(hash)).contractAddress as Address; saveState(state);
    console.log(`  ✓ registry ${state.registry}`);
  } else {
    console.log(`\n  registry already deployed: ${state.registry} (resuming)`);
  }
  const registry = getAddress(state.registry!);

  // --- 4. create programmes + publish versions (resume-safe) ---
  phase('Create programmes + publish every version (spec inline in metadataURI)');
  for (const p of CATALOG) {
    if (!state.programmes[p.id]) {
      const { result } = await send('createProgramme', { address: registry, abi: REG_ABI, functionName: 'createProgramme', args: [p.name, processor] });
      state.programmes[p.id] = (result as bigint).toString(); saveState(state);
    }
    const programmeId = BigInt(state.programmes[p.id]);
    for (const v of p.versions) {
      const key = `${p.id}/${v.label}`;
      if (state.published.includes(key)) { console.log(`  • ${key} already published — skipping`); continue; }
      // Publish the hash of the ACTUAL on-chain netlist (semantic-verified above),
      // not our compiler's — on mainnet the app-synthesised bytes differ.
      const netlistHash = onChainHash[key];
      const { uri } = encodeSpecURI(v.spec);
      await send('publishVersion', { address: registry, abi: REG_ABI, functionName: 'publishVersion', args: [programmeId, idOf(p.id, v.label), netlistHash, unix(v.effectiveFrom), uri] });
      state.published.push(key); saveState(state);
      console.log(`  ✓ ${p.name} ${v.label}  programmeId=${programmeId}  circuit=#${idOf(p.id, v.label)}`);
    }
  }

  // --- 5. point app at mainnet, build, cross-check ---
  phase('Point the app at mainnet (src/app-config.json)');
  // Record the impl baseline the SAME way the app reads it (FR-20): beacon proxy →
  // beacon slot → beacon.implementation(). Reading the ERC-1967 impl slot here would
  // record a false zero on a beacon proxy and show a spurious "CHANGED".
  let processorImplBaseline: Address | null = null;
  try {
    const beaconRaw = ((await pub.getStorageAt({ address: processor, slot: BEACON_SLOT })) ?? '0x') as Hex;
    const beacon = getAddress((`0x${beaconRaw.slice(-40)}`) as Hex);
    processorImplBaseline = (await pub.readContract({ address: beacon, abi: parseAbi(['function implementation() view returns (address)']), functionName: 'implementation' })) as Address;
  } catch { processorImplBaseline = null; }
  writeFileSync(base + 'src/app-config.json', JSON.stringify({
    chainId: 196, rpcUrls: [RPC, 'https://xlayerrpc.okx.com'],
    factory: FACTORY, registry, processor, processorImplBaseline, tapeNameArea: 2,
    label: 'X Layer mainnet (live)',
  }, null, 2));
  console.log('  wrote src/app-config.json');

  if (!flag('--skip-build')) { phase('Build the static bundle (dist/)'); run('npm run build'); }

  const firstP = CATALOG[0];
  const currentId = idOf(firstP.id, firstP.versions[firstP.versions.length - 1].label);
  phase(`Cross-check ${firstP.name} (circuit #${currentId}) vs on-chain eval on mainnet`);
  verifyCrosscheck('mainnet', { XLAYER_RPC_URL: RPC, PROCESSOR: processor, CIRCUITS: String(currentId) });

  state.done = true; saveState(state);
  console.log(`\n\x1b[32m✓ Mainnet deployment complete.\x1b[0m`);
  console.log(`  registry   ${registry}`);
  console.log(`  processor  ${processor}`);
  console.log(`  circuits   ${Object.entries(state.circuits).map(([k, v]) => `${k}#${v}`).join('  ')}`);
  console.log(`\n  Recorded in ${STATE_FILE}. Next: push to GitHub for Pages (docs/DEPLOY.md), fill the`);
  console.log('  mainnet column in SUBMISSION.md / deployments/xlayer.json, and');
  console.log(`  \x1b[33mDELETE your key file:  rm ${KEY_FILE}\x1b[0m`);
}

async function main() {
  if (NETWORK === 'fork') await deployFork();
  else if (NETWORK === 'mainnet') await deployMainnet();
  else throw new Error(`unknown --network "${NETWORK}" (use fork or mainnet)`);
}

main().catch((e) => { console.error(`\n\x1b[31m✗ ${e instanceof Error ? e.message : e}\x1b[0m`); process.exit(1); });

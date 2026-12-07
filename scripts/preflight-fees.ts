#!/usr/bin/env -S npx tsx
/**
 * Ironclad — preflight fee reader
 * ---------------------------------------------------------------------------
 * Implements workbook C-03 and impl §9.3: "Read every fee live before you
 * sign." Prints the OKB cost of a full mainnet demo BEFORE any transaction.
 *
 * SAFETY: this script only ever does eth_call / eth_getBalance / eth_gasPrice.
 * It holds no key, signs nothing, and sends nothing. It is safe to run against
 * mainnet as often as you like, for free.
 *
 * WHY IT HEDGES: TapeOut's contracts are not open-source and are upgradeable
 * (see xlta-evm-primer §9.4, impl §3). The fee-getter NAMES below are
 * *guesses* collected from third-party repos, not a verified ABI. The script
 * therefore PROBES each candidate signature; whatever responds is marked LIVE,
 * and anything that doesn't is filled from the reported-but-unverified default
 * and marked ASSUMED. Your job before spending: get the real ABI from OKLink
 * (the verified source behind the processor/factory address) and replace the
 * candidate signatures so every line reads LIVE.
 *
 * RUN:
 *   npm i viem        # already a pinned dep in the plan (impl §4)
 *   npx tsx scripts/preflight-fees.ts
 *
 *   # optional env:
 *   XLAYER_RPC_URL=https://rpc.xlayer.tech \
 *   PROCESSOR=0xYourProcessor \      # defaults to a public one for discovery
 *   OPERATOR=0xYourWallet \          # if set, checks your OKB balance vs budget
 *   OKB_USD=100 \                    # if set, also prints a USD figure
 *   npx tsx scripts/preflight-fees.ts
 *
 * CAST CHEAT-SHEET (quick terminal discovery, same idea):
 *   cast gas-price --rpc-url $XLAYER_RPC_URL
 *   cast call $PROCESSOR "tapeoutFee()(uint256)" --rpc-url $XLAYER_RPC_URL
 *   # a getter that doesn't exist reverts — that tells you the name is wrong.
 * ---------------------------------------------------------------------------
 */

import {
  createPublicClient,
  http,
  formatEther,
  formatUnits,
  parseAbiItem,
  type Address,
  type AbiFunction,
} from 'viem';

// ---------------------------------------------------------------------------
// Config — verify every address live on the day (impl §1). Addresses move.
// ---------------------------------------------------------------------------
const RPC = process.env.XLAYER_RPC_URL ?? 'https://rpc.xlayer.tech';
const EXPECTED_CHAIN_ID = 196; // X Layer mainnet

const FACTORY: Address = '0x1f09DAeFA827f02CBb40967cc91b259763760761';
// BEM — the 8-decimal protocol-fee token. createCPU's deployFee and the factory
// protocolFee are denominated in BEM (paid via approval), NOT native OKB.
const BEM: Address = '0x60e62Efa9405d6873C5deaBD4E6CC91c25363952';
const BEM_DECIMALS = 8;
const DEWEB: Address = '0xe61A9C7213a6Aa616C246a2B569e555B417b25ee';
// DeWEB container opener — found by crawling deweb.payments().opener().
// Its FEE() is the ~0.08 OKB container-open cost. (impl §1 should record this.)
const OPENER: Address = '0x536add8f30f03b69f6fbf29d425a816a0dc50106';
// Processor to price against: your own once deployed (impl §1, build stage 2),
// else a public one just so discovery has something to read.
const PROCESSOR = (process.env.PROCESSOR ??
  '0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355') as Address;
// Transistors ERC-1155 for that processor (processor.transistorsContract()).
// NOTE: this is processor-specific — when you deploy your own processor, read
// its transistorsContract() and set this. mintPrice() here is the creator's
// per-transistor price (0 on your own); protocolFee() is the protocol's cut.
const TRANSISTORS = (process.env.TRANSISTORS ??
  '0x8e71fc45ff47e5a7ba1ad2960793ebadd2739d9e') as Address;

const OPERATOR = process.env.OPERATOR as Address | undefined;
const OKB_USD = process.env.OKB_USD ? Number(process.env.OKB_USD) : undefined;

// ---------------------------------------------------------------------------
// Demo sizing — tune to your seed plan (workbook §7, FR-15 wants >=3 programmes
// with multi-version histories).
// ---------------------------------------------------------------------------
const PLAN = {
  programmes: 3,
  circuits: 7, // total terms circuits across all versions (Aurora 3 + Harbor 2 + Starbucks 2)
  gatesPerCircuit: 300, // ~ transistors minted & burned per circuit
  mintCallsPerCircuit: 1, // batch mints to keep the per-call protocol fee down
  dewebContainers: 1, // set 0 for GitHub Pages only (drops the big 0.08 fee)
  ownProcessor: true, // true => you set per-transistor price to 0 (impl §1 note)
};

// ---------------------------------------------------------------------------
// Fee model. Each concept tries its candidate getters in order (first hit
// wins, marked LIVE); if none respond it falls back to `assumedOKB` (ASSUMED).
// `assumedOKB` values are the reported-but-unverified figures from the cost
// research — treat them as placeholders, not truth.
// ---------------------------------------------------------------------------
type Target = 'factory' | 'processor' | 'deweb' | 'opener' | 'transistors';

interface FeeConcept {
  key: string;
  label: string;
  target: Target;
  sigs: string[]; // candidate view getters, full human-readable signatures
  token: 'OKB' | 'BEM'; // OKB = native (18-dec); BEM = 8-dec protocol token
  decimals: number;
  assumed: number; // in `token` units
  applies: boolean;
  qty: number;
}

const FEE_MODEL: FeeConcept[] = [
  {
    key: 'createProcessor',
    label: 'Create processor (createCPU)',
    target: 'factory',
    sigs: [
      // CONFIRMED on factory impl 0x336e9f0f4c3fee7c8c803377e4dea00293f4ae2a
      // (selector 0xeb2a5d2c). createCPU(...) is the write; deployFee() is its cost,
      // denominated in BEM (8-dec), paid via approval — NOT native OKB.
      'function deployFee() view returns (uint256)',
    ],
    token: 'BEM',
    decimals: BEM_DECIMALS,
    assumed: 0.1,
    applies: PLAN.ownProcessor,
    qty: 1,
  },
  {
    key: 'factoryProtocolFee',
    label: 'Protocol fee (factory, create)',
    target: 'factory',
    sigs: [
      // CONFIRMED on factory (selector 0xb0e21e8a) = 1,000,000 raw = 0.01 BEM
      // (8-dec). Factory-level, charged at createCPU. Distinct from the
      // transistors protocolFee below (same selector, different contract + token).
      'function protocolFee() view returns (uint256)',
    ],
    token: 'BEM',
    decimals: BEM_DECIMALS,
    assumed: 0.01,
    applies: PLAN.ownProcessor,
    qty: 1,
  },
  {
    key: 'tapeout',
    label: 'Tape out a circuit',
    target: 'processor',
    sigs: [
      // CONFIRMED on processor impl 0x977f217887e085d298cb3819cdad5a0ee35f29b2
      // (selector 0xadfb2b69). Constant on the shared beacon impl = 0.0013 OKB.
      'function TAPEOUT_FEE() view returns (uint256)',
    ],
    token: 'OKB',
    decimals: 18,
    assumed: 0.0013,
    applies: true,
    qty: PLAN.circuits,
  },
  {
    key: 'protocolFeePerMint',
    label: 'Protocol fee per mint call',
    target: 'transistors',
    sigs: [
      // CONFIRMED on transistors ERC-1155 (selector 0xb0e21e8a) = 0.00066 OKB,
      // and VERIFIED flat per mint CALL (not per transistor) by simulating
      // mint(id,amount): required value == mintPrice*amount + protocolFee (native
      // OKB). So qty here is the number of mint calls. See scripts/mintfee.py.
      'function protocolFee() view returns (uint256)',
    ],
    token: 'OKB',
    decimals: 18,
    assumed: 0.00066,
    applies: true,
    qty: PLAN.circuits * PLAN.mintCallsPerCircuit,
  },
  {
    key: 'perTransistor',
    label: 'Per-transistor mint price',
    target: 'transistors',
    sigs: [
      // CONFIRMED on transistors ERC-1155 (selector 0x6817c76c). Creator-set
      // per-transistor price; 0 on your own processor, hence skipped below.
      'function mintPrice() view returns (uint256)',
    ],
    // On YOUR OWN processor this should be 0 (you are the creator). If you
    // tape out on someone else's processor it can be large — that is exactly
    // what this line is here to catch.
    token: 'OKB',
    decimals: 18,
    assumed: 0,
    applies: !PLAN.ownProcessor,
    qty: PLAN.circuits * PLAN.gatesPerCircuit,
  },
  {
    key: 'containerOpen',
    label: 'Open DeWEB container',
    // CONFIRMED: deweb.payments().opener() = 0x536add…0106, with FEE() = 0.08 OKB
    // (selector 0xc57981b5). open(address,uint256) is the write.
    target: 'opener',
    sigs: ['function FEE() view returns (uint256)'],
    token: 'OKB',
    decimals: 18,
    assumed: 0.08,
    applies: PLAN.dewebContainers > 0,
    qty: PLAN.dewebContainers,
  },
];

// ---------------------------------------------------------------------------
// Gas model. Gas is almost free on X Layer, but we account for it honestly.
// These per-op gas figures are estimates; gasPrice is read LIVE.
// ---------------------------------------------------------------------------
const GAS: Record<string, bigint> = {
  deployRegistry: 1_500_000n,
  createProcessor: 3_000_000n,
  createProgramme: 150_000n,
  publishVersion: 200_000n,
  mintCall: 120_000n,
  tapeout: 1_500_000n, // per circuit; scales with netlist size
  openContainer: 300_000n,
};

function totalGasUnits(): bigint {
  let g = GAS.deployRegistry;
  if (PLAN.ownProcessor) g += GAS.createProcessor;
  g += GAS.createProgramme * BigInt(PLAN.programmes);
  g += GAS.publishVersion * BigInt(PLAN.circuits);
  g += GAS.mintCall * BigInt(PLAN.circuits * PLAN.mintCallsPerCircuit);
  g += GAS.tapeout * BigInt(PLAN.circuits);
  g += GAS.openContainer * BigInt(PLAN.dewebContainers);
  return g;
}

// ---------------------------------------------------------------------------
// Chain client — read-only.
// ---------------------------------------------------------------------------
const xlayer = {
  id: EXPECTED_CHAIN_ID,
  name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
} as const;

const client = createPublicClient({ chain: xlayer, transport: http(RPC) });

const targetAddr: Record<Target, Address> = {
  factory: FACTORY,
  processor: PROCESSOR,
  deweb: DEWEB,
  opener: OPENER,
  transistors: TRANSISTORS,
};

/** Try a single zero-arg uint256 getter; null if it reverts or is absent. */
async function readUint(addr: Address, sig: string): Promise<bigint | null> {
  try {
    const item = parseAbiItem(sig) as AbiFunction;
    const value = await client.readContract({
      address: addr,
      abi: [item],
      functionName: item.name,
    });
    return value as bigint;
  } catch {
    return null;
  }
}

function okb(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

async function main() {
  console.log('\nIronclad preflight fee reader — read-only, signs nothing\n');

  // --- chain sanity ---
  const chainId = await client.getChainId();
  console.log(`RPC            : ${RPC}`);
  console.log(
    `chainId        : ${chainId} ${
      chainId === EXPECTED_CHAIN_ID ? '(X Layer mainnet OK)' : '!!! NOT 196 — STOP'
    }`,
  );
  if (chainId !== EXPECTED_CHAIN_ID) {
    console.error('\nWrong chain. Refusing to price against a non-mainnet RPC.\n');
    process.exit(2);
  }

  const block = await client.getBlockNumber();
  const gasPrice = await client.getGasPrice();
  console.log(`block          : ${block}`);
  console.log(`gasPrice       : ${formatEther(gasPrice)} OKB  (${Number(gasPrice) / 1e9} gwei)\n`);

  // --- resolve each fee concept ---
  console.log('Fees (LIVE = read from chain, ASSUMED = reported default, unverified):\n');
  console.log(
    ['concept'.padEnd(30), 'unit'.padStart(14), 'x qty'.padStart(7), 'subtotal'.padStart(16), 'source'].join(
      '  ',
    ),
  );
  console.log('-'.repeat(82));

  const fees: Record<'OKB' | 'BEM', number> = { OKB: 0, BEM: 0 };
  for (const c of FEE_MODEL) {
    if (!c.applies) {
      console.log(
        [c.label.padEnd(30), '-'.padStart(14), '-'.padStart(7), '-'.padStart(16), 'n/a (skipped)'].join('  '),
      );
      continue;
    }
    let unit = c.assumed;
    let source = 'ASSUMED';
    let matched = '';
    for (const sig of c.sigs) {
      const v = await readUint(targetAddr[c.target], sig);
      if (v !== null) {
        unit = Number(formatUnits(v, c.decimals)); // format by the fee's own token decimals
        source = 'LIVE';
        matched = sig.slice('function '.length).split('(')[0];
        break;
      }
    }
    const subtotal = unit * c.qty;
    fees[c.token] += subtotal;
    console.log(
      [
        c.label.padEnd(30),
        `${okb(unit)} ${c.token}`.padStart(14),
        String(c.qty).padStart(7),
        `${okb(subtotal)} ${c.token}`.padStart(16),
        source === 'LIVE' ? `LIVE (${matched})` : 'ASSUMED',
      ].join('  '),
    );
  }

  // --- gas ---
  const gasUnits = totalGasUnits();
  const gasOKB = Number(formatEther(gasUnits * gasPrice));
  console.log('-'.repeat(78));
  console.log(
    ['Gas (all txs combined)'.padEnd(30), ''.padStart(12), String(gasUnits).padStart(7), okb(gasOKB).padStart(12), 'LIVE price'].join(
      '  ',
    ),
  );

  // --- totals (two tokens) ---
  const okbTotal = fees.OKB + gasOKB;
  const suggestedOKB = Math.max(okbTotal * 3, 0.1);
  const suggestedBEM = Math.max(fees.BEM * 1.5, fees.BEM > 0 ? 0.15 : 0);
  console.log('\n' + '='.repeat(82));
  console.log(`BEM fees       : ${okb(fees.BEM)} BEM   (one-time, at processor create; 8-dec token, paid via approval)`);
  console.log(`OKB fees       : ${okb(fees.OKB)} OKB`);
  console.log(`OKB gas        : ${okb(gasOKB)} OKB`);
  console.log(`GRAND TOTAL    : ${okb(okbTotal)} OKB  +  ${okb(fees.BEM)} BEM`);
  if (OKB_USD) {
    console.log(`               ≈ $${(okbTotal * OKB_USD).toLocaleString('en-US', { maximumFractionDigits: 2 })} (OKB portion) at $${OKB_USD}/OKB`);
  }
  console.log(`Suggested fund : ${okb(suggestedOKB)} OKB  +  ${okb(suggestedBEM)} BEM   (headroom for re-deploys & fee variance)`);
  console.log('='.repeat(82) + '\n');

  // --- balance check (both tokens) ---
  if (OPERATOR) {
    const bal = Number(formatEther(await client.getBalance({ address: OPERATOR })));
    let bemBal = NaN;
    try {
      const raw = (await client.readContract({
        address: BEM, abi: [parseAbiItem('function balanceOf(address) view returns (uint256)')],
        functionName: 'balanceOf', args: [OPERATOR],
      })) as bigint;
      bemBal = Number(formatUnits(raw, BEM_DECIMALS));
    } catch { /* leave NaN */ }
    const okOKB = bal >= suggestedOKB;
    const okBEM = Number.isNaN(bemBal) ? true : bemBal >= suggestedBEM;
    console.log(`Operator ${OPERATOR}`);
    console.log(`  OKB balance  : ${okb(bal)} OKB   ${okOKB ? 'OK' : 'LOW — top up before spending'}`);
    console.log(`  BEM balance  : ${Number.isNaN(bemBal) ? '(unreadable)' : okb(bemBal) + ' BEM'}   ${okBEM ? 'OK' : 'LOW — top up before spending'}\n`);
    if (!okOKB || !okBEM) process.exit(1);
  } else {
    console.log('Set OPERATOR=0x... to also check your OKB + BEM balances against this budget.\n');
  }

  // --- honesty footer ---
  const assumedLines = FEE_MODEL.filter((c) => c.applies).length;
  console.log(
    `NOTE: any line marked ASSUMED was NOT read from chain — its getter name is a\n` +
      `guess. Before you spend, open the verified ABI on OKLink for the factory,\n` +
      `processor and DeWEB hub, replace the candidate signatures above, and re-run\n` +
      `until every applicable line reads LIVE. (${assumedLines} fee lines in play.)\n`,
  );
}

main().catch((e) => {
  console.error('\npreflight failed:', e instanceof Error ? e.message : e, '\n');
  process.exit(2);
});

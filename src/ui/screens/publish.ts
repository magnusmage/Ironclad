/** Publish — the operator console (UC-05/06, stage 5). Compile report BEFORE any
 *  transaction, exhaustive truth-table check, then the real two-phase publish:
 *  tape out an immutable circuit, verify it on chain, and append it to the
 *  programme's record. Signing is the operator's own wallet (EIP-1193) or, on a
 *  local fork, a clearly-labelled dev-sign. This app never holds a key. */
import type { AppState, Screen } from '../state';
import { specFromVersion } from '../state';
import { esc, pill } from '../ui';
import { makeSpec } from '../../terms/reference';
import { compile, proveAgainstSpec } from '../../terms/compile';
import { diff } from '../../terms/diff';
import { encodeSpecURI } from '../../terms/metaspec';
import { hashOf } from '../../chain/client';
import {
  type Signer, publicFor, connectWallet, devSigner, isLocalFork, getInjectedProvider,
  tapeoutReadiness, approveTransistors, tapeoutCircuit, verifyOnChain, publishVersionTx,
  programmePublisher,
} from '../../chain/operator';
import { putLocalSpec } from '../../operator/localspecs';
import type { Address, Hex } from 'viem';

const today = () => new Date().toISOString().slice(0, 10);

export const PublishScreen: Screen = {
  render(state) {
    const progs = state.view.programmes.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    const live = state.source === 'chain';
    return `
      <h1>Publish <span class="pill info">operator</span></h1>
      <p class="lede">Author a rule, compile it to a netlist, and prove its truth table against the spec over the entire input space <em>before</em> anything is taped out. Then append it: nothing reaches the registry until the circuit verifies on chain.</p>
      ${live ? '' : `<div class="card standing withheld"><strong>Offline snapshot</strong><p class="small">Publishing needs a live chain connection. Run the app against the fork (<code>npm run dev</code>) or X Layer mainnet to append a version.</p></div>`}
      <div class="grid cols-2" style="align-items:start">
        <div class="card">
          <h3>Rule editor</h3>
          <div class="field"><label for="pub-prog">Programme (append a new version to)</label><select id="pub-prog">${progs}</select></div>
          <div class="field" style="margin-top:var(--sp-3)"><label for="silver">Silver threshold (points)</label><input id="silver" type="number" value="1000" step="10" min="0" max="10230"></div>
          <div class="field" style="margin-top:var(--sp-3)"><label for="gold">Gold threshold (points)</label><input id="gold" type="number" value="2500" step="10" min="0" max="10230"></div>
          <div class="field" style="margin-top:var(--sp-3)"><label for="expiry">Expiry (months)</label><input id="expiry" type="number" value="6" min="0" max="31"></div>
          <div class="field" style="margin-top:var(--sp-3)"><label for="eff">Effective from (UTC)</label><input id="eff" type="date" value="${today()}"></div>
          <button class="btn primary" id="compile" style="margin-top:var(--sp-4)">Compile &amp; check</button>
        </div>
        <div id="report"><div class="card"><p class="muted">Set thresholds and compile to see the report.</p></div></div>
      </div>
      ${live ? `<div class="card" id="publish-panel" style="margin-top:var(--sp-4)"></div>` : ''}
    `;
  },
  mount(state, root) {
    const report = root.querySelector<HTMLElement>('#report')!;
    const btn = root.querySelector<HTMLButtonElement>('#compile')!;
    const panel = root.querySelector<HTMLElement>('#publish-panel');
    const live = state.source === 'chain';

    let signer: Signer | null = null;
    // Last compiled draft, shared with the publish panel.
    let draft: { spec: ReturnType<typeof makeSpec>; c: ReturnType<typeof compile>; proofOk: boolean; pid: string; effectiveFrom: string } | null = null;

    const inputs = () => ({
      silver: Number((root.querySelector('#silver') as HTMLInputElement).value),
      gold: Number((root.querySelector('#gold') as HTMLInputElement).value),
      expiry: Number((root.querySelector('#expiry') as HTMLInputElement).value),
      pid: (root.querySelector('#pub-prog') as HTMLSelectElement).value,
      eff: (root.querySelector('#eff') as HTMLInputElement).value || today(),
    });

    function renderPublishPanel() {
      if (!panel || !live) return;
      const prog = draft ? state.view.programmes.find((p) => p.id === draft!.pid) : undefined;
      const nextIndex = prog ? prog.versions.length : 0;
      const canSign = DEV_HINT();
      const signerRow = signer
        ? `<div class="row" style="gap:var(--sp-2);align-items:center"><span class="pill verified"><span class="ic">✓</span>CONNECTED</span><code>${esc(signer.label)}</code><button class="btn ghost" id="disconnect">disconnect</button></div>`
        : `<div class="row" style="gap:var(--sp-2);flex-wrap:wrap">
             <button class="btn" id="connect-wallet">Connect wallet</button>
             ${canSign.devAvailable ? `<button class="btn ghost" id="connect-dev" title="Signs with the public anvil key on your local fork. Never used on mainnet; excluded from production builds.">⚠ LOCAL FORK ONLY: dev-sign</button>` : ''}
             ${!canSign.injected && !canSign.devAvailable ? `<span class="small muted">No injected wallet detected. Install OKX Wallet / MetaMask, or run against the fork for dev-sign.</span>` : ''}
           </div>`;

      const ready = Boolean(draft && draft.proofOk && signer && prog);
      const publisherWarn = signer && prog && signer.address.toLowerCase() !== prog.publisher.toLowerCase()
        ? `<p class="unaffiliated" role="note">⚠ The connected signer <code>${esc(signer.address)}</code> is not this programme's publisher <code>${esc(prog.publisher)}</code>. The registry is publisher-gated — the append will revert. Connect the publisher account.</p>`
        : '';

      panel.innerHTML = `
        <h3>Append to the registry</h3>
        ${draft && !draft.proofOk ? `<p class="small" style="color:var(--st-withheld-text)">The exhaustive check must pass before you can publish. Fix the spec and recompile.</p>` : ''}
        <p class="small">Target: ${prog ? `append as <strong>v${nextIndex + 1}</strong> of <strong>${esc(prog.name)}</strong> (programmeId ${esc(prog.programmeId)})` : 'compile a rule first'}. The previous version stays on chain, callable, dated.</p>
        <div class="field">${signerRow}</div>
        ${publisherWarn}
        <button class="btn primary" id="do-publish" ${ready ? '' : 'disabled'} style="margin-top:var(--sp-3)">Tape out &amp; publish v${nextIndex + 1}</button>
        <div id="pub-log" class="pub-log" style="margin-top:var(--sp-3)"></div>
      `;

      panel.querySelector('#connect-wallet')?.addEventListener('click', onConnectWallet);
      panel.querySelector('#connect-dev')?.addEventListener('click', onConnectDev);
      panel.querySelector('#disconnect')?.addEventListener('click', () => { signer = null; renderPublishPanel(); });
      panel.querySelector('#do-publish')?.addEventListener('click', onPublish);
    }

    function DEV_HINT() {
      return {
        injected: Boolean(getInjectedProvider()),
        devAvailable: Boolean(devSigner) && isLocalFork(state.config.rpcUrls),
      };
    }

    async function onConnectWallet() {
      try {
        signer = await connectWallet(state.config.rpcUrls[0]);
        renderPublishPanel();
      } catch (e) { logLine(`✕ ${msg(e)}`, true); }
    }
    function onConnectDev() {
      if (!devSigner) return;
      signer = devSigner(state.config.rpcUrls[0]);
      renderPublishPanel();
    }

    const logEl = () => panel?.querySelector<HTMLElement>('#pub-log');
    function logLine(text: string, err = false) {
      const el = logEl(); if (!el) return;
      const div = document.createElement('div');
      div.className = 'pub-line' + (err ? ' err' : '');
      div.innerHTML = text;
      el.appendChild(div);
    }
    function msg(e: unknown): string {
      const m = e instanceof Error ? e.message : String(e);
      return esc(m.split('\n')[0]);
    }

    async function onPublish() {
      if (!draft || !signer) return;
      const prog = state.view.programmes.find((p) => p.id === draft!.pid);
      if (!prog) return;
      const btnP = panel!.querySelector<HTMLButtonElement>('#do-publish')!;
      btnP.disabled = true;
      const el = logEl(); if (el) el.innerHTML = '';

      const rpc = state.config.rpcUrls[0];
      const pub = publicFor(rpc);
      const processor = (prog.processor || state.view.meta.processor) as Address;
      const registry = state.view.meta.registry as Address;
      const programmeId = BigInt(prog.programmeId);
      const { c, spec } = draft;
      const netlist = c.netlist as Hex;
      const netlistHash = hashOf(netlist);

      try {
        // publisher guard (fast-fail before spending a tape-out fee)
        logLine('Checking publisher…');
        const publisher = await programmePublisher(pub, registry, programmeId);
        if (publisher.toLowerCase() !== signer.address.toLowerCase()) {
          throw new Error(`Only the programme publisher (${publisher}) can append. Connect that account.`);
        }

        // readiness: NAND transistors + approval + fee
        logLine('Reading tape-out readiness (NAND balance, approval, fee)…');
        const rd = await tapeoutReadiness(pub, processor, signer.address, c.gateCount);
        if (!rd.enoughNand) {
          throw new Error(`Signer holds ${rd.nandBalance} NAND transistors, needs ${c.gateCount}. On mainnet, mint them via TapeKit first; on the fork use the dev-sign account.`);
        }
        if (!rd.approved) {
          logLine('Approving the processor to burn transistors…');
          const ah = await approveTransistors(signer, pub, rd.transistors, processor);
          logLine(`✓ approval tx ${short(ah)}`);
        }

        // Phase 1 — tape out
        logLine(`Phase 1 — taping out ${c.gateCount} NAND gates (fee ${fmtOkb(rd.fee)} OKB)…`);
        const t = await tapeoutCircuit(signer, pub, processor, netlist, c.nIn, c.nOut, rd.fee);
        logLine(`✓ taped out — circuitId <strong>${t.circuitId}</strong>, tx ${short(t.txHash)}`);

        // Phase 2 — verify on chain
        logLine('Phase 2 — verifying the circuit on chain (netlist + hash + info)…');
        const chk = await verifyOnChain(pub, processor, t.circuitId, netlist, c.nIn, c.nOut, c.gateCount);
        if (!(chk.netlistMatches && chk.hashMatches && chk.infoMatches)) {
          throw new Error(`On-chain verification failed (bytes=${chk.netlistMatches} hash=${chk.hashMatches} info=${chk.infoMatches}). Not publishing.`);
        }
        logLine(`✓ verified — live hash ${short(chk.liveHash)} matches`);

        // Phase 3 — append to the registry. The metadataURI carries the spec
        // INLINE (content-addressed), so any client — another browser, the
        // deployed site — can resolve and hash-anchor this rule, not just the
        // browser that published it.
        const effUnix = BigInt(Math.floor(new Date(draft.effectiveFrom + 'T00:00:00Z').getTime() / 1000));
        const meta = encodeSpecURI(spec);
        logLine(`Phase 3 — appending to the registry (metadataURI carries the spec inline, ${short(meta.uri)})…`);
        const p = await publishVersionTx(signer, pub, registry, programmeId, t.circuitId, netlistHash, effUnix, meta.uri);
        const vIndex = Number(p.versionIndex);
        logLine(`✓ published — version index <strong>${vIndex}</strong> (v${vIndex + 1}), tx ${short(p.txHash)}`);

        // record the spec locally so the new version renders + evaluates immediately
        putLocalSpec({
          netlistHash, programmeId: prog.id, versionIndex: vIndex, label: `v${vIndex + 1}`,
          circuitId: t.circuitId.toString(), effectiveFrom: draft.effectiveFrom, publishedTx: p.txHash, spec,
        });

        logLine('Refreshing the live view…');
        if (state.reload) await state.reload();
        logLine(`✓ done. <a href="#/timeline?p=${esc(prog.id)}">See the new version on the Timeline →</a>`);
      } catch (e) {
        logLine(`✕ ${msg(e)}`, true);
        btnP.disabled = false;
      }
    }

    function run() {
      const { silver, gold, expiry, pid, eff } = inputs();
      report.innerHTML = `<div class="card"><p class="muted">Compiling and checking all 65,536 inputs…</p></div>`;
      setTimeout(() => {
        // Clause codes live in a 3-bit output field (C0–C7). Default to C6 so an
        // unedited draft equals Aurora v3 and shows a clean PASS; the exhaustive
        // check still catches any genuine mismatch once thresholds are edited.
        const spec = makeSpec({ label: 'draft', silverPoints: silver, goldPoints: gold, expiryMonths: expiry, lapseClause: 'C6' });
        const c = compile(spec);
        const proof = proveAgainstSpec(spec);
        const prog = state.view.programmes.find((x) => x.id === pid)!;
        const current = [...prog.versions].sort((a, b) => b.index - a.index)[0];
        const curSpec = specFromVersion(current);
        const d = curSpec ? diff(curSpec, spec) : [];
        draft = { spec, c, proofOk: proof.ok, pid, effectiveFrom: eff };

        const fee = state.view.meta.tapeoutFee ? (Number(BigInt(state.view.meta.tapeoutFee)) / 1e18) : 0.0013;
        report.innerHTML = `
          <div class="card">
            <div class="row" style="justify-content:space-between"><h3 style="margin:0">Compile report</h3>${proof.ok ? pill('OK') : pill('CHANGED')}</div>
            <dl class="kv" style="margin-top:var(--sp-2)">
              <dt>Gates</dt><dd>${c.gateCount}</dd>
              <dt>Netlist bytes</dt><dd>${c.netlistBytes}</dd>
              <dt>nIn / nOut</dt><dd>${c.nIn} / ${c.nOut}</dd>
              <dt>Exhaustive check</dt><dd>${proof.ok ? `<span style="color:var(--st-verified-text)">PASS — ${(proof as any).casesChecked.toLocaleString()} cases, bit-for-bit</span>` : `<span style="color:var(--st-withheld-text)">FAIL — counterexample ${esc(JSON.stringify((proof as any).counterexample))}</span>`}</dd>
            </dl>
            <h3>Change vs ${esc(current.label)}</h3>
            ${d.length ? d.map((e) => `<div class="diffrow"><span>${esc(e.label)}</span><span class="before">${esc(e.before ?? '')}</span><span class="arrow">→</span><span class="after">${esc(e.after ?? '')}</span></div>`).join('') : '<p class="small muted">No change from the current version.</p>'}
            <h3>Estimated cost (own processor)</h3>
            <p class="small">${c.gateCount} transistors (mintPrice 0) + 0.00066 OKB mint protocol fee + tape-out fee ≈ <code>${fee.toFixed(4)} OKB</code> + gas (~0.0003 OKB). Appends to an existing processor, so no one-time BEM create fee. Priced live before signing.</p>
            <h3>Two-phase publish</h3>
            <ol class="small">
              <li>Mint ${c.gateCount} NAND transistors, <code>tapeout(netlist, ${c.nIn}, ${c.nOut})</code> → new circuitId.</li>
              <li>Verify on chain: <code>circuitInfo</code>, <code>netlist</code> bytes, and the hash must match this report.</li>
              <li>Only then <code>publishVersion(programmeId, circuitId, keccak256(netlist), effectiveFrom, metadataURI)</code>.</li>
            </ol>
            <p class="small muted">${proof.ok ? 'This rule is safe to tape out — use the panel below to publish it.' : 'Fix the spec until the exhaustive check passes — a partially-verified rule is never published.'} The write is signed by the operator's own wallet (this app never holds a key).</p>
          </div>`;
        renderPublishPanel();
      }, 20);
    }
    btn.addEventListener('click', run);
    run();
  },
};

const short = (s: string) => (s && s.length > 14 ? `<code>${esc(s.slice(0, 8))}…${esc(s.slice(-6))}</code>` : `<code>${esc(s)}</code>`);
const fmtOkb = (wei: bigint) => (Number(wei) / 1e18).toFixed(4);

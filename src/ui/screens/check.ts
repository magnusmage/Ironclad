/** Check — the member self-check (UC-01). States: prefilled, result, withheld, offline. */
import type { AppState, Screen } from '../state';
import { specFromVersion, findProgramme, findVersion } from '../state';
import { esc, fmtDate, pill, hashRow, unaffiliated, bindCopy, download } from '../ui';
import { checkLive, checkSnapshot, confirmOnChain, validateInputs, type RecordedRun } from '../../check';
import type { MemberInputs } from '../../terms/spec';
import type { StandingView, VersionView, ProgrammeView } from '../../view/types';

const SCENARIOS: { label: string; m: MemberInputs }[] = [
  { label: 'Gold, active', m: { points: 4200, monthsSinceActivity: 7, qualifyingPurchase: true } },
  { label: 'Silver, active', m: { points: 1500, monthsSinceActivity: 3, qualifyingPurchase: true } },
  { label: 'Bronze', m: { points: 300, monthsSinceActivity: 1, qualifyingPurchase: false } },
  { label: 'Inactive, no purchase', m: { points: 4200, monthsSinceActivity: 28, qualifyingPurchase: false } },
  { label: 'Inactive, retained by purchase', m: { points: 4200, monthsSinceActivity: 28, qualifyingPurchase: true } },
  { label: 'High balance, lapsed window', m: { points: 9000, monthsSinceActivity: 12, qualifyingPurchase: false } },
];

const DEFAULT: MemberInputs = { points: 4200, monthsSinceActivity: 7, qualifyingPurchase: true };

export const CheckScreen: Screen = {
  render(state) {
    const first = state.view.programmes[0];
    if (!first) return `<h1>Check my standing</h1><p class="muted">No programmes loaded.</p>`;
    return `
      <h1>Check my standing</h1>
      <p class="lede">Enter your own numbers. They stay in your browser — the standing is computed locally from the on-chain circuit; no wallet, no account, and nothing you type is sent anywhere. You get a tier <em>and the exact clause that decided it</em>.</p>
      <div class="grid cols-2" style="align-items:start">
        <div class="card">
          <div class="field">
            <label for="prog">Programme</label>
            <select id="prog">${state.view.programmes.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>
          </div>
          <div class="field" style="margin-top:var(--sp-3)">
            <label for="ver">Terms version</label>
            <select id="ver"></select>
            <span class="domain" id="ver-eff"></span>
          </div>
          <div id="unaff"></div>
          <div id="inputs" style="margin-top:var(--sp-3)"></div>
          <div class="row" style="margin-top:var(--sp-4)">
            <button class="btn primary" id="check">Check my standing</button>
            <button class="btn ghost small" id="runall">Run all scenarios</button>
          </div>
        </div>
        <div id="result" aria-live="polite"></div>
      </div>
      <div id="runall-out"></div>
    `;
  },

  mount(state, root) {
    const progSel = root.querySelector<HTMLSelectElement>('#prog')!;
    const verSel = root.querySelector<HTMLSelectElement>('#ver')!;
    const verEff = root.querySelector<HTMLElement>('#ver-eff')!;
    const unaff = root.querySelector<HTMLElement>('#unaff')!;
    const inputsEl = root.querySelector<HTMLElement>('#inputs')!;
    const resultEl = root.querySelector<HTMLElement>('#result')!;

    const currentProgramme = (): ProgrammeView => findProgramme(state, progSel.value)!;

    function fillVersions() {
      const p = currentProgramme();
      // newest first
      const vs = [...p.versions].sort((a, b) => b.index - a.index);
      verSel.innerHTML = vs.map((v) => `<option value="${v.index}">${esc(v.label)}${v.supersededBy === null ? ' (current)' : ''} — ${esc(v.integrity)}</option>`).join('');
      unaff.innerHTML = unaffiliated(p.unaffiliatedNotice);
      fillVersionMeta();
    }
    function currentVersion(): VersionView { return findVersion(currentProgramme(), Number(verSel.value))!; }
    function fillVersionMeta() {
      const v = currentVersion();
      verEff.textContent = `Effective from ${fmtDate(v.effectiveFrom)} · circuit #${v.circuitId} · ${v.integrity}`;
    }
    function fillInputs() {
      const checkBtn = root.querySelector<HTMLButtonElement>('#check');
      const runallBtn = root.querySelector<HTMLButtonElement>('#runall');
      const v0 = currentVersion();
      const spec = specFromVersion(v0);
      if (!spec) {
        const v = v0;
        inputsEl.innerHTML = `<p class="small" style="color:var(--st-withheld-text)">${esc(v.integrityReason ?? 'This version’s published rule is not available to this browser, so it can’t be evaluated here.')}</p><p class="small muted">You can still check the circuit hash on the <a href="#/verify?p=${esc(progSel.value)}&v=${v.index}">Verify</a> screen.</p>`;
        if (checkBtn) checkBtn.disabled = true;
        if (runallBtn) runallBtn.disabled = true;
        resultEl.innerHTML = '';
        return;
      }
      if (checkBtn) checkBtn.disabled = false;
      if (runallBtn) runallBtn.disabled = false;
      const pf = spec.bitLayout.inputs.find((f) => f.name === 'points')!;
      const mf = spec.bitLayout.inputs.find((f) => f.name === 'monthsSinceActivity')!;
      inputsEl.innerHTML = `
        <div class="field"><label for="points">${esc(pf.label)}</label>
          <input id="points" type="number" min="${pf.min}" max="${pf.max}" step="${pf.unit}" value="${DEFAULT.points}">
          <span class="domain">${pf.min}–${pf.max}, in steps of ${pf.unit}</span><span class="err" id="points-err"></span></div>
        <div class="field" style="margin-top:var(--sp-3)"><label for="months">${esc(mf.label)}</label>
          <input id="months" type="number" min="${mf.min}" max="${mf.max}" step="1" value="${DEFAULT.monthsSinceActivity}">
          <span class="domain">${mf.min}–${mf.max} months</span><span class="err" id="months-err"></span></div>
        <label class="checkbox" style="margin-top:var(--sp-3)"><input id="purchase" type="checkbox" ${DEFAULT.qualifyingPurchase ? 'checked' : ''}> Qualifying purchase in the current window</label>`;
    }

    function readMember(): MemberInputs {
      return {
        points: Number((root.querySelector('#points') as HTMLInputElement).value),
        monthsSinceActivity: Number((root.querySelector('#months') as HTMLInputElement).value),
        qualifyingPurchase: (root.querySelector('#purchase') as HTMLInputElement).checked,
      };
    }

    async function runCheck(m: MemberInputs) {
      const p = currentProgramme(); const v = currentVersion();
      const spec = specFromVersion(v);
      if (!spec) {
        resultEl.innerHTML = `<div class="card standing withheld"><div class="row">${pill('UNVERIFIABLE')}<strong>Can't evaluate here</strong></div><p class="small">${esc(v.integrityReason ?? 'This version’s published rule is not available to this browser.')}</p></div>`;
        return;
      }
      const rng = validateInputs(spec, m);
      if (rng) { resultEl.innerHTML = `<div class="card standing withheld"><strong>Out of range.</strong><p class="small">${esc(rng.detail)}</p></div>`; return; }
      resultEl.innerHTML = `<div class="card"><p class="muted">Evaluating…</p></div>`;
      const standing = state.client
        ? await checkLive(state.client, p.processor, v, spec, m, p.name)
        : checkSnapshot(state.runs as RecordedRun[], p.id, v, spec, m, state.view.meta.rpc);
      resultEl.innerHTML = renderStanding(state, p, v, standing);
      bindCopy(resultEl);
      const dl = resultEl.querySelector<HTMLButtonElement>('#receipt');
      if (dl && standing.receipt) dl.addEventListener('click', () => download(`ironclad-receipt-${p.id}-${v.label}.json`, JSON.stringify(standing.receipt, null, 2)));
      // Opt-in on-chain confirmation (FR-06). This is the only path that sends the
      // member's (quantised) input to the RPC, and only when they click it.
      const confirmBtn = resultEl.querySelector<HTMLButtonElement>('#confirm-onchain');
      if (confirmBtn && state.client) {
        confirmBtn.addEventListener('click', async () => {
          const box = resultEl.querySelector<HTMLElement>('#onchain-confirm')!;
          box.innerHTML = '<span class="small muted">Confirming this input against the on-chain circuit…</span>';
          const r = await confirmOnChain(state.client!, p.processor, v, spec, m);
          if (!r.ok) { box.innerHTML = `<span class="small" style="color:var(--st-withheld-text)">Couldn’t confirm: ${esc(r.reason)}</span>`; return; }
          box.innerHTML = r.agrees
            ? `<span class="pill verified">✓ chain agrees</span> <span class="small muted">The on-chain circuit returns the same standing for your input (block ${esc(r.blockNumber)}).</span>`
            : `<span class="pill withheld">✗ chain disagrees</span> <span class="small" style="color:var(--st-withheld-text)">The processor’s eval differs from the proven rule for this input — treat with caution; use Verify.</span>`;
        });
      }
    }

    progSel.addEventListener('change', () => { fillVersions(); fillInputs(); resultEl.innerHTML = ''; });
    verSel.addEventListener('change', () => { fillVersionMeta(); fillInputs(); resultEl.innerHTML = ''; });
    root.querySelector('#check')!.addEventListener('click', () => runCheck(readMember()));
    root.querySelector('#runall')!.addEventListener('click', () => runAll(state, root));

    fillVersions(); fillInputs();
    runCheck(DEFAULT); // prefilled hero path fires on defaults (no wallet, no typing)
  },
};

function renderStanding(state: AppState, p: ProgrammeView, v: VersionView, s: StandingView): string {
  const spec = specFromVersion(v)!;
  if (s.withheld) {
    return `<div class="card standing withheld" role="alert">
      <div class="row">${pill(s.withheld.state)}<strong>Standing withheld</strong></div>
      <p class="small">${esc(s.withheld.reason)}</p>
      <p class="small muted">A product about certainty does not guess. Try the Verify screen to see the integrity comparison.</p>
    </div>`;
  }
  const clauseCards = Object.entries(spec.clauses).map(([code, text]) => {
    const deciding = code === s.clauseCode;
    return `<div class="clause-card ${deciding ? 'deciding' : ''}"><span class="code">${esc(code)}</span> ${esc(text)}${deciding ? ' <span class="pill info" style="margin-left:var(--sp-2)">decided this</span>' : ''}</div>`;
  }).join('');
  const offline = state.source === 'snapshot';
  return `<div class="card standing ok">
    ${unaffiliated(p.unaffiliatedNotice)}
    <div class="row" style="justify-content:space-between">
      <div class="tier-badge"><span class="${(s.tier ?? '').toLowerCase() === 'gold' ? 'gold' : ''}">${esc(s.tier ?? '—')}</span></div>
      <div class="row">${pill(v.integrity)}${offline ? pill('OFFLINE') : ''}</div>
    </div>
    <div class="row" style="gap:var(--sp-4);margin-top:var(--sp-2)">
      <span class="pill ${s.expired ? 'withheld' : 'verified'}">${s.expired ? '✕ points expired' : '✓ not expired'}</span>
      <span class="small muted">Effective ${fmtDate(v.effectiveFrom)} · circuit #${esc(v.circuitId)}${state.source === 'chain' ? ` · block ${esc(state.view.meta.blockNumber ?? '')}` : ''}</span>
    </div>
    <h3>Deciding clause</h3>
    <div class="stack">${clauseCards}</div>
    ${basisNote(s)}
    ${state.source === 'chain' && s.basis === 'local' ? `<div id="onchain-confirm" style="margin-top:var(--sp-2)"><button class="btn ghost small" id="confirm-onchain" title="Optional. Sends only your quantised inputs to the public RPC as a one-off read, to confirm the processor's own eval returns the same standing.">Verify this exact input on chain →</button></div>` : ''}
    <div class="row" style="margin-top:var(--sp-4)">
      <button class="btn secondary small" id="receipt">Export receipt (JSON)</button>
      <a class="btn ghost small" href="#/verify?p=${esc(p.id)}&v=${v.index}">Verify independently →</a>
    </div>
  </div>`;
}

/** An honest one-line statement of how the standing was derived (never implies a
 *  live chain read when it was replayed or computed offline). */
function basisNote(s: StandingView): string {
  const wrap = (t: string) => `<p class="small muted" style="margin-top:var(--sp-3)">${t}</p>`;
  if (s.basis === 'local') {
    return wrap('🔒 Computed in your browser from the on-chain circuit — your inputs were not sent anywhere. The circuit is hash-anchored on chain, and its evaluator is proven identical to on-chain <code>eval</code> over its entire input space (C-01).');
  }
  if (s.basis === 'live') {
    return s.localAgrees ? wrap('✓ Local TAP-02 evaluator agrees with the chain (FR-06).') : '';
  }
  if (s.basis === 'recorded') {
    return wrap(`↻ Replayed from a recorded on-chain read (offline snapshot, block ${esc(s.receipt?.blockNumber ?? '')}). Reconnect to evaluate live.`);
  }
  if (s.basis === 'computed') {
    return wrap('∑ Computed from the published rule — proven to match the on-chain circuit over its full 65,536-input space (C-04). This exact input was not read live (offline); reconnect to confirm it on chain.');
  }
  return '';
}

async function runAll(state: AppState, root: HTMLElement) {
  const out = root.querySelector<HTMLElement>('#runall-out')!;
  out.innerHTML = `<h2>All seeded scenarios</h2><p class="muted">Running every scenario against every programme's current version…</p>`;
  const rows: string[] = [];
  for (const p of state.view.programmes) {
    const v = [...p.versions].sort((a, b) => b.index - a.index)[0];
    const spec = specFromVersion(v);
    if (!spec) {
      rows.push(`<tr><td>${esc(p.name)}</td><td>${esc(v.label)}</td><td colspan="4" class="muted">rule spec unavailable to this browser — not evaluated here</td></tr>`);
      continue;
    }
    for (const sc of SCENARIOS) {
      const s = state.client ? await checkLive(state.client, p.processor, v, spec, sc.m, p.name) : checkSnapshot(state.runs as RecordedRun[], p.id, v, spec, sc.m, state.view.meta.rpc);
      rows.push(`<tr><td>${esc(p.name)}</td><td>${esc(v.label)}</td><td>${esc(sc.label)}</td><td>${esc(s.tier ?? '—')}</td><td>${s.expired == null ? '—' : s.expired ? 'expired' : 'active'}</td><td><code>${esc(s.clauseCode ?? '—')}</code></td></tr>`);
    }
  }
  out.innerHTML = `<h2>All seeded scenarios</h2><div class="tablewrap"><table class="archive"><thead><tr><th>Programme</th><th>Version</th><th>Scenario</th><th>Tier</th><th>Expiry</th><th>Clause</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

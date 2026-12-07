/** Home — the pitch in order, then a live mini-check on the page itself (design §7). */
import type { AppState, Screen } from '../state';
import { specFromVersion } from '../state';
import { esc, pill } from '../ui';
import { checkLive, checkSnapshot } from '../../check';

export const HomeScreen: Screen = {
  render(state) {
    const offline = state.source === 'snapshot';
    return `
      <h1>Promises that can't be rewritten.</h1>
      <p class="lede">A loyalty programme, a warranty, a returns policy — each is a promise published by a strong party to a weak one, on a page the strong party controls and can edit at any time. Ironclad publishes the machine-readable rule as an immutable circuit on X Layer, so the operator can change the rules going forward but <em>cannot rewrite what they already promised</em>.</p>

      <div class="mini-check" style="margin-top:var(--sp-5)">
        <div class="row" style="justify-content:space-between">
          <strong>Private check — no wallet, computed in your browser</strong>
          <span id="mini-pill"></span>
        </div>
        <div id="mini" class="small muted" style="margin-top:var(--sp-2)">Evaluating a real circuit…</div>
        <a class="btn primary small" href="#/check" style="margin-top:var(--sp-3)">Check your own standing →</a>
      </div>

      <h2>Why it matters</h2>
      <div class="prose">
        <p>The standard clause in rewards terms reserves the right to modify or cancel the programme at any time, and often to devalue points at the company's discretion. This is not hypothetical:</p>
        <ul>
          <li><strong>Starbucks</strong> changed Stars expiry in May 2025 so points lapse six months after the calendar year earned.</li>
          <li><strong>Dunkin'</strong> introduced 12-month expiry in October 2025 alongside higher redemption thresholds.</li>
          <li>When a programme simply dies — <strong>Drop</strong> dissolved in 2026 — the record of what was promised dies with it.</li>
          <li>Consumer-law guidance tells members the way to challenge a devaluation is to compare the original offer against the current terms. The <strong>CFPB</strong> has treated reducing already-earned points' value without notice as potentially deceptive, suggesting ≥45 days' notice.</li>
        </ul>
        <p class="small muted">Sources as compiled in the Ironclad build workbook §1.1. The real-brand example in this app is an unaffiliated illustration.</p>
      </div>

      <h2>What's inside</h2>
      <div class="grid cols-3">
        <div class="card"><h3>Member check</h3><p class="small">Enter your points and dates; get a tier, an expiry verdict, and the clause that produced it. Free, no wallet, inputs never leave your browser.</p></div>
        <div class="card"><h3>Public archive</h3><p class="small">Every version of every programme's terms, dated, with diffs between consecutive versions and an independent integrity check.</p></div>
        <div class="card"><h3>Immutable proof</h3><p class="small">Circuits are on-chain netlists — anyone can read the wiring and reproduce the result from a raw <code>eth_call</code>, without trusting Ironclad.</p></div>
      </div>

      <h2>How it works, in four steps</h2>
      <ol class="prose">
        <li>An operator writes the rule as a declared terms spec and compiles it to a NAND netlist (checked against the spec over its full input space).</li>
        <li>They tape it out as a TapeOut circuit and append it to their programme in <code>TermsRegistry</code> with an effective date.</li>
        <li>A member evaluates that circuit for free over <code>eth_call</code> and sees their standing and the deciding clause.</li>
        <li>Change the rules? That's a <em>new</em> version plus a dated diff. The old circuit stays on chain, still callable, forever.</li>
      </ol>

      <p class="small muted">${offline ? 'Rendering from the committed offline snapshot.' : `Reading X Layer live at block ${esc(state.view.meta.blockNumber ?? '')}.`} Ironclad proves the rule, not the operator's balance data — see <a href="#/verify">Verify</a> and the limitations note.</p>
    `;
  },

  async mount(state, root) {
    const p = state.view.programmes[0];
    const mini = root.querySelector<HTMLElement>('#mini')!;
    const mp = root.querySelector<HTMLElement>('#mini-pill')!;
    if (!p) return;
    // Newest version whose published rule we can actually evaluate here.
    const v = [...p.versions].sort((a, b) => b.index - a.index).find((x) => specFromVersion(x));
    const spec = v ? specFromVersion(v) : null;
    if (!v || !spec) return;
    const m = { points: 4200, monthsSinceActivity: 7, qualifyingPurchase: true };
    const s = state.client ? await checkLive(state.client, p.processor, v, spec, m, p.name) : checkSnapshot(state.runs, p.id, v, spec, m, state.view.meta.rpc);
    mp.innerHTML = state.source === 'snapshot' ? pill('OFFLINE') : pill(v.integrity);
    if (s.withheld) { mini.innerHTML = `<span class="pill withheld">withheld</span> ${esc(s.withheld.reason)}`; return; }
    mini.innerHTML = `${esc(p.name)} ${esc(v.label)}: a member with 4,200 points, last active 7 months ago, with a qualifying purchase → <strong>${esc(s.tier)}</strong>, ${s.expired ? 'expired' : 'not expired'}, decided by <code>${esc(s.clauseCode)}</code> — “${esc(s.decidedBy ?? '')}”.`;
  },
};

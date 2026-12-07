/** Timeline — per-programme version history, newest first, dated diffs inline (design §7). */
import type { AppState, Screen } from '../state';
import { specFromVersion } from '../state';
import { esc, fmtDate, pill } from '../ui';
import { diff } from '../../terms/diff';

export const TimelineScreen: Screen = {
  render(state, params) {
    const sel = params.get('p') ?? state.view.programmes[0]?.id;
    const options = state.view.programmes.map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    const p = state.view.programmes.find((x) => x.id === sel) ?? state.view.programmes[0];
    if (!p) return `<h1>Timeline</h1><p class="muted">No programmes.</p>`;

    const nodes = [...p.versions].sort((a, b) => b.index - a.index).map((v) => {
      const spec = specFromVersion(v);
      const prevV = p.versions.find((x) => x.index === v.index - 1);
      const prevSpec = prevV ? specFromVersion(prevV) : null;
      const d = spec && prevSpec ? diff(prevSpec, spec) : [];
      const cls = v.integrity !== 'UNCHANGED' ? 'flagged' : v.supersededBy === null ? 'active' : '';
      const body = !spec
        ? `<div class="small muted" style="margin-top:var(--sp-2)">${esc(v.integrityReason ?? 'Published rule not available to this client.')}</div>`
        : prevV
          ? `<div style="margin-top:var(--sp-2)">${d.length ? d.map((e) => `<div class="diffrow"><span>${esc(e.label)}${e.clauseBefore ? ` <span class="small muted">(${esc(e.clauseBefore)}→${esc(e.clauseAfter ?? '')})</span>` : ''}</span><span class="before">${esc(e.before ?? '')}</span><span class="arrow">→</span><span class="after">${esc(e.after ?? '')}</span></div>`).join('') : (prevSpec ? '<span class="small muted">No threshold changes.</span>' : '<span class="small muted">Previous version’s rule is not available here, so no diff is shown.</span>')}</div>`
          : '<div class="small muted" style="margin-top:var(--sp-2)">First published version.</div>';
      return `<li class="tl-node ${cls}">
        <div class="row" style="justify-content:space-between">
          <div class="row"><strong>${esc(v.label)}</strong>${v.supersededBy === null ? '<span class="pill info">current</span>' : '<span class="pill" style="border-color:var(--border);color:var(--text-muted)">superseded</span>'}${pill(v.integrity)}</div>
          <code class="small">effective ${fmtDate(v.effectiveFrom)}</code>
        </div>
        <div class="small muted">circuit #${esc(v.circuitId)} · published ${fmtDate(v.publishedAt)}</div>
        ${body}
      </li>`;
    }).join('');

    return `
      <h1>Timeline</h1>
      <p class="lede">A rule change is a <em>new</em> version plus a dated diff. Every earlier version stays on chain, still callable. “They can change the rules. They cannot change what they already promised.”</p>
      <div class="field" style="max-width:320px"><label for="tl-prog">Programme</label><select id="tl-prog">${options}</select></div>
      ${p.unaffiliatedIllustration ? `<p class="unaffiliated">⚠ ${esc(p.unaffiliatedNotice)}</p>` : ''}
      <ul class="timeline" style="margin-top:var(--sp-5)">${nodes}</ul>
    `;
  },
  mount(state, root) {
    const sel = root.querySelector<HTMLSelectElement>('#tl-prog');
    sel?.addEventListener('change', () => { location.hash = `#/timeline?p=${sel.value}`; });
  },
};

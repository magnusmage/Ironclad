/** Archive — the inspection grid, the centrepiece (design §5). Never empty on load. */
import type { AppState, Screen } from '../state';
import { specFromVersion } from '../state';
import { esc, fmtDate, pill, trunc, hashRow, unaffiliated, bindCopy, download } from '../ui';
import { diff } from '../../terms/diff';
import type { ProgrammeView, VersionView } from '../../view/types';

interface Row { p: ProgrammeView; v: VersionView }

function rows(state: AppState): Row[] {
  const out: Row[] = [];
  for (const p of state.view.programmes) for (const v of p.versions) out.push({ p, v });
  return out;
}

const within90d = (iso: string) => (Date.now() - new Date(iso).getTime()) < 90 * 864e5;

export const ArchiveScreen: Screen = {
  render(state) {
    return `
      <h1>Archive</h1>
      <p class="lede">Every programme × every version: dated, gate-counted, hash-anchored, independently checkable. This is the evidence surface.</p>
      <p class="small muted">Reads pinned to ${state.source === 'chain' ? `block <code>${esc(state.view.meta.blockNumber ?? '')}</code> on ${esc(state.view.meta.rpc)}` : 'the committed offline snapshot'}.</p>
      <div class="quickfilters">
        <button class="chip" id="qf-flagged" aria-pressed="false">Flagged only</button>
        <button class="chip" id="qf-superseded" aria-pressed="false">Superseded only</button>
        <button class="chip" id="qf-recent" aria-pressed="false">Changed in last 90 days</button>
        <span class="spacer" style="flex:1"></span>
        <button class="btn secondary small" id="csv">Export CSV</button>
      </div>
      <div class="tablewrap">
        <table class="archive">
          <thead>
            <tr>
              <th>Programme</th><th>Ver</th><th>Effective from</th><th>Published at</th>
              <th>Circuit</th><th>Gates</th><th>Bytes</th><th>Netlist hash</th><th>Publisher</th><th>Integrity</th>
            </tr>
            <tr class="filters">
              <th><input data-f="prog" placeholder="filter"></th>
              <th><input data-f="ver" placeholder="…"></th>
              <th></th><th></th>
              <th><input data-f="circuit" placeholder="#"></th>
              <th></th><th></th><th></th>
              <th><input data-f="pub" placeholder="0x…"></th>
              <th><select data-f="integrity"><option value="">all</option><option>UNCHANGED</option><option>CHANGED</option><option>UNVERIFIABLE</option></select></th>
            </tr>
          </thead>
          <tbody id="rows"></tbody>
        </table>
      </div>
      <div id="detail"></div>
    `;
  },

  mount(state, root) {
    const tbody = root.querySelector<HTMLElement>('#rows')!;
    const detail = root.querySelector<HTMLElement>('#detail')!;
    const filters: Record<string, string> = {};
    const quick = { flagged: false, superseded: false, recent: false };

    const all = rows(state);
    function filtered(): Row[] {
      return all.filter(({ p, v }) => {
        if (filters.prog && !p.name.toLowerCase().includes(filters.prog.toLowerCase())) return false;
        if (filters.ver && !v.label.toLowerCase().includes(filters.ver.toLowerCase())) return false;
        if (filters.circuit && !v.circuitId.includes(filters.circuit)) return false;
        if (filters.pub && !p.publisher.toLowerCase().includes(filters.pub.toLowerCase())) return false;
        if (filters.integrity && v.integrity !== filters.integrity) return false;
        if (quick.flagged && v.integrity === 'UNCHANGED') return false;
        if (quick.superseded && v.supersededBy === null) return false;
        if (quick.recent && !within90d(v.effectiveFrom)) return false;
        return true;
      });
    }

    function draw() {
      const fr = filtered();
      tbody.innerHTML = fr.map(({ p, v }) => `
        <tr data-p="${esc(p.id)}" data-v="${v.index}">
          <td>${esc(p.name)}${p.unaffiliatedIllustration ? ' <span class="pill caution" title="unaffiliated illustration">illus.</span>' : ''}</td>
          <td>${esc(v.label)}</td>
          <td><code>${fmtDate(v.effectiveFrom)}</code></td>
          <td><code>${fmtDate(v.publishedAt)}</code></td>
          <td><code>#${esc(v.circuitId)}</code></td>
          <td>${v.gateCount}</td>
          <td>${v.netlistBytes}</td>
          <td><code class="hash" title="${esc(v.netlistHash)}">${esc(trunc(v.netlistHash))}</code></td>
          <td><code class="addr" title="${esc(p.publisher)} (self-asserted)">${esc(trunc(p.publisher))}</code></td>
          <td>${pill(v.integrity)}</td>
        </tr>`).join('') || `<tr><td colspan="10" class="muted" style="padding:var(--sp-5)">No rows match the filters.</td></tr>`;
      tbody.querySelectorAll<HTMLElement>('tr[data-p]').forEach((tr) => tr.addEventListener('click', () => openDetail(tr.dataset.p!, Number(tr.dataset.v))));
    }

    function openDetail(pid: string, idx: number) {
      const p = state.view.programmes.find((x) => x.id === pid)!;
      const v = p.versions.find((x) => x.index === idx)!;
      const spec = specFromVersion(v);
      const prev = p.versions.find((x) => x.index === idx - 1);
      const prevSpec = prev ? specFromVersion(prev) : null;
      const d = spec && prevSpec ? diff(prevSpec, spec) : [];
      detail.innerHTML = `
        <div class="card" style="margin-top:var(--sp-5)">
          <div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(p.name)} ${esc(v.label)}</h2>${pill(v.integrity)}</div>
          ${unaffiliated(p.unaffiliatedNotice)}
          ${spec ? '' : `<p class="small" style="color:var(--st-withheld-text)">${esc(v.integrityReason ?? 'Published rule not available to this browser.')}</p>`}
          <dl class="kv" style="margin-top:var(--sp-3)">
            <dt>Circuit</dt><dd><code>#${esc(v.circuitId)}</code> · ${v.gateCount} gates · ${v.netlistBytes} bytes · nIn ${v.nIn} / nOut ${v.nOut}</dd>
            <dt>Netlist hash</dt><dd>${hashRow(v.netlistHash, { truncate: true, label: 'recorded' })}</dd>
            <dt>Effective from</dt><dd><code>${fmtDate(v.effectiveFrom)}</code></dd>
            <dt>Published at</dt><dd><code>${fmtDate(v.publishedAt)}</code></dd>
            <dt>Publisher</dt><dd>${hashRow(p.publisher, { truncate: true })} <span class="small muted">self-asserted (FR-14)</span></dd>
            <dt>Metadata</dt><dd><code>${esc(v.metadataURI)}</code></dd>
          </dl>
          ${spec ? `<h3>Clauses</h3>
          <div class="stack">${Object.entries(spec.clauses).map(([c, t]) => `<div class="clause-card"><span class="code">${esc(c)}</span> ${esc(t)}</div>`).join('')}</div>` : ''}
          ${d.length ? `<h3>Change from ${esc(prev!.label)}</h3>${d.map((e) => `<div class="diffrow"><span>${esc(e.label)}</span><span class="before">${esc(e.before ?? '')}</span><span class="arrow">→</span><span class="after">${esc(e.after ?? '')}</span></div>`).join('')}` : ''}
          <h3>Reproduce without this app</h3>
          <div class="codeblock"><button class="copy" data-copy="cast call ${esc(p.processor)} 'netlist(uint256)(bytes)' ${esc(v.circuitId)} --rpc-url ${esc(state.view.meta.rpc)}">copy</button>cast call ${esc(p.processor)} 'netlist(uint256)(bytes)' ${esc(v.circuitId)} --rpc-url ${esc(state.view.meta.rpc)}</div>
          <div class="row" style="margin-top:var(--sp-3)"><a class="btn ghost small" href="#/verify?p=${esc(pid)}&v=${idx}">Verify →</a><a class="btn ghost small" href="#/timeline?p=${esc(pid)}">Timeline →</a><button class="btn secondary small" id="rowreceipt">Export row (JSON)</button></div>
        </div>`;
      bindCopy(detail);
      detail.querySelector('#rowreceipt')!.addEventListener('click', () => download(`ironclad-${pid}-${v.label}.json`, JSON.stringify({ programme: p.name, version: v.label, ...v }, null, 2)));
      detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    root.querySelectorAll<HTMLInputElement>('[data-f]').forEach((inp) => inp.addEventListener('input', () => { filters[inp.dataset.f!] = inp.value; draw(); }));
    const toggle = (id: keyof typeof quick, btn: string) => { const b = root.querySelector<HTMLButtonElement>(btn)!; b.addEventListener('click', () => { quick[id] = !quick[id]; b.setAttribute('aria-pressed', String(quick[id])); draw(); }); };
    toggle('flagged', '#qf-flagged'); toggle('superseded', '#qf-superseded'); toggle('recent', '#qf-recent');
    root.querySelector('#csv')!.addEventListener('click', () => {
      const header = ['programme', 'version', 'effectiveFrom', 'publishedAt', 'circuitId', 'gates', 'netlistBytes', 'netlistHash', 'publisher', 'integrity'];
      const lines = filtered().map(({ p, v }) => [p.name, v.label, v.effectiveFrom, v.publishedAt, v.circuitId, v.gateCount, v.netlistBytes, v.netlistHash, p.publisher, v.integrity].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','));
      download('ironclad-archive.csv', [header.join(','), ...lines].join('\n'), 'text/csv');
    });

    draw();
  },
};

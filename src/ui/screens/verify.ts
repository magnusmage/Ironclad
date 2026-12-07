/** Verify — independent verification. Deliberately plain and technical (design §7). */
import type { AppState, Screen } from '../state';
import { esc, fmtDate, pill, hashCompare, bindCopy } from '../ui';
import { hashOf } from '../../chain/client';

const u256 = (n: string) => BigInt(n).toString(16).padStart(64, '0');

export const VerifyScreen: Screen = {
  render(state, params) {
    const pid = params.get('p') ?? state.view.programmes[0]?.id;
    const p = state.view.programmes.find((x) => x.id === pid) ?? state.view.programmes[0];
    if (!p) return `<h1>Verify</h1><p class="muted">No programmes.</p>`;
    const vi = Number(params.get('v') ?? [...p.versions].sort((a, b) => b.index - a.index)[0]?.index ?? 0);
    const v = p.versions.find((x) => x.index === vi) ?? p.versions[0];
    const rpc = state.view.meta.rpc;
    const calldata = `0x3fc4be56${u256(v.circuitId)}`;
    const castCmd = `cast call ${p.processor} 'netlist(uint256)(bytes)' ${v.circuitId} --rpc-url ${rpc}`;
    const curlCmd = `curl -s ${rpc} -X POST -H 'content-type: application/json' \\\n  --data '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"${p.processor}","data":"${calldata}"},"latest"]}'`;

    const implChanged = state.view.meta.processorImpl && state.view.meta.processorImplBaseline && state.view.meta.processorImpl.toLowerCase() !== state.view.meta.processorImplBaseline.toLowerCase();

    const progSel = state.view.programmes.map((x) => `<option value="${esc(x.id)}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    const verSel = [...p.versions].sort((a, b) => b.index - a.index).map((x) => `<option value="${x.index}" ${x.index === v.index ? 'selected' : ''}>${esc(x.label)} (#${esc(x.circuitId)})</option>`).join('');

    return `
      <h1>Verify</h1>
      <p class="lede">Reproduce any result without this app. Read the netlist, hash it, compare it to what was recorded at publication. If they differ, the standing is withheld.</p>
      <div class="row">
        <div class="field"><label for="v-prog">Programme</label><select id="v-prog">${progSel}</select></div>
        <div class="field"><label for="v-ver">Version</label><select id="v-ver">${verSel}</select></div>
      </div>

      <div class="card" style="margin-top:var(--sp-4)">
        <div class="row" style="justify-content:space-between"><h2 style="margin:0">Integrity</h2>${pill(v.integrity)}</div>
        ${v.integrity !== 'UNCHANGED' && v.integrityReason ? `<p class="small" style="color:var(--st-withheld-text)">${esc(v.integrityReason)}</p>` : '<p class="small muted">The live netlist hash matches the hash recorded at publication.</p>'}
        <h3>Netlist hash: recorded vs live</h3>
        ${hashCompare(v.netlistHash, v.liveNetlistHash)}
        <p class="small muted">Read ${state.source === 'chain' ? `at block ${esc(state.view.meta.blockNumber ?? '')}` : 'from the committed snapshot'}. <button class="btn ghost small" id="recheck"${state.client ? '' : ' disabled'}>Re-read live now</button></p>
      </div>

      <div class="card">
        <h2>The raw call, by hand</h2>
        <p class="small muted">cast:</p>
        <div class="codeblock"><button class="copy" data-copy="${esc(castCmd)}">copy</button>${esc(castCmd)}</div>
        <p class="small muted" style="margin-top:var(--sp-3)">or plain JSON-RPC:</p>
        <div class="codeblock"><button class="copy" data-copy="${esc(curlCmd)}">copy</button>${esc(curlCmd)}</div>
        <p class="small muted" style="margin-top:var(--sp-3)">Then <code>keccak256</code> of the returned bytes must equal the recorded hash above.</p>
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between"><h2 style="margin:0">Processor implementation</h2>${implChanged ? pill('CHANGED') : pill('OK')}</div>
        <dl class="kv" style="margin-top:var(--sp-2)">
          <dt>Processor</dt><dd><code class="addr">${esc(p.processor)}</code></dd>
          <dt>Current impl</dt><dd><code class="addr">${esc(state.view.meta.processorImpl ?? '—')}</code></dd>
          <dt>Recorded baseline</dt><dd><code class="addr">${esc(state.view.meta.processorImplBaseline ?? '—')}</code></dd>
        </dl>
        <p class="small muted">A changed implementation behind the beacon is a distinct fact from a changed netlist (FR-20) — the two must never be confused. See the <a href="#/stack">Stack</a> screen.</p>
      </div>
    `;
  },

  mount(state, root, params) {
    const pSel = root.querySelector<HTMLSelectElement>('#v-prog');
    const vSel = root.querySelector<HTMLSelectElement>('#v-ver');
    const go = () => { location.hash = `#/verify?p=${pSel!.value}&v=${vSel!.value}`; };
    pSel?.addEventListener('change', () => { location.hash = `#/verify?p=${pSel.value}`; });
    vSel?.addEventListener('change', go);
    bindCopy(root);

    const recheck = root.querySelector<HTMLButtonElement>('#recheck');
    recheck?.addEventListener('click', async () => {
      if (!state.client) return;
      const pid = params.get('p') ?? state.view.programmes[0].id;
      const p = state.view.programmes.find((x) => x.id === pid)!;
      const vi = Number(params.get('v') ?? [...p.versions].sort((a, b) => b.index - a.index)[0].index);
      const v = p.versions.find((x) => x.index === vi)!;
      recheck.textContent = 'reading…';
      const live = await state.client.readNetlist(p.processor as `0x${string}`, BigInt(v.circuitId));
      if (live.ok) {
        const h = hashOf(live.value);
        recheck.textContent = h.toLowerCase() === v.netlistHash.toLowerCase() ? '✓ matches recorded' : '✕ MISMATCH';
      } else recheck.textContent = `read failed (${live.reason})`;
    });
  },
};

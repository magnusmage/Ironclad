/** Stack — live system state (design §7). The cheapest screen; transparency scores. */
import type { AppState, Screen } from '../state';
import { esc, pill, hashRow, bindCopy } from '../ui';

const okb = (wei: string | null | undefined): string => {
  if (!wei) return '—';
  const n = Number(BigInt(wei)) / 1e18;
  return `${n.toLocaleString(undefined, { maximumSignificantDigits: 4 })} OKB`;
};

export const StackScreen: Screen = {
  render(state) {
    const m = state.view.meta;
    const circuits = state.view.programmes.reduce((s, p) => s + p.versions.length, 0);
    const implChanged = m.processorImpl && m.processorImplBaseline && m.processorImpl.toLowerCase() !== m.processorImplBaseline.toLowerCase();
    return `
      <h1>Stack</h1>
      <p class="lede">Everything the app is reading, and from where. Provenance is shown, not implied.</p>
      <div class="row">${state.source === 'chain' ? pill('OK') : pill('OFFLINE')}<span class="small muted">${state.source === 'chain' ? 'Live reads from X Layer.' : 'Rendering from the committed snapshot (RPC unreachable or not configured).'}</span></div>
      <div class="card" style="margin-top:var(--sp-4)">
        <dl class="kv">
          <dt>Chain</dt><dd>X Layer · chainId <code>${esc(m.chainId)}</code> · gas token OKB</dd>
          <dt>RPC</dt><dd><code>${esc(m.rpc)}</code></dd>
          <dt>Pinned block</dt><dd><code>${esc(m.blockNumber ?? '— (snapshot)')}</code></dd>
          <dt>Read at</dt><dd><code>${esc(m.readAt)}</code></dd>
          <dt>Registry</dt><dd>${hashRow(m.registry, { truncate: false })}</dd>
          <dt>Processor</dt><dd>${hashRow(m.processor, { truncate: false })}</dd>
          <dt>Factory</dt><dd>${hashRow(m.factory, { truncate: false })}</dd>
          <dt>Programmes</dt><dd>${state.view.programmes.length}</dd>
          <dt>Circuits (versions)</dt><dd>${circuits}</dd>
          <dt>Tape-out fee</dt><dd><code>${esc(okb(m.tapeoutFee))}</code></dd>
          <dt>Tape name format</dt><dd><code>#&lt;circuitId&gt;@2.&lt;processorNumber&gt;</code> <span class="small muted">area code 2 = X Layer</span></dd>
        </dl>
      </div>
      <div class="card">
        <div class="row" style="justify-content:space-between"><h2 style="margin:0">Processor implementation (FR-20)</h2>${implChanged ? pill('CHANGED') : pill('OK')}</div>
        <dl class="kv" style="margin-top:var(--sp-2)">
          <dt>Current impl</dt><dd><code class="addr">${esc(m.processorImpl ?? '—')}</code></dd>
          <dt>Recorded baseline</dt><dd><code class="addr">${esc(m.processorImplBaseline ?? '—')}</code></dd>
          <dt>State</dt><dd>${implChanged ? '<span style="color:var(--st-withheld-text)">Implementation behind the beacon has changed since baseline.</span>' : 'Unchanged since the recorded baseline.'}</dd>
        </dl>
      </div>
      <div class="card" id="live-probe"><h2>Live probe</h2><p class="muted small" id="probe-out">${state.client ? 'Probing…' : 'Offline — no live probe.'}</p></div>
    `;
  },
  async mount(state, root) {
    bindCopy(root);
    if (!state.client) return;
    const out = root.querySelector<HTMLElement>('#probe-out')!;
    const [cpu, fee, block] = await Promise.all([
      state.client.isCPU(state.config.factory as `0x${string}`, state.config.processor as `0x${string}`),
      state.client.tapeoutFee(state.config.processor as `0x${string}`),
      state.client.pinBlock(),
    ]);
    out.innerHTML = `isCPU(processor) = <strong>${cpu.ok ? String(cpu.value) : `err:${cpu.reason}`}</strong> · TAPEOUT_FEE = <code>${fee.ok ? fee.value.toString() : '—'}</code> wei · head block <code>${block.ok ? block.value.toString() : '—'}</code>`;
  },
};

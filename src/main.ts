/**
 * Ironclad app entry. Loads the view from chain; on any failure falls back to the
 * committed snapshot (FR-15) — fail-closed, never a fabricated standing. The UI is
 * a pure function of the view, so both paths share one renderer.
 */
import './styles/tokens.css';
import './styles/app.css';

import { CONFIG } from './config';
import { makeClient } from './chain/client';
import { buildViewFromChain } from './view/build';
import type { AppState, Screen } from './ui/state';
import type { IroncladView } from './view/types';
import type { RecordedRun } from './check';

import seedView from '../fixtures/seed-programmes.json';
import recordedRuns from '../fixtures/recorded-runs.json';

import { HomeScreen } from './ui/screens/home';
import { CheckScreen } from './ui/screens/check';
import { ArchiveScreen } from './ui/screens/archive';
import { TimelineScreen } from './ui/screens/timeline';
import { VerifyScreen } from './ui/screens/verify';
import { StackScreen } from './ui/screens/stack';
import { PublishScreen } from './ui/screens/publish';
import { esc } from './ui/ui';

const ROUTES: Record<string, { title: string; screen: Screen }> = {
  '/': { title: 'Home', screen: HomeScreen },
  '/check': { title: 'Check', screen: CheckScreen },
  '/archive': { title: 'Archive', screen: ArchiveScreen },
  '/timeline': { title: 'Timeline', screen: TimelineScreen },
  '/verify': { title: 'Verify', screen: VerifyScreen },
  '/stack': { title: 'Stack', screen: StackScreen },
  '/publish': { title: 'Publish', screen: PublishScreen },
};
const NAV = ['/', '/check', '/archive', '/timeline', '/verify', '/stack', '/publish'];

async function loadState(): Promise<AppState> {
  try {
    const client = makeClient(CONFIG.rpcUrls, CONFIG.registry as `0x${string}`);
    const view = await buildViewFromChain(client, CONFIG);
    if (view.programmes.length === 0) throw new Error('no programmes on chain');
    return { view, runs: recordedRuns as unknown as RecordedRun[], client, source: 'chain', config: CONFIG };
  } catch (e) {
    console.warn('[ironclad] live read failed, using offline snapshot:', e);
    return { view: seedView as unknown as IroncladView, runs: recordedRuns as unknown as RecordedRun[], client: null, source: 'snapshot', config: CONFIG };
  }
}

function parseHash(): { path: string; params: URLSearchParams } {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { path: path || '/', params: new URLSearchParams(query) };
}

function shell(state: AppState, body: string, path: string): string {
  const banner = state.source === 'snapshot'
    ? `<div class="banner snapshot" role="status">◆ OFFLINE SNAPSHOT — the chain was unreachable; rendering recorded data from the committed fixture. Standings are replayed from recorded on-chain reads, or computed from the published rule (proven to match the on-chain circuit, C-04) and labelled as such — never fabricated, never passed off as a live read.</div>`
    : '';
  const nav = NAV.map((p) => `<a href="#${p}" ${p === path ? 'aria-current="page"' : ''}>${esc(ROUTES[p].title)}</a>`).join('');
  return `
    ${banner}
    <header class="topbar">
      <a class="brand" href="#/"><span class="seal">◆</span> Ironclad <small>promises that can't be rewritten</small></a>
      <nav class="screens" aria-label="Screens">${nav}</nav>
      <span class="spacer"></span>
      <button class="theme-toggle" id="theme" aria-label="Toggle dark mode">◐</button>
    </header>
    <main class="page">${body}</main>
    <footer class="foot">Ironclad · X Layer chainId 196 · ${state.source === 'chain' ? `live @ block ${esc(state.view.meta.blockNumber ?? '')}` : 'offline snapshot'} · registry <code>${esc(state.view.meta.registry)}</code> · Ironclad proves the rule, not the operator's balance data (v2).</footer>
  `;
}

function route(state: AppState) {
  const app = document.getElementById('app')!;
  const { path, params } = parseHash();
  const match = ROUTES[path] ?? ROUTES['/'];
  app.innerHTML = shell(state, `<div class="loading">Loading…</div>`, path);
  try {
    const main = app.querySelector<HTMLElement>('main.page')!;
    main.innerHTML = match.screen.render(state, params);
    match.screen.mount?.(state, main, params);
  } catch (e) {
    const main = app.querySelector<HTMLElement>('main.page')!;
    main.innerHTML = `<div class="card standing withheld"><strong>Screen error</strong><p class="small">${esc(e instanceof Error ? e.message : String(e))}</p></div>`;
    console.error(e);
  }
  wireChrome(state);
  document.getElementById('app')!.setAttribute('aria-busy', 'false');
}

function wireChrome(_state: AppState) {
  const t = document.getElementById('theme');
  t?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', cur);
    localStorage.setItem('ironclad-theme', cur);
  });
}

async function main() {
  const saved = localStorage.getItem('ironclad-theme');
  if (saved) document.documentElement.setAttribute('data-theme', saved);
  const app = document.getElementById('app')!;
  app.innerHTML = `<div class="loading">Reading X Layer…</div>`;
  const state = await loadState();
  const rerender = () => route(state);
  // Let the operator Publish screen refresh the live view after appending a version.
  state.reload = async () => {
    const client = state.client ?? makeClient(CONFIG.rpcUrls, CONFIG.registry as `0x${string}`);
    const view = await buildViewFromChain(client, CONFIG);
    state.view = view;
    state.client = client;
    state.source = 'chain';
    rerender();
  };
  window.addEventListener('hashchange', rerender);
  rerender();
}

main();

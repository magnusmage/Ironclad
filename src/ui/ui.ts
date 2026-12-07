/**
 * Shared UI helpers and components (design §4). Plain strings + a tiny escape;
 * no framework (impl §4). Status is driven only by semantic tokens and every
 * pill carries text + an icon shape so colour is never the only signal (§2.2).
 */
import type { IntegrityState } from '../view/types';

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

export const fmtDate = (iso: string | null): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return esc(iso);
  return d.toISOString().slice(0, 10) + ' UTC';
};

export const trunc = (s: string, head = 10, tail = 8): string =>
  s && s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s;

export function pill(state: IntegrityState | 'OFFLINE' | 'OK'): string {
  const map: Record<string, { cls: string; ic: string; label: string }> = {
    UNCHANGED: { cls: 'verified', ic: '✓', label: 'UNCHANGED' },
    CHANGED: { cls: 'withheld', ic: '✕', label: 'CHANGED' },
    UNVERIFIABLE: { cls: 'withheld', ic: '?', label: 'UNVERIFIABLE' },
    OFFLINE: { cls: 'caution', ic: '◆', label: 'OFFLINE SNAPSHOT' },
    OK: { cls: 'verified', ic: '✓', label: 'OK' },
  };
  const m = map[state] ?? map.UNVERIFIABLE;
  return `<span class="pill ${m.cls}" role="status"><span class="ic" aria-hidden="true">${m.ic}</span>${esc(m.label)}</span>`;
}

/** Monospace value with a copy button (design §4 hash row). */
export function hashRow(value: string, opts: { truncate?: boolean; mismatch?: boolean; label?: string } = {}): string {
  const shown = opts.truncate ? trunc(value) : value;
  return `<span class="hashrow">${opts.label ? `<span class="small">${esc(opts.label)}</span>` : ''}<code class="hash${opts.mismatch ? ' mismatch' : ''}" title="${esc(value)}">${esc(shown)}</code><button class="copy" data-copy="${esc(value)}" aria-label="Copy ${esc(opts.label ?? 'value')}">copy</button></span>`;
}

/** Two aligned hashes with differing characters marked (design §4, DR-03). */
export function hashCompare(recorded: string, live: string | null): string {
  const a = recorded.toLowerCase();
  const b = (live ?? '').toLowerCase();
  const markedLive = live
    ? [...b].map((ch, i) => (a[i] !== ch ? `<b>${esc(ch)}</b>` : esc(ch))).join('')
    : '<span class="muted">— unread —</span>';
  return `<div class="hashcompare">
    <div class="line"><span class="lab">recorded</span><code class="hash">${esc(a)}</code></div>
    <div class="line"><span class="lab">live</span><code class="hash chardiff">${markedLive}</code></div>
  </div>`;
}

export function unaffiliated(notice?: string): string {
  if (!notice) return '';
  return `<p class="unaffiliated" role="note">⚠ ${esc(notice)}</p>`;
}

/** Wire up copy buttons within a container after render. */
export function bindCopy(root: ParentNode): void {
  root.querySelectorAll<HTMLButtonElement>('button.copy[data-copy]').forEach((b) => {
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      try { await navigator.clipboard.writeText(b.dataset.copy ?? ''); } catch { /* clipboard may be blocked */ }
      b.classList.add('copied'); const t = b.textContent; b.textContent = 'copied';
      setTimeout(() => { b.classList.remove('copied'); b.textContent = t; }, 1200);
    });
  });
}

export function download(filename: string, text: string, type = 'application/json'): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

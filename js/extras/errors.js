// Error boundary: ring buffer in sessionStorage + a recovery banner in #x-banner.
import { classifyError, pushError, formatDiagnostics } from '../lib/errlog.js';

const KEY = 'ttak.x.errors';

function load() {
  try { return JSON.parse(sessionStorage.getItem(KEY)) || []; } catch { return []; }
}
function save(list) {
  try { sessionStorage.setItem(KEY, JSON.stringify(list)); } catch {}
}

export function currentEnv() {
  return { 주소: location.origin + location.pathname, 브라우저: navigator.userAgent, 화면: `${innerWidth}x${innerHeight}`, 시각: new Date().toISOString() };
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function render(box) {
  box.textContent = '';
  const wrap = el('div', 'x-flag');
  wrap.setAttribute('role', 'alert');
  wrap.append(el('p', 'x-panel__title', '문제가 생겼어요. 입력한 내용은 이 브라우저에 그대로 있어요.'));
  const actions = el('div', 'x-actions');
  const retry = el('button', 'btn btn--primary', '다시 시도');
  retry.type = 'button';
  retry.addEventListener('click', () => location.reload());
  const copy = el('button', 'btn', '진단 정보 복사');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    const text = formatDiagnostics({ errors: load(), checks: [], env: currentEnv() });
    try { await navigator.clipboard.writeText(text); copy.textContent = '복사했어요'; } catch { copy.textContent = '복사하지 못했어요'; }
  });
  const safe = el('button', 'btn', '안전 모드로 열기');
  safe.type = 'button';
  safe.addEventListener('click', () => {
    const u = new URL(location.href);
    u.searchParams.set('safe', '1');
    location.href = u.toString();
  });
  actions.append(retry, copy, safe);
  wrap.append(actions);
  box.append(wrap);
  box.hidden = false;
}

export function mount() {
  try {
    const box = document.getElementById('x-banner');
    if (!box) return;
    const record = (e) => {
      try {
        save(pushError(load(), { time: new Date().toISOString(), ...e }));
        render(box);
      } catch {}
    };
    window.addEventListener('error', (ev) => {
      try {
        const info = { message: ev.message, filename: ev.filename, stack: ev.error && ev.error.stack };
        if (classifyError(info, location.origin) !== 'app') return;
        record({ ...info, line: ev.lineno });
      } catch {}
    });
    window.addEventListener('unhandledrejection', (ev) => {
      try {
        const r = ev.reason;
        const info = { message: (r && r.message) || String(r), filename: '', stack: r && r.stack };
        if (classifyError(info, location.origin) !== 'app') return;
        record(info);
      } catch {}
    });
    if (load().length) render(box);
  } catch (e) {
    console.warn('errors extra failed', e);
  }
}

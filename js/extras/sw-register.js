// Offline readiness + 외부 요청 counter in #x-net. Registers ./sw.js on https/localhost only.
import { countExternal } from '../lib/netmeter.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.textContent = text;
  return e;
}

async function removeWorker() {
  const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
  const scope = new URL('./', location.href).href;
  await Promise.all(regs.filter((r) => r.scope === scope).map((r) => r.unregister()));
  if (window.caches) {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('ttak-')).map((k) => caches.delete(k)));
  }
}

function render(box, ready) {
  box.textContent = '';
  const offline = navigator.onLine === false;
  if (offline) box.append(el('p', 'x-hint', '지금 오프라인이에요. AI로 만들기만 쉬고 나머지는 그대로 돼요.'));
  else if (ready) box.append(el('p', 'x-hint', '오프라인 준비 완료 — 인터넷이 끊겨도 진도선 찾기, AI 없이 정리, 퀴즈가 돼요.'));
  const { external, hosts } = countExternal(performance.getEntriesByType('resource'), location.origin);
  box.append(el('p', 'x-hint', `브라우저에서 외부로 직접 보낸 요청: ${external}건` + (external > 0 ? ` (${hosts.join(', ')})` : '')));
  const local = performance.getEntriesByType('resource').filter(e=>e.name.startsWith(location.origin+'/api/')).length;
  if (local) box.append(el('p', 'x-hint', `이 PC의 AI 연결 요청: ${local}건 (상태 확인 포함). OpenCode와 구독 프로그램의 외부 통신은 직접 요청 수에 포함되지 않아요.`));
  box.hidden = false;
}

export function mount() {
  try {
    const box = document.getElementById('x-net');
    const q = new URLSearchParams(location.search);
    const off = q.get('nosw') === '1' || q.get('safe') === '1';
    const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    const okHost = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    let ready = false;
    const draw = () => { try { if (box) render(box, ready); } catch {} };
    if (off) {
      removeWorker().catch(() => {});
    } else if (sw && okHost) {
      sw.register('./sw.js', { scope: './', updateViaCache: 'none' })
        .then(() => sw.ready)
        .then((reg) => { ready = !!reg.active; draw(); })
        .catch(() => {});
    }
    draw();
    try { new PerformanceObserver(draw).observe({ type: 'resource', buffered: true }); } catch {}
    window.addEventListener('online', draw);
    window.addEventListener('offline', draw);
  } catch (e) {
    console.warn('sw-register failed', e);
  }
}

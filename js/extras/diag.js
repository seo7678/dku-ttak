// 자가 점검: renders into #x-diag, runs on click or ?diag=1.
import { runSelfChecks, probeBuiltinAI } from '../lib/selfcheck.js';
import { formatDiagnostics } from '../lib/errlog.js';

const AI_WORD = { none: '없음', unavailable: '지원 안 함', downloadable: '받을 수 있음', downloading: '받을 수 있음', available: '사용 가능', error: '지원 안 함' };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

async function runAll() {
  const [{ analyzeLecture }, { verifyGuide }, D, res] = await Promise.all([
    import('../lib/pipeline.js'),
    import('../lib/verify.js'),
    import('../data/demo-lecture.js'),
    fetch('data/demo-guide.json'),
  ]);
  if (!res.ok) throw new Error(`예시 복습 노트를 불러오지 못했어요 (${res.status})`);
  const demoGuide = await res.json();
  return runSelfChecks({ demo: { slidesText: D.DEMO_SLIDES_TEXT, notesText: D.DEMO_NOTES }, demoGuide, pipeline: { analyzeLecture }, verifyGuide });
}

export function mount() {
  try {
    const box = document.getElementById('x-diag');
    if (!box) return;
    const out = el('div');
    const btn = el('button', 'btn', '지금 점검하기');
    btn.type = 'button';
    const copy = el('button', 'btn btn--ghost', '진단 정보 복사');
    copy.type = 'button';
    copy.hidden = true;
    box.append(el('p', 'x-hint', '이 브라우저에서 예시 수업으로 핵심 규칙이 지금도 잘 동작하는지 확인해요. 내 입력은 쓰지 않아요.'), el('div', 'x-actions'), out);
    box.querySelector('.x-actions').append(btn, copy);
    let checks = [];
    let ai = 'none';
    const run = async () => {
      btn.disabled = true;
      try {
        checks = await runAll();
        ai = await probeBuiltinAI();
        out.textContent = '';
        const ok = checks.filter((c) => c.ok === true).length;
        const panel = el('div', checks.every((c) => c.ok === true) ? 'x-panel' : 'x-flag');
        const kv = el('p', 'x-kv');
        kv.append(el('span', 'x-kv__num', `${checks.length}개 중 ${ok}개 통과`));
        panel.append(kv);
        const ul = el('ul');
        for (const c of checks) ul.append(el('li', null, `${c.ok === true ? '통과' : c.ok === false ? '실패' : '건너뜀'} · ${c.label}${c.ok === true || !c.detail ? '' : ` (${c.detail})`}`));
        panel.append(ul, el('p', 'x-hint', `브라우저 내장 AI(한국어): ${AI_WORD[ai] || '지원 안 함'} (이 앱은 쓰지 않아요)`));
        out.append(panel);
        copy.hidden = false;
      } catch (e) {
        out.textContent = '';
        out.append(el('p', 'x-flag', '점검을 실행하지 못했어요. 페이지를 새로 고친 뒤 다시 눌러 주세요.'));
      } finally {
        btn.disabled = false;
      }
    };
    btn.addEventListener('click', run);
    copy.addEventListener('click', async () => {
      let errors = [];
      try { errors = JSON.parse(sessionStorage.getItem('ttak.x.errors')) || []; } catch {}
      const text = formatDiagnostics({ errors, checks, env: { 주소: location.origin + location.pathname, 브라우저: navigator.userAgent, 내장AI: ai } });
      try { await navigator.clipboard.writeText(text); copy.textContent = '복사했어요'; } catch { copy.textContent = '복사하지 못했어요'; }
    });
    box.hidden = false;
    if (new URLSearchParams(location.search).get('diag') === '1') {
      const d = box.closest('details');
      if (d) d.open = true;
      run();
    }
  } catch (e) {
    console.warn('diag extra failed', e);
  }
}

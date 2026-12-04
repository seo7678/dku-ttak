// 검증 성적표: shows what verify.js caught, and lets you feed it a deliberately wrong AI reply.
import { buildQualityReport, poisonGuide } from '../lib/quality.js';

const TRAP_LABEL = '예시 (틀린 답안 실험)';
const DEMO_LABEL = '예시 (미리 만든 결과)';

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

export function mount() {
  try {
    const host = document.getElementById('x-quality');
    if (!host) return;
    let ready = null;
    const use = (text, engine) => document.dispatchEvent(new CustomEvent('ttak:use-guide', { detail: { text, engine } }));

    const parent = host.parentNode, anchor = document.getElementById('guide-root');
    host.classList.add('no-print');
    let handledGuide = null;
    const onReady = (e) => {
      try { ready = e.detail; } catch (err) { console.warn('quality ready failed', err); }
    };
    const onGuide = (e) => {
      try {
        if (e.detail && e.detail === handledGuide) return;
        handledGuide = e.detail;
        render(host, e.detail, ready, use);
        place(host, parent, anchor);
      } catch (err) {
        console.warn('quality panel failed', err);
        host.hidden = true;
      }
    };
    document.addEventListener('ttak:ready', onReady);
    document.addEventListener('ttak:guide', onGuide);
    const L = window.__ttakLast || {};
    if (L.ready) onReady({ detail: L.ready });
    if (L.guide) onGuide({ detail: L.guide });
  } catch (err) {
    console.warn('quality mount failed', err);
  }
}

// Put the scorecard right under the guide header (title + 만든 방법 line); keep it where it is if the header is missing.
function place(host, parent, anchor) {
  const head = document.querySelector('#guide-root .guide-head');
  if (head) { head.after(host); return; }
  if (!host.isConnected && parent && anchor && anchor.parentNode === parent) parent.insertBefore(host, anchor);
}

function render(host, d, ready, use) {
  host.textContent = '';
  if (!d || !d.guide) { host.hidden = true; return; }
  const same = ready && ready.course === d.course && ready.week === d.week;
  const lines = same ? ready.promptInput?.coverage?.emphasis : undefined;
  const r = buildQualityReport({ guide: d.guide, verify: d.verify, progress: d.progress, total: d.total, emphasisLines: Array.isArray(lines) ? lines : undefined });
  const demo = d.guide.demo === true || String(d.engine || '').startsWith('예시');
  const isTrap = String(d.guide.engine || '').startsWith(TRAP_LABEL);

  const box = el('section', 'x-panel');
  box.setAttribute('aria-label', '검증 성적표');
  box.append(el('h2', 'x-panel__title', demo ? '검증 성적표 (예시)' : '검증 성적표'));
  box.append(el('p', 'x-hint', 'AI 안 씀 · 정해진 규칙으로 대조'));

  const row = (num, text) => {
    const p = el('div', 'x-kv');
    p.append(el('span', 'x-kv__num', String(num)), el('span', '', text));
    return p;
  };
  const line = (text) => el('p', '', text);
  const pct = Math.round(r.supportRate * 100);
  const { pages, sentences: s, emphasis, quiz } = r;

  if (pages.taught > 0) {
    box.append(row(`${pages.covered}/${pages.taught}쪽`, pages.missing.length ? `진도선 안 쪽 중 일부가 빠졌어요 · 빠진 쪽: ${pages.missing.join(', ')}` : '진도선 안 쪽을 모두 정리했어요'));
  } else {
    box.append(line('진도선 안에 정리할 쪽이 없어요'));
  }
  box.append(line(pages.droppedBeyond ? `진도선 밖 내용 ${pages.droppedBeyond}건을 뺐어요` : '진도선 밖 내용은 없었어요'));
  box.append(row(`${pct}%`, `문장 ${s.total}개 중 ${s.slide + s.note}개가 교안·필기에 근거가 있어요`));
  if (s.ai) box.append(line(`AI 보충 ${s.ai}문장 — 교재로 확인하세요`));
  if (s.downgraded) box.append(line(`근거가 맞지 않아 AI 보충으로 내린 문장 ${s.downgraded}개`));
  box.append(line(emphasis.total ? `강조 필기 ${emphasis.total}개 중 ${emphasis.reflected}개가 노트에 들어갔어요` : '강조 표시한 필기는 없었어요'));
  box.append(line(`퀴즈 ${quiz.total}문제 중 ${quiz.inside}문제가 진도선 안에서 나왔어요`));

  const flag = el('div', 'x-flag', r.verdict === 'pass' ? '확인 끝 — 그대로 복습해도 돼요' : `확인이 필요한 곳이 ${r.reasons.length}군데 있어요`);
  box.append(flag);

  const actions = el('div', 'x-actions');
  if (demo && !isTrap) {
    const b = el('button', 'btn', '일부러 틀린 AI 답안 넣어 보기 (예시)');
    b.type = 'button';
    b.addEventListener('click', () => use(JSON.stringify({ ...poisonGuide(d.guide, d.progress), recall_questions: d.guide.questions }), TRAP_LABEL));
    actions.append(b);
    box.append(el('p', 'x-hint', '안 배운 쪽 설명, 없는 근거 번호, 지어낸 필기를 섞은 답안이에요. 규칙이 무엇을 잡는지 보세요.'));
  }
  if (isTrap) {
    const b = el('button', 'btn btn--primary', '원래 예시로 돌아가기');
    b.type = 'button';
    b.addEventListener('click', async () => {
      try {
        const res = await fetch('data/demo-guide.json');
        use(await res.text(), DEMO_LABEL);
      } catch (err) { console.warn('quality restore failed', err); }
    });
    actions.append(b);
  }
  if (actions.childNodes.length) box.append(actions);
  host.append(box);
  host.hidden = false;
}

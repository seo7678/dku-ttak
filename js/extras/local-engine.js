// 로컬 engine panel (#x-local): builds the review note without AI and hands it to the app as a guide.
import { buildLocalGuide } from '../lib/localguide.js';
import { probeBuiltinAI } from '../lib/selfcheck.js';

const T = {
  title: 'AI 없이 정리하기 (교안·필기 정리본)',
  body: 'AI 계정도 인터넷도 필요 없어요. 진도선 안쪽의 교안 문장과 내 필기를 쪽별로 묶고, 빈칸 퀴즈를 만들어요. 새로 지어낸 문장은 하나도 없어요.',
  hint: '설명을 풀어 써 주지는 않아요. 풀어 쓴 설명이 필요하면 AI 방식을 쓰세요.',
  button: 'AI 없이 복습 노트 만들기',
  fallback: 'AI 연결이 안 됐어요. 진도선은 그대로예요 — AI 없이 먼저 정리해 둘 수 있어요.',
  inkOnly: '손필기 그림은 이 방식으로 읽지 못해요. 교안 문장만으로 정리해요.',
  probe: '이 브라우저의 내장 AI는 아직 한국어를 지원하지 않아서 쓰지 않아요.',
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function mount() {
  try {
    const root = document.getElementById('x-local');
    if (!root) return;
    let input = null;

    const panel = el('div', 'x-panel');
    const title = el('h3', 'x-panel__title', T.title);
    const body = el('p', 'x-hint', T.body);
    const hint = el('p', 'x-hint', T.hint);
    const inkNote = el('p', 'x-hint', T.inkOnly);
    inkNote.hidden = true;
    const probe = el('p', 'x-hint', T.probe);
    probe.hidden = true;
    const flag = el('div', 'x-flag', T.fallback);
    flag.setAttribute('role', 'status');
    flag.hidden = true;
    const actions = el('div', 'x-actions');
    const btn = el('button', 'btn btn--primary', T.button);
    btn.type = 'button';
    actions.append(btn);
    panel.append(title, flag, body, hint, inkNote, probe, actions);
    root.append(panel);

    probeBuiltinAI().then((r) => { probe.hidden = r === 'available'; }, () => { probe.hidden = false; });

    document.addEventListener('ttak:ready', (e) => {
      try {
        input = e.detail && e.detail.promptInput;
        if (!input) return;
        const typed = (input.notes || []).some((n) => !n.preview);
        inkNote.hidden = !(input.ink && input.ink.pages && input.ink.pages.length && !typed);
        root.hidden = false;
      } catch (err) { console.warn('local-engine ready failed', err); }
    });

    document.addEventListener('ttak:engine-error', () => {
      try {
        if (!input) return;
        root.hidden = false;
        flag.hidden = false;
        btn.focus();
      } catch (err) { console.warn('local-engine error handler failed', err); }
    });

    btn.addEventListener('click', () => {
      try {
        if (!input) return;
        const guide = buildLocalGuide(input);
        document.dispatchEvent(new CustomEvent('ttak:use-guide', { detail: { text: JSON.stringify(guide), engine: 'AI 없이 정리 (교안·필기 정리본)' } }));
      } catch (err) { console.warn('local-engine run failed', err); }
    });
  } catch (err) {
    console.warn('local-engine mount failed', err);
  }
}

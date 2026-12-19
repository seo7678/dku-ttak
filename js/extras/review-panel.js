// 쌓아 두고 다시 보기 + 시험 범위 모으기. Deck lives in localStorage['ttak.v3.deck'].
import { notifyStorageFull } from '../ui/dom.js';
import { DECK_KEY, loadDeck, addQuiz, grade, dueCards, examSet, examCards, stats, localYmd, cardId } from '../lib/srs.js';

let deck = { v: 1, cards: {} };
let last = { course: '', week: 1, demo: false };
let exam = { course: '', from: null, to: null };
const MOUNTS = ['x-review-home', 'x-review-quiz'];
let mountId = 'home'; // makes ids unique per mount

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const today = () => localYmd();
function save() { try { localStorage.setItem(DECK_KEY, JSON.stringify(deck)); } catch { notifyStorageFull(); } }
function load() { try { deck = loadDeck(localStorage.getItem(DECK_KEY)); } catch { deck = loadDeck(null); } }

let handledGuide = null, handledQuiz = null;
function ingestGuide(d) {
  if (d === handledGuide) return;
  handledGuide = d;
  const g = d.guide || {};
  const demo = d.engine === 'demo' || g.demo === true;
  const course = String((d.course ?? g.course) || '') || '예시 과목';
  const week = Number(d.week ?? g.week) || 1;
  last = { course, week, demo };
  const quiz = (d.verify && d.verify.questions) || g.questions || [];
  deck = addQuiz(deck, { course, week, quiz, demo, today: today() });
  save();
  render();
}

function onQuizDone(d) {
  if (d === handledQuiz) return;
  handledQuiz = d;
  const qz = d.quiz;
  // 보관함에서 퀴즈에 바로 들어오면 마지막으로 읽은 노트와 과목이 다를 수 있다.
  const { course, week } = d.guide || last;
  if (!qz || !course) return;
  const t = today();
  let changed = false;
  for (const q of qz.questions || []) {
    const m = qz.first && qz.first[q.qid];
    if (!m) continue;
    const id = cardId(course, week, q.question);
    const c = deck.cards[id];
    if (!c) continue;
    deck = { v: 1, cards: { ...deck.cards, [id]: grade(c, m, t) } };
    changed = true;
  }
  if (changed) { save(); render(); }
}

function panel() {
  const t = today();
  const s = stats(deck, t);
  const hasDemo = Object.values(deck.cards).some((c) => c.demo);
  const kids = [el('h2', { class: 'x-panel__title' }, '쌓아 두고 다시 보기')];
  if (hasDemo) kids.push(el('p', { class: 'x-hint' }, '예시 수업 문제예요. 내 수업을 넣으면 사라져요.'));
  if (s.due) {
    kids.push(el('div', { class: 'x-kv' }, el('span', {}, '오늘 다시 볼 문제'), el('span', { class: 'x-kv__num' }, `${s.due}개`), el('span', {}, `· 전체 ${s.total}개`)));
    kids.push(el('div', { class: 'x-actions' }, el('button', { type: 'button', class: 'btn btn--primary', onclick: () => session(dueCards(deck, t)) }, '오늘 것 풀기')));
  } else {
    const future = Object.values(deck.cards).map((c) => c.due).filter((d) => d > t).sort();
    const nd = future[0];
    const n = future.filter((d) => d === nd).length;
    const [, mm, dd] = (nd || '').split('-').map(Number);
    kids.push(el('p', {}, nd ? `오늘 다시 볼 문제는 없어요 · 다음 복습 ${mm}월 ${dd}일 ${n}개` : '오늘 다시 볼 문제는 없어요'));
  }
  kids.push(el('p', { class: 'x-hint' }, '틀린 문제는 내일, 맞힌 문제는 3일 → 1주 → 2주 → 한 달 뒤에 다시 나와요.'));
  kids.push(examBox(s));
  return el('section', { class: 'x-panel', 'aria-label': '쌓아 두고 다시 보기' }, kids);
}

function examBox(s) {
  const box = el('div', { class: 'x-flag' });
  if (!s.courses.find((c) => c.course === exam.course)) { exam.course = s.courses[0].course; exam.from = exam.to = null; }
  const cs = s.courses.find((c) => c.course === exam.course);
  const weeks = cs.weeks;
  if (!weeks.includes(exam.from)) exam.from = weeks[0];
  if (!weeks.includes(exam.to)) exam.to = weeks[weeks.length - 1];
  if (exam.from > exam.to) exam.to = exam.from;
  const range = { course: exam.course, fromWeek: exam.from, toWeek: exam.to };
  const all = examCards(deck, range);
  const nx = all.filter((c) => c.log.length && c.log[c.log.length - 1][1] === 'x').length;
  const rerender = () => render();
  const cSel = el('select', { id: `x-exam-course-${mountId}` }, s.courses.map((c) => el('option', { value: c.course, selected: c.course === exam.course ? true : null }, c.course)));
  cSel.addEventListener('change', () => { exam = { course: cSel.value, from: null, to: null }; rerender(); });
  const wOpts = (cur) => weeks.map((w) => el('option', { value: w, selected: w === cur ? true : null }, `${w}주차`));
  const fSel = el('select', { id: `x-exam-from-${mountId}`, 'aria-label': '시작 주차' }, wOpts(exam.from));
  const tSel = el('select', { id: `x-exam-to-${mountId}`, 'aria-label': '끝 주차' }, wOpts(exam.to));
  fSel.addEventListener('change', () => { exam.from = Number(fSel.value); rerender(); });
  tSel.addEventListener('change', () => { exam.to = Number(tSel.value); rerender(); });
  box.append(
    el('h3', { class: 'x-panel__title' }, '시험 범위 모으기'),
    el('div', { class: 'field' }, el('label', { for: `x-exam-course-${mountId}` }, '과목'), cSel),
    weeks.length < 2
      ? el('p', {}, `${weeks[0]}주차`)
      : el('div', { class: 'field' }, el('span', { class: 'x-exam-range' }, `${exam.from}주차 ~ ${exam.to}주차`), el('div', { class: 'x-actions' }, el('label', { for: `x-exam-from-${mountId}`, class: 'x-exam-lab' }, '시작 주차', fSel), el('label', { for: `x-exam-to-${mountId}`, class: 'x-exam-lab' }, '끝 주차', tSel))),
    el('p', { class: 'x-hint' }, `배운 범위 안 문제 ${all.length}개${nx ? ` (✕였던 것 ${nx}개 먼저)` : ''}`),
    el('div', { class: 'x-actions' }, el('button', { type: 'button', class: 'btn', disabled: all.length ? null : true, onclick: () => session(examSet(deck, range)) }, '틀린 것부터 풀기')),
  );
  return box;
}

function render() {
  try {
    const has = Object.keys(deck.cards).length > 0;
    for (const id of MOUNTS) {
      const m = document.getElementById(id);
      if (!m) continue;
      m.replaceChildren();
      m.hidden = !has;
      mountId = id.replace('x-review-', '');
      if (has) m.append(panel());
    }
  } catch (e) { console.warn('review panel render failed', e); }
}

let dlg = null;
function session(list) {
  try {
    if (!list.length) return;
    if (dlg) dlg.remove();
    dlg = el('dialog', { class: 'x-dialog', 'aria-label': '쌓아 두고 다시 보기' });
    document.body.append(dlg);
    const cnt = { o: 0, t: 0, x: 0 };
    let i = 0;
    const close = () => { try { dlg.close(); } catch {} dlg.remove(); dlg = null; render(); };
    const step = () => {
      dlg.replaceChildren();
      if (i >= list.length) {
        dlg.append(el('p', { class: 'x-kv__num' }, `${list.length}문제 중 ○ ${cnt.o} · △ ${cnt.t} · ✕ ${cnt.x}`),
          el('div', { class: 'x-actions' }, el('button', { type: 'button', class: 'btn btn--primary', onclick: close }, '닫기')));
        return;
      }
      const c = list[i];
      const ta = el('textarea', { placeholder: '내 답을 먼저 써 보세요', 'aria-label': '내 답' });
      const ans = el('div', { class: 'x-flag', hidden: true }, c.a);
      const gradeBtns = el('div', { class: 'x-actions', hidden: true },
        [['o', '○ 맞았어요'], ['t', '△ 애매해요'], ['x', '✕ 틀렸어요']].map(([g, label]) => el('button', { type: 'button', class: 'btn', onclick: () => {
          cnt[g]++;
          const cur = deck.cards[c.id] || c;
          deck = { v: 1, cards: { ...deck.cards, [c.id]: grade(cur, g, today()) } };
          save(); i++; step();
        } }, label)));
      const rev = el('button', { type: 'button', class: 'btn btn--primary', onclick: () => { ans.hidden = false; gradeBtns.hidden = false; rev.hidden = true; ta.readOnly = true; } }, '정답 보기');
      dlg.append(
        c.demo ? el('p', { class: 'x-hint' }, '예시 수업 문제예요. 내 수업을 넣으면 사라져요.') : null,
        el('p', { class: 'x-hint' }, `${c.week}주차 · ${c.slide ?? '-'}쪽 (${i + 1}/${list.length})`),
        el('p', {}, c.q), ta, el('div', { class: 'x-actions' }, rev), ans, gradeBtns,
        el('div', { class: 'x-actions' }, el('button', { type: 'button', class: 'btn btn--ghost', onclick: close }, '그만하기')));
      ta.focus();
    };
    step();
    dlg.addEventListener('cancel', () => setTimeout(close));
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  } catch (e) { console.warn('review session failed', e); }
}

export function mount() {
  try {
    load();
    render();
    document.addEventListener('ttak:guide', (e) => { try { ingestGuide(e.detail || {}); } catch (err) { console.warn('review guide failed', err); } });
    document.addEventListener('ttak:quiz-done', (e) => { try { onQuizDone(e.detail || {}); } catch (err) { console.warn('review quiz failed', err); } });
    document.addEventListener('ttak:wipe', () => {
      try {
        deck = loadDeck(null); last = { course: '', week: 1, demo: false }; exam = { course: '', from: null, to: null };
        handledGuide = null; handledQuiz = null;
        if (window.__ttakLast) { delete window.__ttakLast.guide; delete window.__ttakLast['quiz-done']; }
        try { localStorage.removeItem(DECK_KEY); } catch {}
        if (dlg) { try { dlg.close(); } catch {} dlg.remove(); dlg = null; }
        render();
      } catch (err) { console.warn('review wipe failed', err); }
    });
    const L = window.__ttakLast || {};
    if (L.guide) ingestGuide(L.guide);
    if (L['quiz-done']) onQuizDone(L['quiz-done']);
  } catch (e) { console.warn('review panel failed', e); }
}

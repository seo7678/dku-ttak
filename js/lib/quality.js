// Scorecard for a verified guide. Pure: counts come from structured fields (source tags, check marker, stats), never from warning text.
import { refKey } from './reply.js';

const SECTIONS = ['summary', 'notes', 'emphasis', 'pitfalls'];
const statements = (card) => SECTIONS.flatMap((k) => (Array.isArray(card?.[k]) ? card[k] : []));

/**
 * @param {{guide:object, verify?:object, progress:number, total:number, emphasisLines?:{noteId:string,slideIndex?:number|null}[]}} a
 *   emphasisLines: emphasis note lines of the current analysis (coverage.emphasis). Without it the count falls back to
 *   guide.emphasisBySlide (one item per slide that has emphasis cues).
 */
export function buildQualityReport({ guide, verify, progress, total, emphasisLines } = {}) {
  const v = verify || guide || {};
  const cards = Array.isArray(v.slides) ? v.slides : Array.isArray(guide?.slides) ? guide.slides : [];
  const prog = Number.isFinite(progress) ? progress : 0;
  const taught = Math.max(0, Math.min(prog, Number.isFinite(total) ? total : prog));
  const stats = v.stats || guide?.stats || {};

  const covered = new Set();
  for (const c of cards) if (c.slide <= taught && !c.missing && statements(c).length) covered.add(c.slide);
  const missing = [];
  for (let i = 1; i <= taught; i++) if (!covered.has(i)) missing.push(i);

  const all = cards.filter((c) => c.slide <= taught).flatMap(statements);
  const sent = { total: all.length, slide: 0, note: 0, ai: 0, downgraded: 0, ignoredRefs: Number(stats.unknownRefs) || 0 };
  for (const st of all) {
    if (st.source === 'slide') sent.slide++;
    else if (st.source === 'note') sent.note++;
    else sent.ai++;
    if (st.check === 'downgraded') sent.downgraded++;
  }

  const emphasis = { total: 0, reflected: 0, missing: [] };
  if (Array.isArray(emphasisLines)) {
    const cited = new Set(all.flatMap((s) => (s.refs || []).map(refKey)));
    const lines = emphasisLines.filter((e) => e && !(Number.isFinite(e.slideIndex) && e.slideIndex > taught));
    for (const e of lines) {
      emphasis.total++;
      if (cited.has(refKey(e.noteId))) emphasis.reflected++;
      else emphasis.missing.push(e.noteId);
    }
  } else {
    const by = guide?.emphasisBySlide || {};
    for (const [k, cues] of Object.entries(by)) {
      const n = Number(k);
      if (!cues?.length || n > taught) continue;
      emphasis.total++;
      const card = cards.find((c) => c.slide === n);
      if (card && (card.emphasis?.length || statements(card).some((s) => s.quote))) emphasis.reflected++;
      else emphasis.missing.push(n);
    }
  }

  const qs = Array.isArray(v.questions) ? v.questions : Array.isArray(guide?.questions) ? guide.questions : [];
  const outside = qs.filter((q) => q.slide != null && q.slide > prog).length;
  const quiz = { total: qs.length, inside: qs.length - outside, outside };

  const pages = { taught, covered: covered.size, missing, droppedBeyond: Array.isArray(stats.droppedSlides) ? stats.droppedSlides.length : 0 };
  const supportRate = sent.total ? (sent.slide + sent.note) / sent.total : 0;

  const reasons = [];
  if (pages.missing.length) reasons.push('missing');
  if (pages.droppedBeyond) reasons.push('droppedBeyond');
  if (sent.downgraded) reasons.push('downgraded');
  if (emphasis.reflected < emphasis.total) reasons.push('emphasis');
  if (quiz.outside) reasons.push('quizOutside');
  if (sent.total === 0) reasons.push('empty');
  return { pages, sentences: sent, emphasis, quiz, supportRate, verdict: reasons.length ? 'check' : 'pass', reasons };
}

/** Deep copy with three planted errors: an untaught slide, a note ref that does not exist, an invented 필기 line. */
export function poisonGuide(guide, progress) {
  const g = JSON.parse(JSON.stringify(guide || {}));
  if (!Array.isArray(g.slides)) g.slides = [];
  const p = Number.isFinite(progress) ? progress : Number(g.progress) || 0;
  g.slides.push({
    slide: p + 1,
    title: '아직 안 배운 쪽',
    summary: [{ text: '이 쪽의 내용을 AI가 미리 설명해 버린 문장이에요.', source: '교안', refs: ['P' + (p + 1)] }],
    notes: [],
    emphasis: [],
    pitfalls: [],
  });
  const target = g.slides.find((c) => c.slide <= p && !c.missing && c.notes?.length) || g.slides.find((c) => c.slide <= p && !c.missing);
  if (target) {
    if (!Array.isArray(target.notes)) target.notes = [];
    if (target.notes.length) {
      target.notes[0].refs = ['n99'];
      target.notes[0].source = '필기';
      target.notes[0].text = '필기 99번 줄에 적어 둔 것처럼 꾸며 낸 설명이에요';
      target.notes[0].quote = '';
    }
    target.notes.push({ text: '손글씨 필기에 별표를 치고 써 두었다는 지어낸 문장이에요', source: '필기', refs: ['ink-p3'] });
  }
  return g;
}

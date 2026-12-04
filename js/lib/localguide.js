// 로컬 engine: a verified review note + cloze quiz built only from 교안 lines and 필기 lines inside the 진도선.
// Deterministic (no AI, no Math.random), invents no sentences. Pure functions.
import { features, idfOf, tfidf, words, normalizeText } from './text.js';
import { emphasisCues, isPreviewLine } from './emphasis.js';

const PARTICLES = ['으로', '에서', '에는', '은', '는', '이', '가', '을', '를', '의', '에', '로', '와', '과', '도', '만'];

const CUE_WORD = /중요|시험|출제|기출|암기|외워|외우|외울|헷갈|혼동|주의/;

const lineList = (text) =>
  normalizeText(text).split('\n').map((l) => l.trim()).filter(Boolean);

function isWordToken(w) {
  const c = w.charCodeAt(0);
  const hangul = c >= 0xac00 && c <= 0xd7a3;
  if (!(hangul || /^[a-z]/.test(w)) || w.includes('_') || w.length < 2) return false;
  if (hangul && (/[다요하해지고서며면]$/.test(w) || CUE_WORD.test(w))) return false; // verbs/endings and ★-type cue words
  return true;
}

/** Hangul token without a trailing particle (when at least two syllables remain). */
function stem(w) {
  const c = w.charCodeAt(0);
  if (c < 0xac00 || c > 0xd7a3) return w;
  for (const p of PARTICLES) if (w.length - p.length >= 2 && w.endsWith(p)) return w.slice(0, -p.length);
  return w;
}

/** Cloze of one line: blank the highest-IDF word. Returns null when there is no usable word. */
function cloze(line, wordIdf) {
  let best = null;
  const lower = line.toLowerCase();
  for (const w of words(line)) {
    if (!isWordToken(w)) continue;
    const s = stem(w);
    const w2 = wordIdf.get(w) ?? 0;
    if (!best || w2 > best.idf || (w2 === best.idf && s.length > best.s.length)) best = { s, idf: w2 };
  }
  if (!best) return null;
  const at = lower.indexOf(best.s);
  if (at < 0) return null;
  return { question: line.slice(0, at) + '____' + line.slice(at + best.s.length), answer: line.slice(at, at + best.s.length) };
}

/**
 * @param {{course?:string, week?:any, slides:{index:number,title:string,text:string}[], notes:{id:string,text:string,preview?:boolean}[],
 *          coverage?:object, progress:number}} promptInput
 */
export function buildLocalGuide(promptInput, { maxSlideStmts = 3, quizCount = 6 } = {}) {
  const { course, week, slides = [], notes = [], coverage, progress } = promptInput;
  const covered = slides.filter((s) => s.index <= progress);
  const noteById = new Map(notes.map((n) => [n.id, n]));

  // Candidate slide lines per page (title line excluded unless it is the only line).
  const perPage = covered.map((s) => {
    const ls = lineList(s.text);
    let body = ls.slice(1).filter((l) => !isPreviewLine(l) && l.replace(/\s+/g, '').length >= 4);
    if (!body.length && ls.length === 1 && !isPreviewLine(ls[0])) body = [ls[0]];
    return { s, lines: body };
  });
  const allLines = perPage.flatMap((p) => p.lines);
  const feats = allLines.map((l) => features(l));
  const idf = idfOf(feats);
  const scoreOf = new Map();
  allLines.forEach((l, i) => {
    const { v } = tfidf(feats[i], idf);
    let sum = 0;
    for (const x of v.values()) sum += x;
    scoreOf.set(l, sum / Math.sqrt(Math.max(1, v.size)));
  });

  // word-level IDF over every usable line (slide + note) for the cloze term
  const noteLines = notes.filter((n) => !n.preview && !isPreviewLine(n.text));
  const docs = [...allLines, ...noteLines.map((n) => n.text)].map((l) => new Map(words(l).map((w) => [w, 1])));
  const wordIdf = idfOf(docs);

  const outSlides = [];
  const slideRank = []; // { page, rank, line }
  const empQ = [];
  for (const { s, lines } of perPage) {
    const order = lines.map((l, i) => ({ l, i, sc: scoreOf.get(l) }));
    const ranked = [...order].sort((a, b) => b.sc - a.sc || a.i - b.i).slice(0, maxSlideStmts);
    ranked.forEach((r, k) => slideRank.push({ page: s.index, rank: k, line: r.l }));
    const picked = [...ranked].sort((a, b) => a.i - b.i);

    const ids = coverage?.slides?.find((p) => p.index === s.index)?.noteIds || [];
    const mine = ids.map((id) => noteById.get(id)).filter((n) => n && !n.preview && !isPreviewLine(n.text));
    const emphasis = [];
    const nts = [];
    for (const n of mine) {
      if (emphasisCues(n.text).length) {
        emphasis.push({ text: n.text, quote: n.text, refs: [n.id] });
        empQ.push({ page: s.index, line: n.text, ref: n.id });
      } else nts.push({ text: n.text, source: '필기', refs: [n.id] });
    }
    outSlides.push({
      slide: s.index,
      title: s.title,
      summary: picked.map((r) => ({ text: r.l, source: '교안', refs: ['P' + s.index] })),
      notes: nts,
      emphasis,
      pitfalls: [],
    });
  }

  // Quiz: emphasis lines first, then top slide lines (best line of every page before any second line).
  const cands = [
    ...empQ,
    ...[...slideRank].sort((a, b) => a.rank - b.rank || a.page - b.page).map((r) => ({ page: r.page, line: r.line, ref: 'P' + r.page })),
  ];
  const questions = [];
  const seen = new Set();
  for (const c of cands) {
    if (questions.length >= quizCount) break;
    if (seen.has(c.line)) continue;
    const z = cloze(c.line, wordIdf);
    if (!z) continue;
    seen.add(c.line);
    questions.push({ slide: c.page, type: '개념', question: `빈칸에 들어갈 말은? ${z.question}`, answer: z.answer, refs: [c.ref] });
  }

  const out = { course: course || undefined, week: week != null && week !== '' ? Number(week) || undefined : undefined, slides: outSlides, recall_questions: questions };
  if (out.course === undefined) delete out.course;
  if (out.week === undefined) delete out.week;
  return out;
}

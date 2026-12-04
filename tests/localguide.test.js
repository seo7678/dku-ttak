import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalGuide } from '../js/lib/localguide.js';
import { normalizeGuide } from '../js/lib/reply.js';
import { verifyGuide } from '../js/lib/verify.js';
import { analyzeLecture } from '../js/lib/pipeline.js';
import { DEMO_SLIDES_TEXT, DEMO_NOTES } from '../js/data/demo-lecture.js';

function input(slidesText = DEMO_SLIDES_TEXT, notesText = DEMO_NOTES) {
  const a = analyzeLecture({ slidesText, notesText });
  return { a, pi: { course: '공학수치해석 (예시)', week: 3, slides: a.slides, notes: a.notes.items, coverage: a.coverage, progress: a.coverage.progress } };
}
const { a, pi } = input();
const guide = buildLocalGuide(pi);
const ctx = { slides: a.slides, notes: a.notes.items, progress: a.coverage.progress, coverage: a.coverage };
const v = verifyGuide(normalizeGuide(JSON.parse(JSON.stringify(guide))), ctx);

test('localguide: demo input → cards for slides 1–8 only', () => {
  assert.equal(a.coverage.progress, 8);
  assert.deepEqual(guide.slides.map((s) => s.slide), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(guide.slides.every((s) => s.summary.length >= 1 && s.summary.length <= 3));
});

test('localguide: verifyGuide downgrades nothing and drops nothing', () => {
  assert.equal(v.stats.downgraded, 0);
  assert.equal(v.stats.unknownRefs, 0);
  assert.deepEqual(v.stats.droppedSlides, []);
  assert.deepEqual(v.warnings, []);
  assert.ok(v.slides.every((s) => !s.missing));
  assert.deepEqual(v.nextPreview.map((n) => n.slide), a.slides.filter((s) => s.index > 8).map((s) => s.index));
});

test('localguide: every 필기 statement is a verbatim note line with its own n-id', () => {
  const byId = new Map(a.notes.items.map((n) => [n.id, n]));
  let count = 0;
  for (const s of guide.slides) for (const st of [...s.notes, ...s.emphasis]) {
    count++;
    assert.equal(st.refs.length, 1);
    assert.equal(byId.get(st.refs[0]).text, st.text);
    assert.ok(!byId.get(st.refs[0]).preview);
  }
  assert.ok(count > 10);
  assert.ok(guide.slides.some((s) => s.emphasis.length));
});

test('localguide: no AI 보충 statements', () => {
  assert.equal(v.stats.ai, 0);
  for (const s of guide.slides) assert.equal(s.pitfalls.length, 0);
  const slideLines = new Set(a.slides.flatMap((s) => s.text.split('\n').map((l) => l.trim())));
  for (const s of guide.slides) for (const st of s.summary) assert.ok(slideLines.has(st.text), st.text);
});

test('localguide: a 「다음 시간」 line appears in no card', () => {
  const pre = a.notes.items.filter((n) => n.preview);
  assert.ok(pre.length >= 1);
  const blob = JSON.stringify(guide);
  for (const n of pre) assert.ok(!blob.includes(n.text), n.text);
});

test('localguide: a page inside the line with no notes still gets 교안 statements', () => {
  const slides = [
    '--- 1 ---', '1쪽 제목', '첫째 문장은 이분법을 설명해요', '둘째 문장은 구간을 반으로 나눠요',
    '--- 2 ---', '2쪽 제목', '셋째 문장은 오차를 계산해요', '넷째 문장은 반복 횟수를 정해요',
    '--- 3 ---', '3쪽 제목', '다섯째 문장은 뉴턴법이에요',
  ].join('\n');
  const r = input(slides, 'p.1\n이분법은 구간을 반으로 나눈다\n\np.3\n뉴턴법은 접선을 쓴다');
  assert.equal(r.a.slides.length, 3);
  const g = buildLocalGuide({ ...r.pi, progress: 3 });
  const p2 = g.slides.find((s) => s.slide === 2);
  assert.ok(p2);
  assert.ok(p2.summary.length >= 1);
  assert.equal(p2.notes.length + p2.emphasis.length, 0);
});

test('localguide: quiz slides <= progress, and two runs are deep-equal', () => {
  assert.ok(guide.recall_questions.length >= 1 && guide.recall_questions.length <= 6);
  assert.ok(guide.recall_questions.every((q) => q.slide <= pi.progress && q.question.includes('____') && q.answer));
  assert.deepEqual(buildLocalGuide(pi), buildLocalGuide(pi));
  const early = buildLocalGuide({ ...pi, progress: 4 });
  assert.ok(early.recall_questions.every((q) => q.slide <= 4));
});

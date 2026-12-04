import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildQualityReport, poisonGuide } from '../js/lib/quality.js';
import { parseReply } from '../js/lib/reply.js';
import { verifyGuide } from '../js/lib/verify.js';
import { analyzeLecture } from '../js/lib/pipeline.js';
import { DEMO_SLIDES_TEXT, DEMO_NOTES } from '../js/data/demo-lecture.js';

const A = analyzeLecture({ slidesText: DEMO_SLIDES_TEXT, notesText: DEMO_NOTES });
const RAW = JSON.parse(readFileSync(new URL('../data/demo-guide.json', import.meta.url), 'utf8'));
const ctx = () => ({ slides: A.slides, notes: A.notes.items, progress: 8, coverage: A.coverage });
const run = (raw, opts = {}) => {
  const v = verifyGuide(parseReply(JSON.stringify(raw)), ctx());
  return { v, r: buildQualityReport({ guide: { slides: v.slides, questions: v.questions, stats: v.stats }, verify: v, progress: 8, total: A.slides.length, ...opts }) };
};

test('quality: demo guide → 8/8 pages, 0 downgraded, verdict pass', () => {
  const { r } = run(RAW, { emphasisLines: A.coverage.emphasis });
  assert.equal(r.pages.taught, 8);
  assert.equal(r.pages.covered, 8);
  assert.equal(r.sentences.downgraded, 0);
  assert.equal(r.verdict, 'pass', JSON.stringify(r));
});

test('quality: poisonGuide + verifyGuide → droppedBeyond 1, downgraded >= 2, verdict check', () => {
  const { r } = run(poisonGuide(RAW, 8));
  assert.equal(r.pages.droppedBeyond, 1);
  assert.ok(r.sentences.downgraded >= 2);
  assert.equal(r.verdict, 'check');
});

test('quality: a guide missing page 5 lists 5 in pages.missing', () => {
  const raw = { ...RAW, slides: RAW.slides.filter((s) => s.slide !== 5) };
  const { r } = run(raw);
  assert.deepEqual(r.pages.missing, [5]);
  assert.equal(r.verdict, 'check');
});

test('quality: an emphasis line cited nowhere appears in emphasis.missing', () => {
  const { r } = run(RAW, { emphasisLines: [...A.coverage.emphasis, { noteId: 'n98', slideIndex: 2 }] });
  assert.deepEqual(r.emphasis.missing, ['n98']);
  assert.equal(r.verdict, 'check');
});

test('quality: empty guide → verdict check, no NaN', () => {
  const r = buildQualityReport({ guide: {}, progress: 0, total: 0 });
  assert.equal(r.verdict, 'check');
  assert.equal(r.supportRate, 0);
  for (const x of [r.supportRate, r.pages.taught, r.sentences.total, r.quiz.total]) assert.ok(Number.isFinite(x));
});

test('quality: poisonGuide does not mutate its input', () => {
  const before = JSON.stringify(RAW);
  const out = poisonGuide(RAW, 8);
  assert.equal(JSON.stringify(RAW), before);
  assert.notEqual(out, RAW);
});

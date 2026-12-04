import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runSelfChecks, probeBuiltinAI } from '../js/lib/selfcheck.js';
import { analyzeLecture } from '../js/lib/pipeline.js';
import { verifyGuide } from '../js/lib/verify.js';
import { DEMO_SLIDES_TEXT, DEMO_NOTES } from '../js/data/demo-lecture.js';

const demoGuide = JSON.parse(readFileSync(new URL('../data/demo-guide.json', import.meta.url), 'utf8'));
const inputs = (over = {}) => ({ demo: { slidesText: DEMO_SLIDES_TEXT, notesText: DEMO_NOTES }, demoGuide, pipeline: { analyzeLecture }, verifyGuide, ...over });

test('selfcheck: all five checks pass on the shipped demo', () => {
  const r = runSelfChecks(inputs());
  assert.deepEqual(r.map((x) => x.id), ['progress-demo', 'preview-line', 'bad-cite', 'untaught-drop', 'demo-clean']);
  for (const c of r) assert.equal(c.ok, true, `${c.id}: ${c.detail}`);
});

test('selfcheck: bad-cite reports ok:false when given a verifier that accepts everything', () => {
  const lax = (guide, ctx) => {
    const real = verifyGuide(guide, ctx);
    return { ...real, stats: { ...real.stats, downgraded: 0, droppedSlides: [] }, slides: real.slides.map((s) => ({ ...s, notes: s.notes.map((n) => ({ ...n, check: 'ok' })) })) };
  };
  const r = runSelfChecks(inputs({ verifyGuide: lax }));
  assert.equal(r.find((x) => x.id === 'bad-cite').ok, false);
  assert.equal(r.find((x) => x.id === 'untaught-drop').ok, false);
});

test("selfcheck: probeBuiltinAI returns 'none' without LanguageModel and never calls create()", async () => {
  assert.equal(await probeBuiltinAI({}), 'none');
  let created = false;
  let args = null;
  const fake = { LanguageModel: { create() { created = true; throw new Error('must not be called'); }, availability: async (o) => ((args = o), 'downloadable') } };
  assert.equal(await probeBuiltinAI(fake), 'downloadable');
  assert.equal(created, false);
  assert.equal(args.expectedInputs[0].languages[0], 'ko');
  assert.equal(await probeBuiltinAI({ LanguageModel: { availability: async () => { throw new Error('x'); }, create() { created = true; } } }), 'error');
  assert.equal(created, false);
});

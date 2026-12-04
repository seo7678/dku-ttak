import test from 'node:test';
import assert from 'node:assert/strict';
import { saveWeek } from '../js/lib/weeks.js';
import { parseSlides } from '../js/lib/parse.js';
import { DEMO_SLIDES_TEXT } from '../js/data/demo-lecture.js';

test('saveWeek never throws when storage is full and reports via onFail', () => {
  const full = { getItem: () => null, setItem() { throw new DOMException('full', 'QuotaExceededError'); } };
  let failed = 0;
  const slides = parseSlides(DEMO_SLIDES_TEXT);
  const r = saveWeek(full, { course: 'x', week: 1, progress: 3, slides, onFail: () => failed++ });
  assert.equal(r, null);
  assert.equal(failed, 1);
});

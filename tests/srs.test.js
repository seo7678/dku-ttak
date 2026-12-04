import test from 'node:test';
import assert from 'node:assert/strict';
import { cardId, loadDeck, addQuiz, grade, dueCards, examSet, addDays, stats, emptyDeck } from '../js/lib/srs.js';

const T = '2026-12-04';
const quiz = [{ slide: 1, question: 'A?', answer: 'a' }, { slide: 2, question: 'B?', answer: 'b' }];
const mk = (over = {}) => ({ id: 'x', course: 'C', week: 1, slide: 1, q: 'q', a: 'a', demo: false, box: 1, due: T, seen: 0, log: [], ...over });

test('srs: addQuiz is idempotent and keys by course+week+question', () => {
  let d = addQuiz(emptyDeck(), { course: 'C', week: 1, quiz, today: T });
  d = addQuiz(d, { course: 'C', week: 1, quiz, today: T });
  assert.equal(Object.keys(d.cards).length, 2);
  d = addQuiz(d, { course: 'C', week: 2, quiz, today: T });
  assert.equal(Object.keys(d.cards).length, 4);
  assert.notEqual(cardId('C', 1, 'A?'), cardId('C', 2, 'A?'));
  assert.equal(cardId('C', 1, 'A?'), cardId('C', 1, 'A?'));
});

test('srs: first real card removes demo cards', () => {
  let d = addQuiz(emptyDeck(), { course: '예시 과목', week: 1, quiz, demo: true, today: T });
  assert.equal(Object.keys(d.cards).length, 2);
  d = addQuiz(d, { course: 'C', week: 1, quiz: [quiz[0]], today: T });
  assert.deepEqual(Object.values(d.cards).map((c) => c.demo), [false]);
});

test('srs: ○ promotes one box and waits 1/3/7/14/30 days', () => {
  let c = mk(); const waits = [];
  for (let i = 0; i < 5; i++) { c = grade(c, 'o', T); waits.push([c.box, c.due]); }
  assert.deepEqual(waits.map((w) => w[1]), [1, 3, 7, 14, 30].map((n) => addDays(T, n)));
  assert.deepEqual(waits.map((w) => w[0]), [2, 3, 4, 5, 5]);
  assert.deepEqual(c.log[0], [T, 'o']);
});

test('srs: ✕ returns to box 1, due tomorrow', () => {
  const c = grade(mk({ box: 4 }), 'x', T);
  assert.equal(c.box, 1); assert.equal(c.due, '2026-12-05');
});

test('srs: △ keeps the box and halves the wait (min 1)', () => {
  assert.equal(grade(mk({ box: 1 }), 't', T).due, addDays(T, 1));
  const c = grade(mk({ box: 4 }), 't', T);
  assert.equal(c.box, 4); assert.equal(c.due, addDays(T, 7));
  assert.equal(grade(mk({ box: 2 }), 't', T).due, addDays(T, 1));
});

test('srs: dueCards returns only due <= today, lowest box first', () => {
  const cards = { a: mk({ id: 'a', box: 3 }), b: mk({ id: 'b', box: 1, due: '2026-12-01' }), c: mk({ id: 'c', due: '2026-12-09' }) };
  assert.deepEqual(dueCards({ v: 1, cards }, T).map((c) => c.id), ['b', 'a']);
  assert.equal(dueCards({ v: 1, cards }, T, { course: 'Z' }).length, 0);
  assert.equal(stats({ v: 1, cards }, T).due, 2);
});

test('srs: examSet ignores due dates and filters by course and week range', () => {
  const cards = {
    a: mk({ id: 'a', week: 2, box: 1, due: '2030-01-01' }),
    b: mk({ id: 'b', week: 3, box: 4, log: [[T, 'x']] }),
    c: mk({ id: 'c', week: 9 }),
    d: mk({ id: 'd', week: 2, course: 'Other' }),
  };
  const r = examSet({ v: 1, cards }, { course: 'C', fromWeek: 1, toWeek: 4 });
  assert.deepEqual(r.map((c) => c.id), ['b', 'a']);
  assert.equal(examSet({ v: 1, cards }, { course: 'C', fromWeek: 1, toWeek: 4, limit: 1 }).length, 1);
});

test('srs: corrupt or old-version JSON → empty deck, no throw', () => {
  for (const raw of ['{bad', null, '', '{"v":0,"cards":{}}', '{"v":1}', '[]', 5]) assert.deepEqual(loadDeck(raw), { v: 1, cards: {} });
  const d = addQuiz(emptyDeck(), { course: 'C', week: 1, quiz, today: T });
  assert.equal(Object.keys(loadDeck(JSON.stringify(d)).cards).length, 2);
});

test('srs: addDays crosses month and year ends', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('srs: loadDeck normalises week/course/slide and drops cards without q', () => {
  const raw = { v: 1, cards: {
    a: { q: 'Q', due: '2026-01-01', week: 'x', course: null, slide: 'zz' },
    b: { q: 'Q2', due: '2026-01-01', week: '3', course: 5, slide: '7' },
    c: { q: '', due: '2026-01-01' },
    d: { q: 'Q4', due: '2026-01-01', slide: null },
  } };
  const c = loadDeck(raw).cards;
  assert.deepEqual([c.a.week, c.a.course, c.a.slide], [1, '', null]);
  assert.deepEqual([c.b.week, c.b.course, c.b.slide], [3, '5', 7]);
  assert.equal(c.c, undefined);
  assert.equal(c.d.slide, null);
});

test('srs: regenerating same course+week drops unseen cards not in the new quiz, keeps seen and other weeks', () => {
  const mkq = (q) => ({ question: q, answer: 'a', slide: 1 });
  let d = addQuiz(emptyDeck(), { course: 'C', week: 1, quiz: [mkq('A'), mkq('B'), mkq('C')], today: T });
  d = addQuiz(d, { course: 'C', week: 2, quiz: [mkq('W2')], today: T });
  const idB = Object.keys(d.cards).find((i) => d.cards[i].q === 'B');
  d = { v: 1, cards: { ...d.cards, [idB]: grade(d.cards[idB], 'o', T) } };
  d = addQuiz(d, { course: 'C', week: 1, quiz: [mkq('A'), mkq('D')], today: T });
  const qs = Object.values(d.cards).filter((c) => c.week === 1).map((c) => c.q).sort();
  assert.deepEqual(qs, ['A', 'B', 'D']);
  assert.equal(Object.values(d.cards).filter((c) => c.week === 2).length, 1);
});

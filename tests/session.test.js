import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveSnapshot, loadResumable, describe } from '../js/lib/session.js';

const mem = () => { const m = new Map(); return { m, get: async (k) => m.get(k), put: async (k, v) => { m.set(k, v); }, del: async (k) => { m.delete(k); } }; };
const snap = (o = {}) => ({
  v: 1, savedAt: Date.UTC(2025, 4, 10), course: '공학수치해석', week: 3, inkKind: 'pan', notesText: 'p.1\n메모',
  slides: { name: 'a.pdf', blob: new Blob(['x']) }, ink: { name: 'b.pdf', blob: new Blob(['y']) },
  progress: 7, counts: { pages: 12, noteLines: 2 }, ...o,
});
const NOW = Date.UTC(2025, 4, 11);

test('session: snapshot round-trips (files, notes, kind, course, week, progress)', async () => {
  const a = mem();
  assert.deepEqual(await saveSnapshot(a, snap()), { saved: true });
  const r = await loadResumable(a, NOW);
  assert.equal(r.slides.name, 'a.pdf');
  assert.equal(r.ink.name, 'b.pdf');
  assert.equal(r.notesText, 'p.1\n메모');
  assert.equal(r.inkKind, 'pan');
  assert.equal(r.course, '공학수치해석');
  assert.equal(r.week, 3);
  assert.equal(r.progress, 7);
});

test('session: older than 7 days → not resumable and deleted', async () => {
  const a = mem();
  await saveSnapshot(a, snap());
  assert.equal(await loadResumable(a, Date.UTC(2025, 4, 18) + 1), null);
  assert.equal(a.m.size, 0);
});

test('session: no slides → not resumable', async () => {
  const a = mem();
  await saveSnapshot(a, snap({ slides: null }));
  assert.equal(await loadResumable(a, NOW), null);
  assert.equal(a.m.size, 0);
});

test('session: version mismatch → ignored, no throw', async () => {
  const a = mem();
  await saveSnapshot(a, snap({ v: 2 }));
  assert.equal(await loadResumable(a, NOW), null);
});

test('session: describe() gives the Korean one-liner', () => {
  const d = new Date(Date.UTC(2025, 4, 10));
  assert.equal(describe(snap()), `하던 작업이 남아 있어요 — 공학수치해석 3주차 · 교안 12쪽 · 필기 2줄 (${d.getMonth() + 1}월 ${d.getDate()}일)`);
});

test('session: adapter that throws on put → {saved:false}, no rejection', async () => {
  const a = { put: async () => { throw new Error('quota'); } };
  assert.deepEqual(await saveSnapshot(a, snap()), { saved: false });
});

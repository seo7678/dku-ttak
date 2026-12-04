import test from 'node:test';
import assert from 'node:assert/strict';
import { capList, notesTooLarge, MAX_NOTES_BYTES } from '../js/lib/limits.js';

test('capList keeps data, reports the rest', () => {
  const a = Array.from({ length: 120 }, (_, i) => i);
  const r = capList(a, 50);
  assert.equal(r.shown.length, 50);
  assert.equal(r.rest, 70);
  assert.equal(a.length, 120);
  assert.equal(capList([1, 2]).rest, 0);
});
test('notes size is measured in bytes', () => {
  assert.equal(notesTooLarge('a'.repeat(MAX_NOTES_BYTES)), false);
  assert.equal(notesTooLarge('a'.repeat(MAX_NOTES_BYTES + 1)), true);
  assert.equal(notesTooLarge('가'.repeat(200000)), true); // 600 KB in UTF-8
  assert.equal(notesTooLarge('가'.repeat(100000)), false);
});

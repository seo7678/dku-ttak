import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeStatement, clampProgress } from '../js/lib/rangetext.js';
test('rangeStatement', () => {
  assert.deepEqual(rangeStatement(12, 8), ['전체 12쪽 중 1–8쪽만 복습해요', '9–12쪽은 다음 수업으로 넘겨요']);
  assert.deepEqual(rangeStatement(12, 12), ['전체 12쪽 중 1–12쪽만 복습해요']);
  assert.deepEqual(rangeStatement(12, 0), []);
  assert.deepEqual(rangeStatement(12, 99), ['전체 12쪽 중 1–12쪽만 복습해요']);
});
test('clampProgress', () => {
  assert.equal(clampProgress(-3, 12), 0);
  assert.equal(clampProgress(13, 12), 12);
  assert.equal(clampProgress('x', 12), 0);
});

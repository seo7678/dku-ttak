import test from 'node:test';
import assert from 'node:assert/strict';
import { pdfErrorMessage, PDF_NO_TEXT_MESSAGE } from '../js/lib/pdferror.js';

test('empty file', () => {
  assert.match(pdfErrorMessage({ name: 'InvalidPDFException', size: 0, head: '' }), /^빈 파일이에요\. 교안 PDF를 다시/);
});
test('not a pdf (no header)', () => {
  const m = pdfErrorMessage({ name: 'InvalidPDFException', size: 900, head: '\x89PNG\r' });
  assert.match(m, /PDF 파일이 아니에요.*교안 PDF를 넣어/);
});
test('password', () => {
  assert.match(pdfErrorMessage({ name: 'PasswordException', size: 900, head: '%PDF-' }), /비밀번호가 걸린 PDF/);
});
test('damaged with header', () => {
  for (const name of ['InvalidPDFException', 'MissingPDFException', 'UnexpectedResponseException'])
    assert.match(pdfErrorMessage({ name, size: 900, head: '%PDF-' }), /손상돼/);
});
test('other', () => {
  assert.match(pdfErrorMessage({ name: 'Error', size: 900, head: '%PDF-' }), /이 PDF를 읽지 못했어요/);
});
test('ink kind names the ink file and never mentions the network', () => {
  const all = ['', 'PasswordException', 'InvalidPDFException', 'Error'].flatMap((name) =>
    [[0, ''], [5, 'abcde'], [5, '%PDF-']].map(([size, head]) => pdfErrorMessage({ name, size, head, kind: 'ink' })));
  for (const m of all) { assert.ok(!/인터넷|[A-Za-z]{4}/.test(m), m); assert.ok(!m.includes('교안 PDF')); }
  assert.match(pdfErrorMessage({ size: 0, kind: 'ink' }), /필기한 PDF/);
  assert.ok(!PDF_NO_TEXT_MESSAGE.includes('인터넷'));
});

import { friendlyGeminiError } from '../js/lib/gemini.js';
import { extractJson } from '../js/lib/reply.js';
test('gemini: raw English API text is never part of the user message', () => {
  assert.ok(!/Invalid JSON|foo/.test(friendlyGeminiError(400, 'Invalid JSON payload received. Unknown name "foo"')));
  assert.ok(!/Invalid|raw/.test(friendlyGeminiError(418, 'raw English')));
});
test('reply: Gemini failures do not show paste advice', () => {
  assert.throws(() => extractJson('그냥 글', { engine: 'gemini' }), (e) => !/복사했는지|붙여넣어 주세요/.test(e.hint) && /Gemini/.test(e.message));
  assert.throws(() => extractJson('그냥 글'), (e) => /복사했는지/.test(e.hint));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyError, pushError, formatDiagnostics } from '../js/lib/errlog.js';

const O = 'https://example.github.io';

test('errlog: errors from other origins and ResizeObserver noise are ignored', () => {
  assert.equal(classifyError({ message: 'x', filename: `${O}/js/app.js` }, O), 'app');
  assert.equal(classifyError({ message: 'x', filename: 'chrome-extension://abc/content.js' }, O), 'ignore');
  assert.equal(classifyError({ message: 'x', filename: 'https://cdn.jsdelivr.net/a.js' }, O), 'ignore');
  assert.equal(classifyError({ message: 'x', stack: `Error\n at f (${O}/js/lib/x.js:1:1)` }, O), 'app');
  assert.equal(classifyError({ message: 'x', stack: 'Error\n at g (chrome-extension://abc/a.js:1:1)' }, O), 'ignore');
  assert.equal(classifyError({ message: 'Script error.', filename: '' }, O), 'ignore');
  assert.equal(classifyError({ message: 'ResizeObserver loop completed with undelivered notifications.', filename: `${O}/js/app.js` }, O), 'ignore');
});

test('errlog: ring buffer keeps the last 20', () => {
  let list = [];
  for (let i = 0; i < 25; i++) list = pushError(list, { message: `e${i}` });
  assert.equal(list.length, 20);
  assert.equal(list[0].message, 'e5');
  assert.equal(list[19].message, 'e24');
  assert.equal(pushError([1, 2, 3], 4, 3).join(), '2,3,4');
});

test('errlog: formatDiagnostics is plain text with all three sections', () => {
  const t = formatDiagnostics({ errors: [{ message: 'boom' }], checks: [{ id: 'a', label: 'L', ok: false, detail: 'd' }], env: { k: 'v' } });
  assert.match(t, /k: v/);
  assert.match(t, /FAIL a L — d/);
  assert.match(t, /boom/);
});

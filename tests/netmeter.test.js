import test from 'node:test';
import assert from 'node:assert/strict';
import { countExternal } from '../js/lib/netmeter.js';

test('netmeter: same-origin entries count 0; a Gemini URL counts 1 and lists its host', () => {
  const o = 'https://seo7678.github.io';
  const same = [{ name: o + '/dku-ttak/js/app.js' }, { name: o + '/dku-ttak/css/app.css' }];
  assert.deepEqual(countExternal(same, o), { external: 0, hosts: [] });
  const r = countExternal([...same, { name: 'https://generativelanguage.googleapis.com/v1beta/models/x:generateContent' }], o);
  assert.equal(r.external, 1);
  assert.deepEqual(r.hosts, ['generativelanguage.googleapis.com']);
  assert.deepEqual(countExternal(undefined, o), { external: 0, hosts: [] });
});

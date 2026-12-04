import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(join(ROOT, 'sw.js'), 'utf8');
const SCOPE = 'https://seo7678.github.io/dku-ttak/';

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [relative(ROOT, p).split(sep).join('/')];
  });
}

function boot(cacheNames = []) {
  const handlers = {};
  const store = new Map(cacheNames.map((n) => [n, new Map()]));
  const added = [];
  const mkCache = (name) => ({
    addAll: async (reqs) => { added.push(...reqs); },
    match: async (req) => {
      const m = store.get(name);
      const key = typeof req === 'string' ? req : req.url;
      return m && m.get(key);
    },
    put: async (req, res) => { store.get(name).set(req.url, res); },
  });
  const deleted = [];
  const caches = {
    open: async (n) => { if (!store.has(n)) store.set(n, new Map()); return mkCache(n); },
    keys: async () => [...store.keys()],
    delete: async (n) => { deleted.push(n); return store.delete(n); },
  };
  const self = {
    registration: { scope: SCOPE },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (t, f) => { handlers[t] = f; },
  };
  const ctx = { self, caches, fetch: async () => { throw new TypeError('offline'); }, Request, URL };
  vm.runInNewContext(SRC + '\n;globalThis.__x = { PRECACHE, CACHE };', ctx);
  return { handlers, store, added, deleted, ctx, ...ctx.__x };
}

const fetchEvent = (handlers, request) => {
  let p;
  handlers.fetch({ request, respondWith: (x) => { p = x; } });
  return p;
};

test('sw: every PRECACHE entry exists on disk; every file under index.html, css, js, vendor, assets, data is in PRECACHE', () => {
  const { PRECACHE } = boot();
  for (const p of PRECACHE) assert.ok(p === './' || existsSync(join(ROOT, p)), 'missing ' + p);
  const set = new Set(PRECACHE);
  const need = ['index.html', ...['css', 'js', 'vendor', 'assets', 'data'].flatMap((d) => files(join(ROOT, d)))];
  assert.deepEqual(need.filter((f) => !set.has(f)), []);
});

test('sw: PRECACHE contains the pdf.js worker .mjs and Korean cMaps', () => {
  const { PRECACHE } = boot();
  assert.ok(PRECACHE.includes('vendor/pdfjs/build/pdf.worker.min.mjs'));
  assert.ok(PRECACHE.includes('vendor/pdfjs/build/pdf.min.mjs'));
  for (const c of ['UniKS-UCS2-H', 'UniKS-UTF16-H', 'KSCms-UHC-H']) assert.ok(PRECACHE.includes(`vendor/pdfjs/cmaps/${c}.bcmap`), c);
});

test("sw: install requests use cache 'no-cache' and stay inside scope /dku-ttak/", async () => {
  const s = boot();
  let done;
  s.handlers.install({ waitUntil: (p) => { done = p; } });
  await done;
  assert.ok(s.added.length === s.PRECACHE.length && s.added.length > 0);
  for (const r of s.added) {
    assert.equal(r.cache, 'no-cache');
    assert.ok(r.url.startsWith(SCOPE), r.url);
  }
});

test('sw: offline navigation under /dku-ttak/ returns cached index.html', async () => {
  const s = boot();
  const home = { body: 'home' };
  await (await s.ctx.caches.open(s.CACHE)).put({ url: SCOPE + 'index.html' }, home);
  const p = fetchEvent(s.handlers, { method: 'GET', url: SCOPE + '?x=1', mode: 'navigate' });
  assert.ok(p);
  assert.equal(await p, home);
});

test('sw: POST and cross-origin requests are not intercepted', () => {
  const s = boot();
  assert.equal(fetchEvent(s.handlers, { method: 'POST', url: SCOPE + 'index.html' }), undefined);
  assert.equal(fetchEvent(s.handlers, { method: 'GET', url: 'https://generativelanguage.googleapis.com/v1' }), undefined);
});

test('sw: activate deletes older ttak-* caches', async () => {
  const s = boot(['ttak-0', 'ttak-1', 'other', 'ttak-' + '1']);
  const keep = s.CACHE;
  s.store.set('ttak-old', new Map());
  let done;
  s.handlers.activate({ waitUntil: (p) => { done = p; } });
  await done;
  assert.ok(s.deleted.includes('ttak-old'));
  assert.ok(!s.deleted.includes('other'));
  assert.ok(!s.deleted.includes(keep));
});

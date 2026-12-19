import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const isExternal = (u) => /^(https?:)?\/\//i.test(u);
const isSkippable = (u) => !u || u.startsWith('#') || /^(data|blob|mailto|tel|javascript):/i.test(u);

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
  });
}

test('site-integrity: every local src/href in index.html and every static import under js/ exists on disk', () => {
  const missing = [];
  for (const m of html.matchAll(/\b(?:src|href)="([^"]*)"/g)) {
    const u = m[1];
    if (isSkippable(u) || isExternal(u)) continue;
    if (!existsSync(join(ROOT, u.split(/[?#]/)[0]))) missing.push(`index.html -> ${u}`);
  }
  for (const file of walk(join(ROOT, 'js'))) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"`\n;]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) {
      const u = m[1] || m[2];
      if (isExternal(u)) continue;
      if (!existsSync(resolve(dirname(file), u))) missing.push(`${file.slice(ROOT.length + 1)} -> ${u}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('site-integrity: external origins are exactly the allow-list', () => {
  const ALLOW = ['code.claude.com', 'developers.openai.com', 'generativelanguage.googleapis.com', 'seo7678.github.io'];
  const found = new Set();
  const scan = (text) => {
    for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) found.add(m[1].toLowerCase());
  };
  // Origins the page can load from: <script>/<link>/<img> tags and the CSP (plain <a href> navigation links are not loads).
  for (const m of html.matchAll(/<(?:script|link|img|iframe|source)\b[^>]*>/gi)) scan(m[0]);
  for (const m of html.matchAll(/<meta[^>]*Content-Security-Policy[^>]*>/gi)) scan(m[0]);
  // …and URL literals in js/ code (fetch, import, workers).
  const SPEC_OK = new Set(['www.w3.org']); // XML namespaces are identifiers, not network requests
  for (const file of walk(join(ROOT, 'js'))) {
    const code = readFileSync(file, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    scan(code);
  }
  for (const h of SPEC_OK) found.delete(h);
  assert.deepEqual([...found].sort(), ALLOW);
});

test('site-integrity: no jsdelivr reference remains in index.html, css or js', () => {
  const files = [join(ROOT, 'index.html'), join(ROOT, 'css', 'app.css'), join(ROOT, 'css', 'extras.css'), ...walk(join(ROOT, 'js'))];
  const hits = files.filter((f) => /jsdelivr/i.test(readFileSync(f, 'utf8'))).map((f) => f.slice(ROOT.length + 1));
  assert.deepEqual(hits, []);
});

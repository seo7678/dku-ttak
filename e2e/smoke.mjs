import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const errors = [];
let browser;
let code = 0;
try {
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const T = 15000;

  await page.goto(url);
  await page.click('[data-action="demo-start"]', { timeout: T });
  const flag = page.locator('#progress-out');
  await flag.waitFor({ state: 'visible', timeout: T });
  await page.waitForFunction(() => document.querySelector('#progress-out')?.textContent.includes('8쪽'), null, { timeout: T });
  console.log('PASS 진도선 flag:', (await flag.textContent()).trim());

  await page.click('#to-generate', { timeout: T });
  await page.click('#eng-demo', { timeout: T });
  await page.click('#demo-guide-btn', { timeout: T });
  await page.locator('.scard').first().waitFor({ state: 'visible', timeout: T });
  console.log('PASS guide card visible');

  await page.getByText('떠올리기 퀴즈 시작').first().click({ timeout: T });
  await page.getByRole('button', { name: '시작하기' }).click({ timeout: T });
  await page.locator('.qcard__q').first().waitFor({ state: 'visible', timeout: T });
  console.log('PASS quiz question visible');
} catch (e) {
  console.error('FAIL', e.message);
  code = 1;
}
if (errors.length) { console.error(errors.join('\n')); code = 1; }
if (browser) await browser.close();
server.close();
process.exit(code);

Playwright smoke of the demo path (advisory in CI).
Run locally: `npm i --no-save playwright@1 && npx playwright install chromium`
Then `node e2e/smoke.mjs` (serves the repo root itself; exits non-zero on failure).

import { verifyTradeWorkflow } from './trade-workflow.mjs';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

// Use the real browser SDK, but never read project credentials or reach a provider.
const project = 'https://journal-test.supabase.co';
process.env.VITE_SUPABASE_URL = project;
process.env.VITE_SUPABASE_ANON_KEY = 'sb_publishable_' + '0'.repeat(24);
const server = await createServer({ envFile: false, server: { host: '127.0.0.1', port: 5194 } });
let browser;

try {
  await server.listen();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--disable-background-networking'],
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(6500);
  const base = server.resolvedUrls.local[0];
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  const accounts = ['aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'];
  const names = ['Alice', 'Bob'];
  const session = (i) => ({
    access_token: 'dummy' + i,
    refresh_token: 'dummyrefresh' + i,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: ids[i], app_metadata: { provider: 'google' }, user_metadata: {} },
  });
  let provider,
    exchange,
    logout = false,
    reads = [],
    writes = [],
    objects = [],
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 90)));
  let holdAlice = false,
    release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url()),
      p = u.pathname;
    if (u.origin + '/' === base) return route.continue();
    if (u.origin !== project) return route.abort();
    const json = (data) =>
      route.fulfill({ json: data, headers: { 'access-control-allow-origin': '*' } });
    if (p === '/auth/v1/authorize') {
      provider = u.searchParams;
      return route.fulfill({ status: 302, headers: { location: base + '?code=testcode' } });
    }
    if (p === '/auth/v1/token') {
      exchange = req.postDataJSON();
      return json(session(0));
    }
    if (p === '/auth/v1/logout') {
      logout = true;
      return json({});
    }
    const i = Number(req.headers().authorization?.slice(-1));
    if (p.startsWith('/rest/v1/')) {
      const t = p.split('/').at(-1);
      if (req.method() === 'GET') {
        if (holdAlice && i === 0 && t === 'accounts') await pending;
        reads.push([t, u.searchParams.get(t === 'profiles' ? 'id' : 'user_id'), i]);
        return json(
          t === 'profiles'
            ? { display_name: names[i] }
            : t === 'settings'
              ? { theme: 'Light', currency: '$' }
              : t === 'accounts'
                ? [
                    {
                      id: accounts[i],
                      name: names[i] + ' Account',
                      current_balance: 10000,
                      initial_balance: 10000,
                      status: 'Active',
                    },
                  ]
                : [],
        );
      }
      writes.push([t, req.method(), req.postData() ? req.postDataJSON() : null, u.searchParams]);
      return json(t === 'trades' ? { id: accounts[i] } : []);
    }
    if (p.startsWith('/storage/v1/')) {
      objects.push([p, req.method(), p.includes('/sign/') ? req.postDataJSON() : null]);
      return json(
        p.includes('/sign/')
          ? { signedURL: '/object/sign/trade-screenshots/test?token=temporary' }
          : { Key: 'ok' },
      );
    }
    return route.abort();
  });
  await page.addInitScript(() =>
    localStorage.setItem(
      'trading_journal_user_session',
      JSON.stringify({ id: 'legacy', username: 'Legacy' }),
    ),
  );
  await page.goto(base);
  const login = page.getByRole('button', { name: 'Continue with Google' });
  await login.waitFor();
  assert.equal(reads.length, 0);
  await login.click();
  await page.getByText('@Alice', { exact: true }).first().waitFor();
  assert.equal(provider.get('provider'), 'google');
  assert.equal(provider.get('redirect_to'), base);
  assert(provider.get('code_challenge') && exchange.code_verifier);
  assert.equal(writes.length, 0);
  console.log('PASS OAuth redirect, PKCE, legacy identity ignored, no seeding');
  await page.reload();
  await page.getByText('@Alice', { exact: true }).first().waitFor();
  assert.equal(writes.length, 0);
  // Hold the previous user's fetch until the new journal has rendered.
  holdAlice = true;
  const loading = page.waitForRequest((r) => r.url().includes('/rest/v1/accounts'));
  await page.reload();
  await loading;
  await page.evaluate(async (s) => {
    const key = 'sb-journal-test-auth-token';
    localStorage.setItem(key, JSON.stringify(s));
    new BroadcastChannel(key).postMessage({ event: 'SIGNED_IN', session: s });
  }, session(1));
  await page.getByText('@Bob', { exact: true }).first().waitFor();
  const lateResponse = page.waitForResponse(
    (r) => r.url().includes('/rest/v1/accounts') && r.url().includes(ids[0]),
  );
  release();
  await lateResponse;
  await page.waitForLoadState('networkidle');
  assert(!(await page.locator('body').innerText()).includes('Alice'));
  assert((await page.locator('body').innerText()).includes('Bob'));
  assert(reads.every(([, f, i]) => f === 'eq.' + ids[i]));
  console.log('PASS reload and cross-tab account switch');
  const result = await page.evaluate(
    async ([uid, other, acc]) => {
      const { dbService: db } = await import('/src/db/database.ts');
      const path = await db.saveScreenshotBlob(uid, new Blob(['test'], { type: 'image/png' }));
      const url = await db.getScreenshotUrl(path, uid);
      let rejected = 0;
      for (const bad of [other + '/image', uid + '/../image', 'https://example.com', 'data:abc']) {
        try {
          await db.getScreenshotUrl(bad, uid);
        } catch {
          rejected++;
        }
      }
      await db.saveTrade(
        {
          accountId: acc,
          symbol: 'EURUSD',
          screenshots: [{ storageKey: path, previewUrl: url }],
          exits: [{}],
          timeline: [{}],
        },
        uid,
      );
      await db.saveTradingDay({ id: '2026-01-02', date: '2026-01-02' }, uid);
      return [path, url.includes('token=temporary'), rejected];
    },
    [ids[1], ids[0], accounts[1]],
  );
  assert(result[0].startsWith(ids[1] + '/') && result[1] && result[2] === 4);
  assert.equal(objects.length, 2);
  assert.equal(objects[1][2].expiresIn, 300);
  for (const [t, m, data, params] of writes) {
    if (m === 'DELETE') {
      assert.equal(params.get('user_id'), 'eq.' + ids[1]);
      continue;
    }
    const row = Array.isArray(data) ? data[0] : data;
    assert.equal(row.user_id, ids[1]);
    if (t === 'trade_screenshots') {
      assert.equal(row.storage_path, result[0]);
      assert(!('preview_url' in row));
    }
    if (t === 'trading_days') {
      assert(!('id' in row));
      assert.equal(params.get('on_conflict'), 'user_id,day');
    }
  }
  console.log('PASS private storage, signing, child writes and trading day ownership');
  await verifyTradeWorkflow(page, writes);
  await page.getByTitle('Sign Out').first().click();
  await login.waitFor();
  assert(logout);
  await page.reload();
  await login.waitFor();
  assert(!(await page.locator('body').innerText()).includes('Bob'));
  assert.deepEqual(errors, []);
  console.log('PASS logout and reload');
} finally {
  await browser?.close();
  await server.close();
}

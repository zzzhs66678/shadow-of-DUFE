import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import test from 'node:test';
import { createWebviewBridgeRequestHandler } from '../src/webview-bridge-routes.mjs';

const origin = 'https://dufesh.cn';
const flow = 'f'.repeat(43), challenge = 'c'.repeat(43);
const user = { id: '11111111-1111-4111-8111-111111111111', accountName: '合成测试账号' };
async function connectDocument() {
  const handler = createWebviewBridgeRequestHandler({
    config: { miniProgramWebviewEnabled: true, miniProgramEnabled: true, miniProgramWechatEnabled: true,
      miniProgramWechatAppId: 'wx1cb3e08b6adc0fcd', publicOrigin: origin, allowedOrigins: new Set([origin]) },
    store: { webviewBridgeReady: async () => true },
  });
  const headers = {}; let html = '';
  await handler.handleBrowser({ method: 'GET', headers: {} }, {
    setHeader(name, value) { headers[name] = value; }, end(value) { html = value; },
  }, new URL(`${origin}/api/auth/webview/connect?flow=${flow}`));
  return { headers, html };
}
async function fixture(width, mode = 'happy') {
  const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await context.newPage();
  const scriptErrors = [], writes = []; let approved = false, consumed = false;
  page.on('pageerror', error => scriptErrors.push(error.message));
  const document = await connectDocument();
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === 'https://res.wx.qq.com') {
      return route.fulfill({ contentType: 'application/javascript', body: mode === 'sdk-failure' ? '' :
        'window.nativeNavigations=[];window.wx={miniProgram:{getEnv(fn){fn({miniprogram:true})},navigateTo(value){window.nativeNavigations.push(value.url)}}};' });
    }
    assert.equal(url.origin, origin, 'browser must not contact an arbitrary origin');
    if (request.method() === 'POST') writes.push({ path: url.pathname, body: request.postDataJSON() });
    if (url.pathname === '/api/auth/webview/connect') return route.fulfill({ status: 200, headers: document.headers, body: document.html });
    if (url.pathname === '/api/auth/webview/begin') return route.fulfill({ json: { state: 'pending_native', challengeToken: challenge } });
    if (url.pathname === '/api/auth/webview/status') return route.fulfill({ json: { state: consumed ? 'consumed' : approved ? 'approved' : 'pending_native', ...(approved ? { user } : {}) } });
    if (url.pathname === '/api/auth/webview/consume') {
      if (mode === 'account-change') return route.fulfill({ status: 409, json: { error: 'bridge_account_changed' } });
      consumed = true;
      return route.fulfill({ json: { authenticated: true, user, returnTo: '/' }, headers: {
        'Set-Cookie': '__Host-synthetic_webview=synthetic-cookie; Secure; HttpOnly; SameSite=Lax; Path=/',
      } });
    }
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<html><body><h1>合成网站落地页</h1></body></html>' });
    throw new Error('Unexpected test URL');
  });
  await page.goto(`${origin}/api/auth/webview/connect?flow=${flow}`);
  return { browser, context, page, writes, scriptErrors, approve() { approved = true; } };
}
for (const width of [320, 390]) {
  test(`webview connect ${width}px: actual nonce HTML preserves native challenge and explicitly confirms same UUID`, async () => {
    const f = await fixture(width);
    try {
      await f.page.locator('#login').waitFor({ state: 'visible' });
      assert.equal(await f.page.locator('#confirm').isVisible(), false);
      await f.page.locator('#login').click();
      const navigations = await f.page.evaluate(() => window.nativeNavigations);
      assert.deepEqual(navigations, [`/pages/bridge/index?flow=${flow}&challenge=${challenge}`]);
      assert.equal(f.writes.some(item => item.path.endsWith('/consume')), false);
      f.approve();
      await f.page.locator('#confirm').waitFor({ state: 'visible' });
      assert.match(await f.page.locator('#status').innerText(), /合成测试账号/);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await f.page.locator('#confirm').click();
      await f.page.waitForURL(`${origin}/`);
      assert.equal(f.writes.filter(item => item.path.endsWith('/consume')).length, 1);
      assert.deepEqual(f.writes.at(-1).body, { flowToken: flow, expectedOwner: user.id });
      const cookies = await f.context.cookies();
      assert.equal(cookies.find(cookie => cookie.name === '__Host-synthetic_webview')?.httpOnly, true);
      assert.deepEqual(f.scriptErrors, []);
    } finally { await f.browser.close(); }
  });
}
test('changed website account is shown without a success redirect', async () => {
  const f = await fixture(390, 'account-change');
  try {
    f.approve(); await f.page.locator('#confirm').waitFor({ state: 'visible' });
    await f.page.locator('#confirm').click();
    await f.page.getByText('网页账号已变化', { exact: false }).waitFor();
    assert.match(f.page.url(), /\/api\/auth\/webview\/connect/);
    assert.equal(await f.page.locator('#confirm').isVisible(), false);
    assert.deepEqual(f.scriptErrors, []);
  } finally { await f.browser.close(); }
});
test('missing JSSDK fails visibly and never creates or consumes a login', async () => {
  const f = await fixture(390, 'sdk-failure');
  try {
    await f.page.getByText('微信登录没有加载成功', { exact: false }).waitFor();
    assert.equal(f.writes.length, 0);
    assert.equal(await f.page.locator('#login').isVisible(), false);
    assert.equal(await f.page.locator('#confirm').isVisible(), false);
    assert.equal(await f.page.locator('#retry').isVisible(), false);
    assert.deepEqual(f.scriptErrors, []);
  } finally { await f.browser.close(); }
});

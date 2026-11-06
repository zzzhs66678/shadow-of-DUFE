import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createAuthServer } from '../src/server.mjs';
import { loadConfig } from '../src/config.mjs';
import { createOpaqueToken, tokenDigest } from '../src/tokens.mjs';
import { miniSessionDigest } from '../src/miniprogram-routes.mjs';
import { bridgeDigest } from '../src/webview-bridge-routes.mjs';

const pepper = 'synthetic-webview-bridge-pepper-for-tests-only';
const origin = 'https://dufesh.cn';
const cookiePair = value => value.split(';')[0];
async function fixture(overrides = {}) {
  const calls = [], sessions = new Map();
  const user = { id: randomUUID(), accountName: 'fixture-account' };
  const token = createOpaqueToken();
  sessions.set(miniSessionDigest(token, pepper), { id: randomUUID(), userId: user.id, expiresAt: new Date(Date.now() + 60_000).toISOString() });
  let bound = null, approved = false, linked = true, budget = true, storeFailure = null;
  const store = {
    async webviewBridgeReady() { return true; },
    async hasMiniProgramWechatIdentity() { return linked; },
    async getActiveSession(hash) { return sessions.get(hash) || null; },
    async getOrCreateAnonymousDevice() { return { id: randomUUID(), publicId: randomUUID() }; },
    async createWebviewFlow(value) { calls.push(['create', value]); },
    async beginWebviewFlow(value) { calls.push(['begin', value]); bound = value.browserHash; return { state: 'pending_native', expiresAt: new Date(Date.now() + 120_000).toISOString() }; },
    async approveWebviewFlow(value) { calls.push(['approve', value]); approved = true; return { approved: true, user, expiresAt: new Date(Date.now() + 120_000).toISOString() }; },
    async getWebviewFlowStatus(value) {
      if (value.browserHash !== bound) throw Object.assign(new Error('rejected'), { code: 'BRIDGE_BROWSER_MISMATCH' });
      return { state: approved ? 'approved' : 'pending_native', ...(approved ? { user } : {}), expiresAt: new Date(Date.now() + 120_000).toISOString() };
    },
    async consumeWebviewFlow(value) {
      if (storeFailure) throw Object.assign(new Error('rejected'), { code: storeFailure });
      calls.push(['consume', value]);
      sessions.set(value.sessionTokenHash, { id: randomUUID(), userId: user.id });
      return { user, expiresAt: new Date(Date.now() + 50_000).toISOString() };
    },
  };
  const config = { tokenPepper: pepper, publicOrigin: origin, allowedOrigins: new Set([origin]),
    miniProgramEnabled: true, miniProgramWechatEnabled: true, miniProgramWechatAppId: 'wx1cb3e08b6adc0fcd',
    miniProgramWebviewEnabled: true, registrationMode: 'disabled', passwordResetMode: 'disabled', emailVerificationMode: 'disabled',
    sessionCookie: '__Host-dufesh_session', deviceCookie: '__Host-dufesh_device', sessionMaxAgeSeconds: 2_592_000, deviceMaxAgeSeconds: 31_536_000,
    ...overrides };
  const limiter = { consume: async () => budget };
  const server = createAuthServer({ store, config, miniProgramWechatProvider: {}, rateLimiters: {
    read: limiter, write: limiter, credential: limiter, authNetwork: limiter, authAccount: limiter,
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, options = {}) => {
    const response = await fetch(base + path, options);
    const text = await response.text();
    return { response, text, body: response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : null };
  };
  const post = (path, value, headers = {}) => request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(value) });
  return { calls, sessions, user, token, config, request, post,
    linked(value) { linked = value; }, budget(value) { budget = value; }, fail(value) { storeFailure = value; },
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}

test('webview bridge is disabled by default and does not touch existing auth stores', async () => {
  assert.equal(loadConfig({ AUTH_TOKEN_PEPPER: pepper, AUTH_DB_PASSWORD: 'synthetic-test-password' }).miniProgramWebviewEnabled, false);
  const f = await fixture({ miniProgramWebviewEnabled: false });
  try {
    assert.equal((await f.post('/api/auth/miniprogram/webview/flow', {})).response.status, 503);
    assert.equal((await f.request(`/api/auth/webview/connect?flow=${createOpaqueToken()}`)).response.status, 503);
    assert.equal(f.calls.length, 0);
  } finally { await f.close(); }
});

test('HTTP protocol keeps native approval credentials outside website URLs and issues a separate HttpOnly web session', async () => {
  const f = await fixture();
  try {
    const flow = await f.post('/api/auth/miniprogram/webview/flow', {});
    assert.equal(flow.response.status, 201);
    const { flowToken, approvalSecret, connectUrl } = flow.body;
    assert.match(flowToken, /^[A-Za-z0-9_-]{43}$/);
    assert.match(approvalSecret, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(connectUrl, `/api/auth/webview/connect?flow=${flowToken}`);
    assert.ok(!connectUrl.includes(approvalSecret));
    assert.equal(f.calls[0][1].flowHash, bridgeDigest('flow', flowToken, pepper));
    assert.equal(f.calls[0][1].approvalHash, bridgeDigest('approval', approvalSecret, pepper));
    const begin = await f.post('/api/auth/webview/begin', { flowToken }, { Origin: origin });
    assert.equal(begin.body.state, 'pending_native');
    const cookie = cookiePair(begin.response.headers.getSetCookie()[0]);
    assert.match(begin.response.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
    const repeated = await f.post('/api/auth/webview/begin', { flowToken }, { Origin: origin, Cookie: cookie });
    assert.equal(repeated.body.challengeToken, begin.body.challengeToken);
    assert.equal(repeated.response.headers.getSetCookie()[0], begin.response.headers.getSetCookie()[0]);
    const approve = await f.post('/api/auth/miniprogram/webview/approve', { flowToken, approvalSecret, challengeToken: begin.body.challengeToken, expectedOwner: f.user.id }, { Authorization: `Bearer ${f.token}` });
    assert.equal(approve.body.approved, true);
    const input = f.calls.find(([kind]) => kind === 'approve')[1];
    assert.equal(input.sessionTokenHash, miniSessionDigest(f.token, pepper));
    assert.equal(input.challengeHash, bridgeDigest('challenge', begin.body.challengeToken, pepper));
    assert.equal((await f.request(`/api/auth/webview/status?flow=${flowToken}`, { headers: { Cookie: cookie } })).body.user.id, f.user.id);
    const consume = await f.post('/api/auth/webview/consume', { flowToken, expectedOwner: f.user.id }, { Origin: origin, Cookie: cookie });
    assert.deepEqual(consume.body, { authenticated: true, user: f.user, returnTo: '/' });
    const webCookie = consume.response.headers.getSetCookie().find(value => value.startsWith('__Host-dufesh_session='));
    assert.match(webCookie, /Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax/);
    const webToken = cookiePair(webCookie).split('=')[1];
    assert.notEqual(webToken, f.token);
    assert.equal(f.calls.find(([kind]) => kind === 'consume')[1].sessionTokenHash, tokenDigest(webToken, pepper));
    assert.ok(!consume.text.includes(webToken));
    assert.ok(!consume.text.includes(approvalSecret));
    assert.equal((await f.post('/api/auth/miniprogram/webview/approve', { flowToken, approvalSecret, challengeToken: begin.body.challengeToken, expectedOwner: f.user.id }, { Authorization: `Bearer ${webToken}` })).response.status, 401);
    assert.equal((await f.request('/api/auth/sync', { headers: { Cookie: `__Host-dufesh_session=${f.token}` } })).response.status, 401);
  } finally { await f.close(); }
});

test('connect HTML has its own nonce CSP, fixed official SDK and no credential or arbitrary return URL', async () => {
  const f = await fixture();
  try {
    const flowToken = createOpaqueToken();
    const first = await f.request(`/api/auth/webview/connect?flow=${flowToken}`);
    const second = await f.request(`/api/auth/webview/connect?flow=${flowToken}`);
    assert.equal(first.response.status, 200);
    const csp = first.response.headers.get('content-security-policy');
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /connect-src 'self'/);
    assert.ok(!csp.includes('unsafe-inline'));
    assert.notEqual(csp, second.response.headers.get('content-security-policy'));
    assert.equal(first.response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(first.response.headers.get('cache-control'), /no-store/);
    assert.match(first.text, /https:\/\/res\.wx\.qq\.com\/open\/js\/jweixin-1\.3\.2\.js/);
    assert.match(first.text, /先打开网站/);
    assert.ok(!first.text.includes(f.token));
    assert.ok(!first.text.includes('approvalSecret'));
    assert.equal((await f.request(`/api/auth/webview/connect?flow=${flowToken}&returnTo=https://example.org`)).response.status, 400);
    assert.equal((await f.request(`/api/auth/webview/connect?flow=${flowToken}&flow=${flowToken}`)).response.status, 400);
    assert.equal(f.calls.length, 0);
  } finally { await f.close(); }
});

test('browser Origin, binding Cookie and native Bearer boundaries fail closed', async () => {
  const f = await fixture();
  try {
    const flowToken = createOpaqueToken();
    for (const Origin of [undefined, 'https://other.invalid', 'null']) {
      assert.equal((await f.post('/api/auth/webview/begin', { flowToken }, Origin ? { Origin } : {})).response.status, 403);
    }
    assert.equal((await f.post('/api/auth/miniprogram/webview/flow', {}, { Origin: origin })).response.status, 403);
    assert.equal((await f.post('/api/auth/miniprogram/webview/approve', {}, { Cookie: `__Host-dufesh_session=${f.token}` })).response.status, 401);
    assert.equal((await f.request(`/api/auth/webview/status?flow=${flowToken}`, { headers: { Authorization: `Bearer ${f.token}` } })).response.status, 403);
    assert.equal((await f.request(`/api/auth/webview/status?flow=${flowToken}`)).response.status, 403);
    const begin = await f.post('/api/auth/webview/begin', { flowToken }, { Origin: origin });
    assert.equal(begin.response.status, 200);
    assert.equal((await f.request(`/api/auth/webview/status?flow=${flowToken}`, { headers: { Cookie: `__Host-dufesh_webview=${createOpaqueToken()}` } })).response.status, 403);
  } finally { await f.close(); }
});

test('wrong owner, unbound WeChat identity, extra fields and rate exhaustion never approve a flow', async () => {
  const f = await fixture();
  try {
    const fields = { flowToken: createOpaqueToken(), approvalSecret: createOpaqueToken(), challengeToken: createOpaqueToken(), expectedOwner: randomUUID() };
    const auth = { Authorization: `Bearer ${f.token}` };
    assert.equal((await f.post('/api/auth/miniprogram/webview/approve', fields, auth)).response.status, 409);
    assert.equal((await f.post('/api/auth/miniprogram/webview/approve', { ...fields, expectedOwner: f.user.id, returnTo: '/' }, auth)).response.status, 400);
    f.linked(false);
    assert.equal((await f.post('/api/auth/miniprogram/webview/approve', { ...fields, expectedOwner: f.user.id }, auth)).response.status, 403);
    f.budget(false);
    assert.equal((await f.post('/api/auth/miniprogram/webview/flow', {})).response.status, 429);
    assert.ok(!f.calls.some(([kind]) => kind === 'approve'));
  } finally { await f.close(); }
});

test('known transaction failures map to stable errors and never issue a web Cookie', async () => {
  const f = await fixture();
  try {
    const flowToken = createOpaqueToken();
    const begin = await f.post('/api/auth/webview/begin', { flowToken }, { Origin: origin });
    const cookie = cookiePair(begin.response.headers.getSetCookie()[0]);
    for (const [code, status] of [['BRIDGE_EXPIRED', 410], ['BRIDGE_CONSUMED', 409], ['BRIDGE_ACCOUNT_CHANGED', 409], ['BRIDGE_AUTHENTICATION_REQUIRED', 401]]) {
      f.fail(code);
      const result = await f.post('/api/auth/webview/consume', { flowToken, expectedOwner: f.user.id }, { Origin: origin, Cookie: cookie });
      assert.equal(result.response.status, status);
      assert.equal(result.response.headers.get('set-cookie'), null);
      assert.equal(typeof result.body.error, 'string');
    }
  } finally { await f.close(); }
});

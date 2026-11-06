import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createNativeAccountClient } = require('./native-account.cjs');
const token = () => randomBytes(32).toString('base64url');
const tick = () => new Promise(resolve => setImmediate(resolve));
const capabilities = { passwordLogin: true, profileDetails: true, wechatLogin: true, wechatBinding: true, personalSyncWrite: true, deviceList: true };
const owner = { id: randomUUID(), username: 'synthetic-owner', displayName: 'momo', email: null, emailVerified: false };

function fixture(handler, stored) {
  const storage = new Map(stored ? [['dufesh.source.account.v1', stored]] : []), requests = [], notices = [], showHandlers = new Set();
  const window = { URL, Event, dispatchEvent(event) { notices.push(event.type); } };
  const wx = { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value), removeStorageSync: key => storage.delete(key),
    onAppShow: callback => showHandlers.add(callback), offAppShow: callback => showHandlers.delete(callback),
    login(options) { queueMicrotask(() => options.success({ code: 'synthetic-wx-code' })); },
    request(options) {
      const item = { ...options, path: new URL(options.url).pathname.split('/').at(-1), aborted: false }; requests.push(item);
      queueMicrotask(async () => {
        const answer = item.path === 'capabilities' ? { statusCode: 200, data: capabilities } : await handler?.(item);
        if (answer) options.success(answer);
      });
      return { abort() { item.aborted = true; } };
    } };
  const client = createNativeAccountClient(window, wx);
  wx.resumeFixture = () => { for (const callback of showHandlers) callback(); };
  const fetch = (path, options) => client.fetch(new URL(path, 'https://dufesh.cn'), options);
  return { wx, client, fetch, storage, requests, notices, close: () => client.dispose() };
}
function issued(user = owner) { return { authenticated: true, user: { ...user, unexpectedSecret: 'must-not-project' },
  session: { accessToken: token(), expiresAt: new Date(Date.now() + 3600000).toISOString() }, deviceToken: token() }; }
async function login(f, identifier = 'synthetic-owner') {
  return f.fetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ identifier, password: 'synthetic-password' }) });
}

test('anonymous bootstrap consumes real capabilities without inventing a user or forwarding browser headers', async () => {
  const f = fixture(); try {
    const r = await f.fetch('/api/auth/session');
    assert.equal(r.status, 200); assert.equal((await r.json()).authenticated, false);
    assert.equal((await r.json()).login.credentialsAvailable, true);
    assert.equal(f.requests.length, 1); assert.equal(f.requests[0].header.Authorization, undefined);
    assert.equal(f.storage.size, 0);
  } finally { f.close(); }
});

test('foreground resume revalidates the account owner and expires local access; disposal removes the listener', async () => {
  const f = fixture(item => ({ statusCode: 200, data: item.path === 'login' ? issued() : { ok: true } }));
  try {
    f.wx.resumeFixture(); assert.equal(f.notices.length, 0);
    await login(f);
    const before = f.notices.length;
    f.wx.resumeFixture(); assert.equal(f.notices.length, before + 1);
    f.storage.get('dufesh.source.account.v1').expiresAt = new Date(Date.now() - 1).toISOString();
    f.wx.resumeFixture(); assert.equal(f.client.publicApi.state().userId, null);
    assert.equal(f.storage.size, 0); assert.equal(f.notices.length, before + 2);
    f.close(); f.wx.resumeFixture(); assert.equal(f.notices.length, before + 2);
  } finally { f.close(); }
});

test('login keeps bearer/device private while the shared UI receives only a projected website UUID', async () => {
  const session = issued();
  const f = fixture(item => ({ statusCode: 200, data: item.path === 'login' ? session : { authenticated: true, user: owner, session: { expiresAt: session.session.expiresAt }, wechatLinked: true } }));
  try {
    const r = await login(f), body = await r.json();
    assert.equal(body.user.id, owner.id); assert.equal(body.user.unexpectedSecret, undefined);
    assert.doesNotMatch(JSON.stringify(body), new RegExp(session.session.accessToken));
    const identity = await (await f.fetch('/api/auth/session')).json();
    assert.equal(identity.user.id, owner.id); assert.equal(identity.session.accessToken, undefined);
    const sent = f.requests.find(item => item.path === 'session');
    assert.equal(sent.header.Authorization, `Bearer ${session.session.accessToken}`);
    assert.equal(sent.header.Cookie, undefined); assert.equal(sent.header.Origin, undefined);
    assert.equal(f.client.publicApi.state().wechatLinked, true);
    assert.doesNotMatch(JSON.stringify([...f.storage.values()]), /synthetic-password/);
  } finally { f.close(); }
});

test('snapshot and 409 conflict bodies retain their complete payload for the existing website merge', async () => {
  const session = issued(), snapshot = { revision: 12, conflict: true, state: { plans: [{ id: 'exact', scheduleIds: ['fall/section-9-weeks-1-9', 'fall/section-9-weeks-9-18'] }], activities: [], assignments: [] } };
  const f = fixture(item => item.path === 'login' ? { statusCode: 200, data: session } : { statusCode: item.method === 'PUT' ? 409 : 200, data: snapshot });
  try {
    await login(f);
    const r = await f.fetch('/api/auth/sync', { method: 'PUT', headers: { Authorization: 'forged', Origin: 'forged', Cookie: 'forged' }, body: JSON.stringify({ mutationId: 'synthetic-mutation', baseRevision: 11, state: snapshot.state }) });
    assert.equal(r.status, 409); assert.deepEqual(await r.json(), snapshot);
    const request = f.requests.at(-1); assert.equal(request.path, 'sync');
    assert.equal(request.header.Authorization, `Bearer ${session.session.accessToken}`);
    assert.equal(request.header.Cookie, undefined); assert.equal(request.header.Origin, undefined);
    assert.deepEqual(request.data.state, snapshot.state);
  } finally { f.close(); }
});

test('unknown writes and stale owners fail without sending native credentials to another route', async () => {
  const f = fixture(() => ({ statusCode: 200, data: issued() })); try {
    await login(f); const count = f.requests.length;
    assert.equal((await f.fetch('/api/auth/profile', { method: 'PATCH', body: '{}' })).status, 501);
    assert.equal((await f.fetch('/api/auth/sync', { method: 'PUT', headers: { 'X-Account-Owner': randomUUID() }, body: '{}' })).status, 409);
    await assert.rejects(f.fetch('/api/auth/sync?userId=other'), /地址无效/);
    await assert.rejects(f.client.fetch(new URL('https://foreign.invalid/api/auth/session')), /地址无效/);
    assert.equal(f.requests.length, count);
  } finally { f.close(); }
});

test('logout clears local identity immediately and reports an actual remote failure rather than fake success', async () => {
  const f = fixture(item => ({ statusCode: item.path === 'logout' ? 503 : 200, data: item.path === 'login' ? issued() : { error: 'unavailable' } }));
  try {
    await login(f); const r = await f.fetch('/api/auth/logout', { method: 'POST' });
    assert.equal(r.status, 503); assert.equal(f.client.publicApi.state().userId, null); assert.equal(f.storage.size, 0);
    assert.equal((await f.fetch('/api/auth/sync')).status, 401);
  } finally { f.close(); }
});

test('401 and abort invalidate private access; late responses cannot revive old snapshots', async () => {
  let snapshotRequest;
  const f = fixture(item => {
    if (item.path === 'login') return { statusCode: 200, data: issued() };
    if (item.path === 'snapshot') { snapshotRequest = item; return null; }
    return { statusCode: 200, data: { ok: true } };
  });
  try {
    await login(f);
    const controller = new AbortController(), pending = f.fetch('/api/auth/sync', { signal: controller.signal });
    const rejected = assert.rejects(pending, { name: 'AbortError' }); await tick(); controller.abort(); await rejected;
    assert.equal(snapshotRequest.aborted, true); snapshotRequest.success({ statusCode: 200, data: { owner: 'old' } });
    const expired = f.fetch('/api/auth/sync'); await tick(); snapshotRequest.success({ statusCode: 401, data: { error: 'authentication_required' } });
    assert.equal((await expired).status, 401); assert.equal(f.client.publicApi.state().userId, null); assert.equal(f.storage.size, 0);
  } finally { f.close(); }
});

test('A-to-B login race discards and revokes a delivered late A token without changing B', async () => {
  let first;
  const b = { ...owner, id: randomUUID(), username: 'synthetic-B' }, issuedA = issued(), issuedB = issued(b);
  const f = fixture(item => {
    if (item.path === 'login' && item.data.identifier === 'A') { first = item; return null; }
    return { statusCode: 200, data: item.path === 'login' ? issuedB : { ok: true } };
  });
  try {
    const a = login(f, 'A'), rejected = assert.rejects(a, { name: 'AbortError' }); await tick();
    await login(f, 'B'); await rejected;
    first.success({ statusCode: 200, data: issuedA }); await tick();
    assert.equal(f.client.publicApi.state().userId, b.id);
    assert.ok(f.requests.some(item => item.path === 'logout' && item.header.Authorization === `Bearer ${issuedA.session.accessToken}`));
    assert.equal([...f.storage.values()][0].user.id, b.id);
  } finally { f.close(); }
});

test('failed local credential persistence retires the issued bearer and leaves the UI anonymous', async () => {
  const result = issued(), f = fixture(item => ({ statusCode: 200, data: item.path === 'login' ? result : { ok: true } }));
  f.wx.setStorageSync = () => { throw new Error('synthetic quota'); };
  try {
    await assert.rejects(login(f), /无法保存/); await tick();
    assert.equal(f.client.publicApi.state().userId, null);
    assert.ok(f.requests.some(item => item.path === 'logout' && item.header.Authorization === `Bearer ${result.session.accessToken}`));
  } finally { f.close(); }
});

test('unbound WeChat does not create an account; authenticated binding rechecks the exact website owner', async () => {
  const session = issued();
  const f = fixture(item => {
    if (item.path === 'login') return { statusCode: 200, data: session };
    if (item.path === 'wechat') return { statusCode: 200, data: { authenticated: false, needsBinding: true,
      binding: { challengeToken: token(), expiresAt: new Date(Date.now() + 120000).toISOString(), requiresAuthenticatedExchange: !item.header.Authorization } } };
    return { statusCode: 200, data: { linked: true, user: owner } };
  });
  try {
    assert.deepEqual(await f.client.publicApi.wechat(), { needsLogin: true }); assert.equal(f.storage.size, 0);
    await login(f); assert.equal((await f.client.publicApi.wechat()).needsBinding, true);
    await f.client.publicApi.bind('synthetic-binding-password');
    const bind = f.requests.find(item => item.url.endsWith('/wechat/bind'));
    assert.equal(bind.data.expectedOwner, owner.id); assert.equal(bind.header.Authorization, `Bearer ${session.session.accessToken}`);
    assert.equal(f.client.publicApi.state().wechatLinked, true);
    assert.doesNotMatch(JSON.stringify(f.client.publicApi.state()), /challengeToken|accessToken|password/);
  } finally { f.close(); }
});

test('malformed success or business-error 409 never becomes an empty cloud snapshot', async () => {
  let reply = { statusCode: 409, data: { error: 'sync_mutation_reused' } };
  const f = fixture(item => item.path === 'login' ? { statusCode: 200, data: issued() } : reply);
  try {
    await login(f);
    await assert.rejects(f.fetch('/api/auth/sync', { method: 'PUT', body: '{}' }), /本机内容仍会保留/);
    reply = { statusCode: 200, data: { revision: 1, state: {} } };
    await assert.rejects(f.fetch('/api/auth/sync'), /本机内容仍会保留/);
  } finally { f.close(); }
});

test('failed removal of an old local login refuses a new login before transmitting its password', async () => {
  const f = fixture(item => ({ statusCode: 200, data: item.path === 'login' ? issued() : { ok: true } }));
  try {
    await login(f); f.wx.removeStorageSync = () => { throw new Error('synthetic storage failure'); };
    const count = f.requests.filter(item => item.path === 'login').length;
    await assert.rejects(login(f, 'another-user'), /无法清除旧登录状态/);
    assert.equal(f.requests.filter(item => item.path === 'login').length, count);
    assert.equal(f.client.publicApi.state().userId, null);
  } finally { f.close(); }
});

test('cancelled binding cannot be revived by a completed late request', async () => {
  let pending;
  const f = fixture(item => {
    if (item.path === 'login') return { statusCode: 200, data: issued() };
    if (item.path === 'wechat') return { statusCode: 200, data: { needsBinding: true, binding: { challengeToken: token(), expiresAt: new Date(Date.now() + 120000).toISOString(), requiresAuthenticatedExchange: false } } };
    pending = item; return null;
  });
  try {
    await login(f); await f.client.publicApi.wechat();
    const binding = f.client.publicApi.bind('synthetic-password'), rejected = assert.rejects(binding, { name: 'AbortError' });
    await tick(); f.client.publicApi.cancelBinding(); pending.success({ statusCode: 200, data: { linked: true, user: owner } }); await rejected;
    assert.equal(f.client.publicApi.state().wechatLinked, false);
  } finally { f.close(); }
});

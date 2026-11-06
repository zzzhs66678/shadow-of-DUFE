import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createAuthStore } from '../src/db.mjs';
import { createAuthServer } from '../src/server.mjs';
import { validateSyncWrite } from '../src/sync-contract.mjs';
import { createOpaqueToken, tokenDigest } from '../src/tokens.mjs';
import { miniSessionDigest } from '../src/miniprogram-routes.mjs';
import { parseTrustedProxies } from '../src/request-security.mjs';
const require = createRequire(import.meta.url);
const { createNativeAccountClient } = require('../../../miniprogram-website/native-account.cjs');
const { transformSync } = require('esbuild');

let database;
after(async () => { await database?.close(); });
const pepper = 'synthetic-native-sync-pepper-for-isolated-tests';
const state = () => ({ profile: null, skipped: false, plans: [{ id: 'default', name: '合成课表',
  scheduleIds: ['fall-section-01-weeks-1-9', 'fall-section-01-weeks-9-18'] }], activePlanId: 'default',
  activities: [], assignments: [], academicSnapshots: [], trainingPlan: null, favoriteRooms: [], recentRooms: [], preferredTerm: 'fall', theme: 'system' });
const payload = (baseRevision = 0, value = state()) => ({ mutationId: `test-sync-${randomUUID()}`, baseRevision, clientUpdatedAt: new Date().toISOString(), state: value });

// Real migrations/store/HTTP run in embedded PostgreSQL. Connections are
// deliberately serialized; native PostgreSQL multiconnection is a separate gate.
async function fixture({ enabled = true } = {}) {
  if (!database) { database = new PGlite(); await database.waitReady; }
  const db = database;
  await db.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const migrations = new URL('../../../ops/postgres/migrations/', import.meta.url);
  for (const file of (await readdir(migrations)).filter(file => /^\d{4}.*\.sql$/.test(file) && Number(file.slice(0, 4)) <= 33).sort()) {
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  const query = async (sql, values) => { const r = await db.query(sql, values); return { ...r, rowCount: r.rows.length || r.affectedRows || 0 }; };
  let tail = Promise.resolve(), beforeQuery = null;
  const pool = { query, async connect() {
    const previous = tail; let release; tail = new Promise(resolve => { release = resolve; }); await previous;
    return { async query(sql, values) { if (beforeQuery) await beforeQuery(sql, values); return query(sql, values); }, release };
  } };
  const store = createAuthStore(pool), userId = randomUUID(), otherId = randomUUID();
  await query("INSERT INTO app_users(id,username,normalized_username,display_name) VALUES($1,'native-fixture','native-fixture','合成账号'),($2,'other-fixture','other-fixture','其他合成账号')", [userId, otherId]);
  await query("INSERT INTO password_credentials(user_id,password_hash,password_changed_at) VALUES($1,'synthetic-hash',now())", [userId]);
  const nativeToken = createOpaqueToken(), webToken = createOpaqueToken(), sessionId = randomUUID();
  await query("INSERT INTO user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour'),($4,$2,$5,clock_timestamp()+interval '1 hour')",
    [sessionId, userId, miniSessionDigest(nativeToken, pepper), randomUUID(), tokenDigest(webToken, pepper)]);
  const config = { tokenPepper: pepper, miniProgramEnabled: true, miniProgramSyncEnabled: enabled, credentialsEnabled: true,
    registrationMode: 'disabled', passwordResetMode: 'disabled', emailVerificationMode: 'disabled',
    allowedOrigins: new Set(['https://dufesh.cn']), sessionCookie: '__Host-dufesh_session', deviceCookie: '__Host-dufesh_device',
    sessionMaxAgeSeconds: 86400, trustedProxyRanges: parseTrustedProxies('127.0.0.1/32') };
  const limiter = { consume: async () => true };
  const server = createAuthServer({ store, config,
    passwordService: { hash: async () => 'synthetic-hash', verify: async (hash, secret) => hash === 'synthetic-hash' && secret === 'synthetic-password' },
    rateLimiters: { read: limiter, write: limiter, credential: limiter, authNetwork: limiter, authAccount: limiter } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: `Bearer ${nativeToken}`, 'Content-Type': 'application/json' };
  async function request(path, options = {}) { const r = await fetch(base + path, options); return { status: r.status, body: await r.json(), headers: r.headers }; }
  const write = value => request('/api/auth/miniprogram/sync', { method: 'PUT', headers, body: JSON.stringify(value) });
  return { db, query, store, userId, otherId, nativeToken, webToken, sessionId, headers, request, write, base,
    intercept: callback => { beforeQuery = callback; },
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}

test('native writes reuse the exact website UUID, state and CAS; two week ranges stay separate', async () => {
  const f = await fixture(); try {
    const input = payload(), first = await f.write(input);
    assert.equal(first.status, 200); assert.equal(first.body.revision, 1); assert.equal(first.headers.get('set-cookie'), null);
    assert.deepEqual(first.body.state.plans[0].scheduleIds, input.state.plans[0].scheduleIds);
    const website = await f.request('/api/auth/sync', { headers: { Cookie: `__Host-dufesh_session=${f.webToken}` } });
    assert.deepEqual(website.body, { revision: first.body.revision, state: first.body.state });
    const retry = await f.write(input); assert.equal(retry.body.deduplicated, true); assert.equal(retry.body.revision, 1);
    const conflict = await f.write(payload()); assert.equal(conflict.status, 409); assert.equal(conflict.body.conflict, true);
    assert.deepEqual(conflict.body.state, first.body.state);
    const reused = await f.write({ ...input, state: { ...input.state, theme: 'night' } });
    assert.equal(reused.status, 409); assert.equal(reused.body.error, 'sync_mutation_reused');
    assert.equal((await f.store.getPersonalState(f.otherId)).revision, 0);
  } finally { await f.close(); }
});

test('browser and native writers share conflict revisions and never silently replace newer website changes', async () => {
  const f = await fixture(); try {
    await f.write(payload());
    const web = await f.request('/api/auth/sync', { method: 'PUT', headers: { Cookie: `__Host-dufesh_session=${f.webToken}`, Origin: 'https://dufesh.cn', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload(1, { ...state(), theme: 'night' })) });
    assert.equal(web.status, 200); assert.equal(web.body.revision, 2);
    const native = await f.write(payload(1)); assert.equal(native.status, 409); assert.equal(native.body.state.theme, 'night');
    const identity = await f.request('/api/auth/miniprogram/session', { headers: f.headers });
    assert.equal(identity.body.user.id, f.userId); assert.equal(identity.body.user.emailVerified, false);
    assert.equal(identity.body.user.avatarUrl, null); assert.equal(identity.body.session.accessToken, undefined);
  } finally { await f.close(); }
});

test('origin/query/cookie substitution/foreign owner and malformed writes never reach state mutation', async () => {
  const f = await fixture(); try {
    for (const [headers, suffix, value, status] of [
      [{ 'Content-Type': 'application/json' }, '', payload(), 401],
      [{ Cookie: `__Host-dufesh_session=${f.nativeToken}`, 'Content-Type': 'application/json' }, '', payload(), 401],
      [{ ...f.headers, Authorization: `Bearer ${f.webToken}` }, '', payload(), 401],
      [{ ...f.headers, Origin: 'https://dufesh.cn' }, '', payload(), 403],
      [f.headers, '?userId=other', payload(), 400],
      [f.headers, '', { ...payload(), userId: f.otherId }, 400],
      [f.headers, '', { ...payload(), state: { plans: [] } }, 400],
    ]) assert.equal((await f.request('/api/auth/miniprogram/sync' + suffix, { method: 'PUT', headers, body: JSON.stringify(value) })).status, status);
    assert.equal((await f.store.getPersonalState(f.userId)).revision, 0);
  } finally { await f.close(); }
});

test('revocation after HTTP preflight is rechecked within the actual transaction', async () => {
  const f = await fixture(); try {
    let done = false;
    f.intercept(async sql => {
      if (!done && sql === 'BEGIN') { done = true; await f.query('UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [f.sessionId]); }
    });
    assert.equal((await f.write(payload())).status, 401);
    assert.equal((await f.store.getPersonalState(f.userId)).revision, 0);
  } finally { await f.close(); }
});

test('wrong exact session, disabled principal and expiry at commit roll back every write', async () => {
  const f = await fixture(); try {
    const auth = { sessionId: f.sessionId, sessionTokenHash: miniSessionDigest(f.nativeToken, pepper) };
    await assert.rejects(f.store.replacePersonalState(f.userId, validateSyncWrite(payload()), { ...auth, sessionId: randomUUID() }), { code: 'MINI_AUTHENTICATION_REQUIRED' });
    await f.query("UPDATE app_users SET status='disabled' WHERE id=$1", [f.userId]);
    await assert.rejects(f.store.replacePersonalState(f.userId, validateSyncWrite(payload()), auth), { code: 'MINI_AUTHENTICATION_REQUIRED' });
    await f.query("UPDATE app_users SET status='active' WHERE id=$1", [f.userId]);
    let once = false;
    f.intercept(async sql => {
      if (!once && sql.includes('INSERT INTO user_sync_mutations')) {
        once = true; await f.query("UPDATE user_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [f.sessionId]);
      }
    });
    assert.equal((await f.write(payload())).status, 401);
    assert.equal((await f.store.getPersonalState(f.userId)).revision, 0);
    assert.equal((await f.query('SELECT count(*)::int AS n FROM timetable_plans')).rows[0].n, 0);
    assert.equal((await f.query('SELECT count(*)::int AS n FROM user_sync_mutations')).rows[0].n, 0);
  } finally { await f.close(); }
});

test('new write gate is off by default and preserves the deployed read-only snapshot endpoint', async () => {
  const f = await fixture({ enabled: false }); try {
    assert.equal((await f.write(payload())).status, 503);
    const caps = await f.request('/api/auth/miniprogram/capabilities');
    assert.equal(caps.body.personalSyncWrite, false);
    assert.equal((await f.request('/api/auth/miniprogram/snapshot', { headers: f.headers })).status, 200);
    assert.equal((await f.request('/api/auth/miniprogram/snapshot', { method: 'PUT', headers: f.headers, body: '{}' })).status, 405);
  } finally { await f.close(); }
});

test('the original website sync algorithm edits through native HTTP and PostgreSQL, merges browser changes and preserves true conflicts', async () => {
  const f = await fixture(), clients = [];
  const original = await readFile(new URL('../../../app/personal-sync.ts', import.meta.url), 'utf8');
  const code = transformSync(original, { loader: 'ts', format: 'cjs', target: 'es2020' }).code;
  const httpFetch = globalThis.fetch;
  function device() {
    const storage = new Map();
    const window = { URL, Event, dispatchEvent() {} };
    const wx = { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value), removeStorageSync: key => storage.delete(key),
      request(options) {
        const controller = new AbortController();
        void httpFetch(f.base + new URL(options.url).pathname, { method: options.method, headers: options.header,
          ...(options.data === undefined ? {} : { body: JSON.stringify(options.data) }), signal: controller.signal })
          .then(async result => options.success({ statusCode: result.status, data: await result.json() }), () => options.fail());
        return { abort: () => controller.abort() };
      } };
    const client = createNativeAccountClient(window, wx); clients.push(client);
    const mappedFetch = (path, options) => client.fetch(new URL(path, 'https://dufesh.cn'), options);
    const pageModule = { exports: {} };
    vm.runInNewContext(code, { module: pageModule, exports: pageModule.exports, fetch: mappedFetch, crypto: webcrypto, structuredClone });
    return { client, fetch: mappedFetch, sync: pageModule.exports.synchronizePersonalState, storage };
  }
  try {
    const a = device();
    const login = await a.fetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'native-fixture', password: 'synthetic-password' }) });
    assert.equal(login.status, 200); assert.equal((await login.json()).user.id, f.userId);
    assert.equal((await login.json()).session, undefined);
    const first = await a.sync({ userId: f.userId, localState: state(), localStatePresent: true, priorMetadata: null });
    assert.equal(first.status, 'uploaded'); assert.equal(first.metadata.revision, 1);
    const browser = { ...first.state, plans: [{ ...first.state.plans[0], name: '网页修改的方案' }] };
    assert.equal((await f.request('/api/auth/sync', { method: 'PUT', headers: { Cookie: `__Host-dufesh_session=${f.webToken}`, Origin: 'https://dufesh.cn', 'Content-Type': 'application/json' }, body: JSON.stringify(payload(1, browser)) })).status, 200);
    const merged = await a.sync({ userId: f.userId, localState: { ...first.state, favoriteRooms: ['之远楼-102'] }, localStatePresent: true, priorMetadata: first.metadata });
    assert.equal(merged.status, 'uploaded'); assert.equal(merged.state.plans[0].name, '网页修改的方案');
    assert.equal(merged.state.favoriteRooms[0], '之远楼-102'); assert.equal(merged.metadata.revision, 3);
    const b = device();
    await b.fetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'native-fixture', password: 'synthetic-password' }) });
    const secondDevice = await b.sync({ userId: f.userId, localState: state(), localStatePresent: false, priorMetadata: null });
    assert.equal(secondDevice.metadata.revision, 3); assert.equal(secondDevice.state.plans[0].name, '网页修改的方案');
    assert.equal(secondDevice.state.favoriteRooms[0], '之远楼-102');
    await f.store.replacePersonalState(f.userId, validateSyncWrite(payload(3, { ...merged.state, plans: [{ ...merged.state.plans[0], name: '网页再次修改' }] })));
    const conflict = await a.sync({ userId: f.userId, localState: { ...merged.state, plans: [{ ...merged.state.plans[0], name: '小程序离线修改' }] }, localStatePresent: true, priorMetadata: merged.metadata });
    assert.equal(conflict.status, 'conflict'); assert.ok(conflict.metadata.pendingConflicts.length > 0);
    assert.equal((await f.store.getPersonalState(f.userId)).revision, 4);
    assert.equal((await a.fetch('/api/auth/logout', { method: 'POST' })).status, 200);
    assert.equal((await a.fetch('/api/auth/sync')).status, 401);
    assert.equal((await b.fetch('/api/auth/sync')).status, 200);
    assert.equal((await f.request('/api/auth/sync', { headers: { Cookie: `__Host-dufesh_session=${f.webToken}` } })).status, 200);
  } finally { clients.forEach(client => client.dispose()); await f.close(); }
});

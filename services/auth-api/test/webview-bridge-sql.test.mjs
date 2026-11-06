import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import test, { after } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createWebviewBridgeStore } from '../src/webview-bridge-store.mjs';
import { createAuthStore } from '../src/db.mjs';
import { createOpaqueToken, tokenDigest } from '../src/tokens.mjs';
import { miniSessionDigest } from '../src/miniprogram-routes.mjs';

const appId = 'wx1cb3e08b6adc0fcd';
const digest = value => createHash('sha256').update(value).digest('hex');
const migration = new URL('../../../ops/postgres/migrations/0034_miniprogram_webview_bridge.sql', import.meta.url);
let sharedDatabase;
after(async () => { if (sharedDatabase) await sharedDatabase.close(); });

// The real bridge migration and store run against embedded PostgreSQL. Minimal
// identity tables mirror the columns and composite key the bridge consumes;
// full migrations/runner ACL and concurrent native PG remain separate gates.
async function fixture() {
  // Cases are sequential and reset their schema. One WASM engine avoids
  // retaining multiple PGlite heaps during the broader auth test suite.
  if (!sharedDatabase) { sharedDatabase = new PGlite(); await sharedDatabase.waitReady; }
  const db = sharedDatabase;
  await db.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.exec(`CREATE TABLE app_users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), username text, display_name text,
    status text NOT NULL DEFAULT 'active', last_login_at timestamptz, updated_at timestamptz DEFAULT now()
  );
  CREATE TABLE user_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    device_id uuid, token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, revoked_at timestamptz,
    UNIQUE (id, user_id)
  );`);
  await db.exec(await readFile(migration, 'utf8'));
  const query = async (sql, values) => {
    const result = await db.query(sql, values);
    return { ...result, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  let tail = Promise.resolve();
  const pool = {
    query,
    async connect() {
      const previous = tail;
      let release;
      tail = new Promise(resolve => { release = resolve; });
      await previous;
      return { query, release };
    },
  };
  const store = createWebviewBridgeStore({ pool, claimAnonymousDevice: async () => null });
  const users = {};
  for (const name of ['owner', 'other']) {
    const userId = randomUUID(), sessionId = randomUUID(), sessionTokenHash = digest(`synthetic-native-${name}`);
    await query('INSERT INTO app_users(id,username,display_name) VALUES($1,$2,$3)', [userId, name, `合成账号${name}`]);
    await query("INSERT INTO user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')", [sessionId, userId, sessionTokenHash]);
    users[name] = { userId, sessionId, sessionTokenHash };
  }
  async function flow() {
    const id = randomUUID();
    const input = { appId, flowHash: digest(`flow:${id}`), approvalHash: digest(`approval:${id}`),
      browserHash: digest(`browser:${id}`), challengeHash: digest(`challenge:${id}`), browserSessionHash: null,
      expiresAt: new Date(Date.now() + 90_000) };
    await store.createWebviewFlow(input);
    return input;
  }
  const approve = (flowInput, actor = 'owner') => store.approveWebviewFlow({ ...flowInput, ...users[actor] });
  const consumeInput = (flowInput, extra = {}) => ({ ...flowInput, expectedOwner: users.owner.userId,
    sessionTokenHash: digest(`synthetic-website:${randomUUID()}`), sessionExpiresAt: new Date(Date.now() + 86_400_000),
    anonymousDeviceId: null, ...extra });
  return { db, pool, query, store, users, flow, approve, consumeInput };
}

test('bridge SQL constrains hashes, lifetime, state and exact native session ownership', async () => {
  const f = await fixture();
  assert.equal(await f.store.webviewBridgeReady(), true);
  const valid = await f.flow();
  const insert = (columns, placeholders, values) => f.query(`INSERT INTO miniprogram_webview_flows(flow_hash,approval_hash,app_id,expires_at${columns})
    VALUES($1,$2,$3,clock_timestamp()+interval '1 minute'${placeholders})`, [digest(randomUUID()), valid.approvalHash, appId, ...values]);
  await assert.rejects(f.query("INSERT INTO miniprogram_webview_flows(flow_hash,approval_hash,app_id,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '3 minutes')", [digest(randomUUID()), valid.approvalHash, appId]), { code: '23514' });
  await assert.rejects(insert(',browser_hash', ',$4', ['plaintext-secret']), { code: '23514' });
  await assert.rejects(insert(',browser_hash', ',$4', [valid.browserHash]), { code: '23514' });
  await assert.rejects(insert(',approved_at', ',clock_timestamp()', []), { code: '23514' });
  await assert.rejects(insert(',consumed_at', ',clock_timestamp()', []), { code: '23514' });
  await assert.rejects(insert(',user_id,native_session_id,native_session_hash,approved_at,browser_hash,challenge_hash,browser_bound_at',
    ',$4,$5,$6,clock_timestamp(),$7,$8,clock_timestamp()', [f.users.owner.userId, f.users.other.sessionId,
      f.users.other.sessionTokenHash, valid.browserHash, valid.challengeHash]), { code: '23503' });
});

test('the first browser binding and challenge remain stable across retries and cannot be replaced', async () => {
  const f = await fixture(), flow = await f.flow();
  const first = await f.store.beginWebviewFlow(flow);
  assert.equal(first.state, 'pending_native');
  const bound = (await f.query('SELECT browser_hash,challenge_hash,initial_browser_session_hash,browser_bound_at FROM miniprogram_webview_flows WHERE flow_hash=$1', [flow.flowHash])).rows[0];
  assert.deepEqual(await f.store.beginWebviewFlow(flow), first);
  await assert.rejects(f.store.beginWebviewFlow({ ...flow, browserHash: digest('a different browser') }), { code: 'BRIDGE_BROWSER_MISMATCH' });
  await assert.rejects(f.store.beginWebviewFlow({ ...flow, challengeHash: digest('a replacement challenge') }), { code: 'BRIDGE_CONFLICT' });
  await assert.rejects(f.store.beginWebviewFlow({ ...flow, browserSessionHash: f.users.other.sessionTokenHash }), { code: 'BRIDGE_ACCOUNT_CHANGED' });
  assert.deepEqual((await f.query('SELECT browser_hash,challenge_hash,initial_browser_session_hash,browser_bound_at FROM miniprogram_webview_flows WHERE flow_hash=$1', [flow.flowHash])).rows[0], bound);
  await assert.rejects(f.approve({ ...flow, challengeHash: digest('incorrect challenge') }), { code: 'BRIDGE_CONFLICT' });
  await assert.rejects(f.approve({ ...flow, approvalHash: digest('incorrect approval secret') }), { code: 'BRIDGE_CONFLICT' });
  const result = await f.approve(flow);
  assert.equal(result.approved, true);
  assert.equal(result.user.id, f.users.owner.userId);
  assert.equal((await f.store.getWebviewFlowStatus(flow)).state, 'approved');
  assert.equal((await f.store.beginWebviewFlow(flow)).state, 'approved');
});

test('approval requires the exact live native session and expected flow app', async () => {
  const f = await fixture(), flow = await f.flow();
  await f.store.beginWebviewFlow(flow);
  await assert.rejects(f.store.approveWebviewFlow({ ...flow, ...f.users.owner, sessionId: f.users.other.sessionId }), { code: 'BRIDGE_AUTHENTICATION_REQUIRED' });
  await assert.rejects(f.store.approveWebviewFlow({ ...flow, ...f.users.owner, sessionTokenHash: f.users.other.sessionTokenHash }), { code: 'BRIDGE_AUTHENTICATION_REQUIRED' });
  await assert.rejects(f.approve({ ...flow, appId: 'wx0000000000000000' }), { code: 'BRIDGE_EXPIRED' });
  await f.query('UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [f.users.owner.sessionId]);
  await assert.rejects(f.approve(flow), { code: 'BRIDGE_AUTHENTICATION_REQUIRED' });
});

test('consumption creates one separate website session for the same UUID and caps expiry to native expiry', async () => {
  const f = await fixture(), flow = await f.flow();
  await f.store.beginWebviewFlow(flow);
  await f.approve(flow);
  const input = f.consumeInput(flow), before = (await f.query('SELECT count(*) AS n FROM user_sessions')).rows[0].n;
  const result = await f.store.consumeWebviewFlow(input);
  assert.equal(result.user.id, f.users.owner.userId);
  const sessions = await f.query('SELECT user_id,token_hash,expires_at FROM user_sessions WHERE token_hash IN ($1,$2) ORDER BY token_hash', [input.sessionTokenHash, f.users.owner.sessionTokenHash]);
  assert.equal(sessions.rowCount, 2);
  assert.ok(sessions.rows.every(row => row.user_id === f.users.owner.userId));
  assert.ok(sessions.rows.every(row => new Date(row.expires_at).getTime() === Date.parse(result.expiresAt)));
  assert.equal(Number((await f.query('SELECT count(*) AS n FROM user_sessions')).rows[0].n), Number(before) + 1);
  assert.equal((await f.store.getWebviewFlowStatus(flow)).state, 'consumed');
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(flow)), { code: 'BRIDGE_CONSUMED' });
  await assert.rejects(f.approve(flow), { code: 'BRIDGE_CONSUMED' });
});

test('consumption refuses mismatched browser, expected owner, or a website account changed after begin', async () => {
  const f = await fixture(), flow = await f.flow();
  await f.store.beginWebviewFlow(flow);
  await f.approve(flow);
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput({ ...flow, browserHash: digest('wrong browser') })), { code: 'BRIDGE_BROWSER_MISMATCH' });
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(flow, { expectedOwner: f.users.other.userId })), { code: 'BRIDGE_ACCOUNT_CHANGED' });
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(flow, { browserSessionHash: f.users.other.sessionTokenHash })), { code: 'BRIDGE_ACCOUNT_CHANGED' });
  assert.equal((await f.store.getWebviewFlowStatus(flow)).state, 'approved');
  assert.equal((await f.query('SELECT consumed_at FROM miniprogram_webview_flows WHERE flow_hash=$1', [flow.flowHash])).rows[0].consumed_at, null);
});

test('an existing different website UUID is never replaced by native approval', async () => {
  const f = await fixture(), flow = { ...await f.flow(), browserSessionHash: f.users.other.sessionTokenHash };
  await f.store.beginWebviewFlow(flow);
  await f.approve(flow);
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(flow)), { code: 'BRIDGE_ACCOUNT_CHANGED' });
  const existing = await f.query('SELECT revoked_at FROM user_sessions WHERE id=$1', [f.users.other.sessionId]);
  assert.equal(existing.rows[0].revoked_at, null);
  assert.equal(Number((await f.query('SELECT count(*) AS n FROM user_sessions')).rows[0].n), 2);
});

test('native revocation or account disable after approval prevents consumption', async () => {
  const f = await fixture(), first = await f.flow();
  await f.store.beginWebviewFlow(first);
  await f.approve(first);
  await f.query('UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [f.users.owner.sessionId]);
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(first)), { code: 'BRIDGE_AUTHENTICATION_REQUIRED' });
  await f.query('UPDATE user_sessions SET revoked_at=NULL WHERE id=$1', [f.users.owner.sessionId]);
  const second = await f.flow();
  await f.store.beginWebviewFlow(second);
  await f.approve(second);
  await f.query("UPDATE app_users SET status='disabled' WHERE id=$1", [f.users.owner.userId]);
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(second)), { code: 'BRIDGE_AUTHENTICATION_REQUIRED' });
  assert.equal(Number((await f.query('SELECT count(*) AS n FROM user_sessions')).rows[0].n), 2);
});

test('an expired flow is rejected without approval or session insertion', async () => {
  const f = await fixture(), flow = await f.flow();
  await f.query("UPDATE miniprogram_webview_flows SET created_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 second' WHERE flow_hash=$1", [flow.flowHash]);
  await assert.rejects(f.store.beginWebviewFlow(flow), { code: 'BRIDGE_EXPIRED' });
  await assert.rejects(f.approve(flow), { code: 'BRIDGE_EXPIRED' });
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(flow)), { code: 'BRIDGE_EXPIRED' });
});

test('concurrent consumption has one winner under transaction locks', async () => {
  const f = await fixture(), flow = await f.flow();
  await f.store.beginWebviewFlow(flow);
  await f.approve(flow);
  const outcomes = await Promise.allSettled([
    f.store.consumeWebviewFlow(f.consumeInput(flow)),
    f.store.consumeWebviewFlow(f.consumeInput(flow)),
  ]);
  assert.equal(outcomes.filter(row => row.status === 'fulfilled').length, 1);
  assert.deepEqual(outcomes.filter(row => row.status === 'rejected').map(row => row.reason.code), ['BRIDGE_CONSUMED']);
  assert.equal(Number((await f.query('SELECT count(*) AS n FROM user_sessions')).rows[0].n), 3);
});

test('website insertion failure rolls back flow consumption and last-login changes', async () => {
  const f = await fixture(), flow = await f.flow();
  await f.store.beginWebviewFlow(flow);
  await f.approve(flow);
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(flow, { sessionTokenHash: f.users.other.sessionTokenHash })), { code: '23505' });
  const rows = await f.query('SELECT consumed_at FROM miniprogram_webview_flows WHERE flow_hash=$1', [flow.flowHash]);
  assert.equal(rows.rows[0].consumed_at, null);
  assert.equal((await f.query('SELECT last_login_at FROM app_users WHERE id=$1', [f.users.owner.userId])).rows[0].last_login_at, null);
  assert.equal((await f.store.consumeWebviewFlow(f.consumeInput(flow))).user.id, f.users.owner.userId);
});

test('an existing website session for the same UUID can continue without revoking the prior session', async () => {
  const f = await fixture(), browserId = randomUUID(), browserHash = digest('synthetic-existing-website');
  await f.query("INSERT INTO user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')", [browserId, f.users.owner.userId, browserHash]);
  const flow = { ...await f.flow(), browserSessionHash: browserHash };
  await f.store.beginWebviewFlow(flow);
  await f.approve(flow);
  assert.equal((await f.store.consumeWebviewFlow(f.consumeInput(flow))).user.id, f.users.owner.userId);
  assert.equal((await f.query('SELECT revoked_at FROM user_sessions WHERE id=$1', [browserId])).rows[0].revoked_at, null);
});

test('expiry of an approved native session and revocation of an original website session both fail closed', async () => {
  const f = await fixture(), nativeFlow = await f.flow();
  await f.store.beginWebviewFlow(nativeFlow);
  await f.approve(nativeFlow);
  await f.query("UPDATE user_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [f.users.owner.sessionId]);
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(nativeFlow)), { code: 'BRIDGE_AUTHENTICATION_REQUIRED' });
  await f.query("UPDATE user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1", [f.users.owner.sessionId]);
  const browserId = randomUUID(), browserHash = digest('synthetic-website-to-revoke');
  await f.query("INSERT INTO user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')", [browserId, f.users.owner.userId, browserHash]);
  const browserFlow = { ...await f.flow(), browserSessionHash: browserHash };
  await f.store.beginWebviewFlow(browserFlow);
  await f.approve(browserFlow);
  await f.query('UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [browserId]);
  await assert.rejects(f.store.consumeWebviewFlow(f.consumeInput(browserFlow)), { code: 'BRIDGE_ACCOUNT_CHANGED' });
  assert.equal((await f.query('SELECT consumed_at FROM miniprogram_webview_flows WHERE flow_hash=$1', [browserFlow.flowHash])).rows[0].consumed_at, null);
});

test('a database failure after marking consumed rolls back the new session and the consumption together', async () => {
  const f = await fixture(), flow = await f.flow();
  await f.store.beginWebviewFlow(flow);
  await f.approve(flow);
  await f.db.exec(`CREATE FUNCTION reject_bridge_last_login() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic transaction failure'; END; $$;
    CREATE TRIGGER reject_bridge_last_login BEFORE UPDATE ON app_users FOR EACH ROW EXECUTE FUNCTION reject_bridge_last_login();`);
  const input = f.consumeInput(flow);
  await assert.rejects(f.store.consumeWebviewFlow(input), /synthetic transaction failure/);
  assert.equal((await f.query('SELECT consumed_at FROM miniprogram_webview_flows WHERE flow_hash=$1', [flow.flowHash])).rows[0].consumed_at, null);
  assert.equal((await f.query('SELECT id FROM user_sessions WHERE token_hash=$1', [input.sessionTokenHash])).rowCount, 0);
  await f.db.exec('DROP TRIGGER reject_bridge_last_login ON app_users; DROP FUNCTION reject_bridge_last_login();');
  assert.equal((await f.store.consumeWebviewFlow(f.consumeInput(flow))).user.id, f.users.owner.userId);
});

test('all 34 real migrations support same-UUID bridge consumption and native/website token separation', async () => {
  const f = await fixture();
  await f.db.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const directory = new URL('../../../ops/postgres/migrations/', import.meta.url);
  const migrations = (await readdir(directory)).filter(name => /^\d{4}_.+\.sql$/u.test(name)).sort();
  assert.equal(migrations.length, 34);
  for (const name of migrations) await f.db.exec(await readFile(new URL(name, directory), 'utf8'));
  const userId = randomUUID(), nativeSessionId = randomUUID();
  const pepper = 'synthetic-full-schema-bridge-pepper';
  const nativeToken = createOpaqueToken(), websiteToken = createOpaqueToken();
  const nativeHash = miniSessionDigest(nativeToken, pepper), websiteHash = tokenDigest(websiteToken, pepper);
  await f.query(`INSERT INTO app_users(id,username,normalized_username,display_name,registered_via)
    VALUES($1,'bridge_full_schema','bridge_full_schema','合成完整迁移账号','password')`, [userId]);
  await f.query("INSERT INTO user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')", [nativeSessionId, userId, nativeHash]);
  const flow = await f.flow();
  await f.store.beginWebviewFlow(flow);
  await f.store.approveWebviewFlow({ ...flow, userId, sessionId: nativeSessionId, sessionTokenHash: nativeHash });
  const result = await f.store.consumeWebviewFlow({ ...flow, expectedOwner: userId, anonymousDeviceId: null,
    sessionTokenHash: websiteHash, sessionExpiresAt: new Date(Date.now() + 86_400_000) });
  assert.equal(result.user.id, userId);
  const auth = createAuthStore(f.pool);
  assert.equal((await auth.getActiveSession(nativeHash)).userId, userId);
  assert.equal((await auth.getActiveSession(websiteHash)).userId, userId);
  assert.equal(await auth.getActiveSession(tokenDigest(nativeToken, pepper)), null);
  assert.equal(await auth.getActiveSession(miniSessionDigest(websiteToken, pepper)), null);
  assert.equal(Number((await f.query('SELECT count(*) AS n FROM user_sessions WHERE user_id=$1', [userId])).rows[0].n), 2);
  await assert.rejects(f.store.consumeWebviewFlow({ ...flow, expectedOwner: userId, anonymousDeviceId: null,
    sessionTokenHash: digest('synthetic replay'), sessionExpiresAt: new Date(Date.now() + 86_400_000) }), { code: 'BRIDGE_CONSUMED' });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import { createAuthStore } from '../services/auth-api/src/db.mjs';
import { validateSyncWrite } from '../services/auth-api/src/sync-contract.mjs';

const enabled = process.env.POSTGRES_INTEGRATION === 'true';
const hash = value => createHash('sha256').update(value).digest('hex');
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

// This gate deliberately has no embedded/serialized fallback. It must observe
// real blocked transactions using the existing isolated CI runtime role.
test('native source sync preserves CAS and session revocation across PostgreSQL connections',
  { skip: !enabled, timeout: 45000 }, async t => {
    assert.equal(process.env.PGHOST, '127.0.0.1');
    assert.match(process.env.POSTGRES_DB || '', /^dufesh_[a-z_]*(?:ci|test)$/);
    const pool = (user, password) => new pg.Pool({ host: '127.0.0.1', port: Number(process.env.PGPORT),
      database: process.env.POSTGRES_DB, user, password, max: 8, connectionTimeoutMillis: 3000, query_timeout: 10000 });
    const owner = pool(process.env.POSTGRES_USER, process.env.POSTGRES_PASSWORD);
    const runtime = pool(process.env.AUTH_DB_USER, process.env.AUTH_DB_PASSWORD);
    const userId = randomUUID(), sessionId = randomUUID(), sessionTokenHash = hash(randomUUID());
    const auth = { sessionId, sessionTokenHash }, store = createAuthStore(runtime);
    const state = () => ({ profile: null, skipped: false, plans: [{ id: 'default', name: '并发合成课表',
      scheduleIds: ['same-section-weeks-1-9', 'same-section-weeks-9-18'] }], activePlanId: 'default',
      activities: [], assignments: [], academicSnapshots: [], trainingPlan: null, favoriteRooms: [], recentRooms: [], preferredTerm: 'fall', theme: 'system' });
    const payload = (revision, theme = 'system') => validateSyncWrite({ mutationId: 'native-pg-' + randomUUID(),
      baseRevision: revision, clientUpdatedAt: new Date().toISOString(), state: { ...state(), theme } });
    async function restoreSession() {
      await owner.query("UPDATE user_sessions SET revoked_at=NULL,expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1", [sessionId]);
    }
    async function waitForBlock(pid) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const result = await owner.query('SELECT cardinality(pg_blocking_pids($1)) AS blockers', [pid]);
        if (result.rows[0].blockers > 0) return;
        await new Promise(resolve => setTimeout(resolve, 15));
      }
      assert.fail('Expected an actual row lock wait on a separate PostgreSQL connection');
    }
    try {
      const username = 'native-sync-' + userId;
      await owner.query('INSERT INTO app_users(id,username,normalized_username) VALUES($1,$2,$2)', [userId, username]);
      await owner.query("INSERT INTO user_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')", [sessionId,userId,sessionTokenHash]);

      await t.test('a first browser profile and a native writer do not deadlock on the account foreign key', async () => {
        // An existing revision row makes ON CONFLICT skip the account FK check.
        // The browser takes the revision lock before inserting its first profile.
        await owner.query('INSERT INTO user_sync_states(user_id) VALUES($1)', [userId]);
        const browserLocked = deferred(), nativeLocked = deferred(), release = deferred();
        let browserWrite, nativeWrite;
        const observed = (native) => createAuthStore({ async connect() {
          const client = await runtime.connect();
          return { release: () => client.release(), async query(sql, values) {
            const result = await client.query(sql, values);
            if (native && sql.startsWith('SELECT status FROM app_users')) nativeLocked.resolve(client.processID);
            if (!native && sql.includes('FROM user_sync_states') && sql.includes('FOR UPDATE')) {
              browserLocked.resolve(); await release.promise;
            }
            return result;
          } };
        } });
        try {
          browserWrite = observed(false).replacePersonalState(userId, payload(0));
          await browserLocked.promise;
          nativeWrite = observed(true).replacePersonalState(userId, payload(0), auth);
          const pid = await nativeLocked.promise;
          await waitForBlock(pid); release.resolve();
          assert.equal((await browserWrite).revision, 1);
          const conflict = await nativeWrite; assert.equal(conflict.conflict, true); assert.equal(conflict.revision, 1);
        } finally { release.resolve(); await Promise.allSettled([browserWrite,nativeWrite]); }
      });

      await t.test('browser and native simultaneous writes have one revision winner', async () => {
        const writes = await Promise.all(Array.from({ length: 6 }, (_, i) =>
          store.replacePersonalState(userId, payload(1, i % 2 ? 'night' : 'system'), i % 2 ? auth : null)));
        assert.equal(writes.filter(value => !value.conflict).length, 1);
        assert.equal(writes.filter(value => value.conflict).length, 5);
        assert.ok(writes.every(value => value.revision === 2));
        assert.deepEqual((await store.getPersonalState(userId)).state.plans[0].scheduleIds, state().plans[0].scheduleIds);
      });
      await t.test('retries of one mutation commit once across six native connections', async () => {
        const input = payload(2);
        const writes = await Promise.all(Array.from({ length: 6 }, () => store.replacePersonalState(userId, input, auth)));
        assert.equal(writes.filter(value => !value.deduplicated).length, 1);
        assert.equal(writes.filter(value => value.deduplicated).length, 5);
        assert.ok(writes.every(value => !value.conflict && value.revision === 3));
      });
      await t.test('revocation winning the session row lock rejects a waiting native writer', async () => {
        const blocker = await owner.connect(), entered = deferred();
        let writing;
        try {
          await blocker.query('BEGIN');
          await blocker.query('SELECT id FROM user_sessions WHERE id=$1 FOR UPDATE', [sessionId]);
          const guarded = createAuthStore({ async connect() {
            const client = await runtime.connect();
            return { release: () => client.release(), async query(sql, values) {
              if (sql.includes('SELECT id FROM user_sessions') && sql.includes('FOR UPDATE')) entered.resolve(client.processID);
              return client.query(sql, values);
            } };
          } });
          writing = guarded.replacePersonalState(userId, payload(3), auth);
          // Attach rejection handling before releasing the blocking transaction.
          const rejected = assert.rejects(writing, { code: 'MINI_AUTHENTICATION_REQUIRED' });
          const pid = await entered.promise;
          await waitForBlock(pid);
          await blocker.query('UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [sessionId]);
          await blocker.query('COMMIT');
          await rejected;
          assert.equal((await store.getPersonalState(userId)).revision, 3);
        } finally {
          await blocker.query('ROLLBACK'); blocker.release(); await writing?.catch(() => {}); await restoreSession();
        }
      });
      await t.test('a valid writer holding the session commits before a waiting logout', async () => {
        const entered = deferred(), release = deferred(), revoker = await runtime.connect();
        let writing, revoking;
        try {
          const guarded = createAuthStore({ async connect() {
            const client = await runtime.connect();
            return { release: () => client.release(), async query(sql, values) {
              const result = await client.query(sql, values);
              if (sql.includes('SELECT id FROM user_sessions') && sql.includes('FOR UPDATE')) {
                entered.resolve(); await release.promise;
              }
              return result;
            } };
          } });
          writing = guarded.replacePersonalState(userId, payload(3), auth);
          await entered.promise;
          revoking = revoker.query('UPDATE user_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [sessionId]);
          await waitForBlock(revoker.processID);
          release.resolve();
          assert.equal((await writing).revision, 4); await revoking;
          await assert.rejects(store.replacePersonalState(userId, payload(4), auth), { code: 'MINI_AUTHENTICATION_REQUIRED' });
          assert.equal((await store.getPersonalState(userId)).revision, 4);
        } finally {
          release.resolve(); await Promise.allSettled([writing,revoking]); revoker.release(); await restoreSession();
        }
      });
      await t.test('expiry before commit rolls back all native rows and the revision', async () => {
        let waited = false;
        const expiring = createAuthStore({ async connect() {
          const client = await runtime.connect();
          return { release: () => client.release(), async query(sql, values) {
            if (!waited && sql.includes('SELECT id FROM user_sessions') && !sql.includes('FOR UPDATE')) {
              waited = true;
              // Use the real database clock, not a mocked Date or an UPDATE
              // from another transaction that would itself wait on our lock.
              await client.query("SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM expires_at-clock_timestamp()))::double precision+0.03) FROM user_sessions WHERE id=$1", [sessionId]);
            }
            return client.query(sql, values);
          } };
        } });
        await owner.query("UPDATE user_sessions SET expires_at=clock_timestamp()+interval '1 second' WHERE id=$1", [sessionId]);
        const input = payload(4);
        await assert.rejects(expiring.replacePersonalState(userId, input, auth), { code: 'MINI_AUTHENTICATION_REQUIRED' });
        assert.equal(waited, true); assert.equal((await store.getPersonalState(userId)).revision, 4);
        assert.equal((await owner.query('SELECT count(*)::int AS n FROM user_sync_mutations WHERE user_id=$1 AND mutation_id=$2', [userId,input.mutationId])).rows[0].n, 0);
      });
    } finally {
      await owner.query('DELETE FROM app_users WHERE id=$1', [userId]);
      await Promise.all([owner.end(),runtime.end()]);
    }
  });

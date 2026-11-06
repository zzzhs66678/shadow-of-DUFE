function reject(code) { throw Object.assign(new Error("Webview login was rejected"), { code }); }
const fail = (condition, code) => { if (condition) reject(code); };
const iso = value => new Date(value).toISOString();
const userView = row => ({ id: String(row.user_id), accountName: row.display_name ?? row.username ?? "网站账号" });
function activeFlow(row) {
  fail(!row || new Date(row.expires_at).getTime() <= Date.now(), "BRIDGE_EXPIRED");
  return row;
}
function browserFlow(row, input) {
  activeFlow(row);
  fail(row.browser_hash !== input.browserHash, "BRIDGE_BROWSER_MISMATCH");
  if (!row.consumed_at) {
    fail(row.initial_browser_session_hash !== input.browserSessionHash, "BRIDGE_ACCOUNT_CHANGED");
  }
}
function view(row) {
  return { state: row.consumed_at ? "consumed" : row.approved_at ? "approved" : "pending_native",
    expiresAt: iso(row.expires_at), ...(row.approved_at ? { user: userView(row) } : {}) };
}
async function transaction(pool, run) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}
async function exactNative(client, { userId, sessionId, sessionTokenHash }) {
  // Recovery uses account -> credential -> sessions. Never lock the flow first.
  const user = await client.query("SELECT id AS user_id, username, display_name, status FROM app_users WHERE id = $1 FOR UPDATE", [userId]);
  fail(user.rowCount !== 1 || user.rows[0].status !== "active", "BRIDGE_AUTHENTICATION_REQUIRED");
  const session = await client.query(
    `SELECT id, expires_at FROM user_sessions WHERE id = $1 AND user_id = $2 AND token_hash = $3
       AND revoked_at IS NULL AND expires_at > clock_timestamp() FOR UPDATE`, [sessionId, userId, sessionTokenHash]);
  fail(session.rowCount !== 1, "BRIDGE_AUTHENTICATION_REQUIRED");
  return { user: user.rows[0], session: session.rows[0] };
}

export function createWebviewBridgeStore({ pool, claimAnonymousDevice }) {
  return {
    async webviewBridgeReady() {
      const result = await pool.query("SELECT to_regclass('public.miniprogram_webview_flows') IS NOT NULL AS ready");
      return result.rows[0]?.ready === true;
    },
    async createWebviewFlow(input) {
      // Anonymous, unapproved flows have no account FK to cascade on deletion.
      // Reap a bounded batch without interfering with the two-minute lifetime.
      await pool.query(`DELETE FROM miniprogram_webview_flows WHERE flow_hash IN (
        SELECT flow_hash FROM miniprogram_webview_flows WHERE expires_at < clock_timestamp() - interval '1 day'
        ORDER BY expires_at LIMIT 100)`);
      await pool.query(`INSERT INTO miniprogram_webview_flows (flow_hash, approval_hash, app_id, expires_at)
        VALUES ($1, $2, $3, $4)`, [input.flowHash, input.approvalHash, input.appId, input.expiresAt]);
    },
    async beginWebviewFlow(input) {
      return transaction(pool, async client => {
        const found = await client.query("SELECT * FROM miniprogram_webview_flows WHERE flow_hash = $1 AND app_id = $2 FOR UPDATE", [input.flowHash, input.appId]);
        const row = activeFlow(found.rows[0]);
        fail(Boolean(row.consumed_at), "BRIDGE_CONSUMED");
        if (row.browser_hash) {
          browserFlow(row, input);
          fail(row.challenge_hash !== input.challengeHash, "BRIDGE_CONFLICT");
        }
        if (row.approved_at) {
          const user = await client.query("SELECT username, display_name FROM app_users WHERE id = $1 AND status = 'active'", [row.user_id]);
          fail(user.rowCount !== 1, "BRIDGE_AUTHENTICATION_REQUIRED");
          return view({ ...row, ...user.rows[0] });
        }
        // Repeated begins keep the exact initial browser/session/challenge.
        // The native shell pins the first challenge for its in-memory flow.
        if (row.browser_hash) return { state: "pending_native", expiresAt: iso(row.expires_at) };
        // A second browser never takes over the binding.
        await client.query(`UPDATE miniprogram_webview_flows
          SET browser_hash = $2, challenge_hash = $3, initial_browser_session_hash = $4,
              browser_bound_at = COALESCE(browser_bound_at, clock_timestamp()) WHERE flow_hash = $1`,
        [input.flowHash, input.browserHash, input.challengeHash, input.browserSessionHash]);
        return { state: "pending_native", expiresAt: iso(row.expires_at) };
      });
    },
    async getWebviewFlowStatus(input) {
      const found = await pool.query(`SELECT flows.*, users.username, users.display_name
        FROM miniprogram_webview_flows AS flows LEFT JOIN app_users AS users ON users.id = flows.user_id
        WHERE flows.flow_hash = $1 AND flows.app_id = $2`, [input.flowHash, input.appId]);
      const row = found.rows[0];
      browserFlow(row, input);
      return view(row);
    },
    async approveWebviewFlow(input) {
      return transaction(pool, async client => {
        const native = await exactNative(client, input);
        const found = await client.query("SELECT * FROM miniprogram_webview_flows WHERE flow_hash = $1 AND app_id = $2 FOR UPDATE", [input.flowHash, input.appId]);
        const row = activeFlow(found.rows[0]);
        fail(Boolean(row.consumed_at), "BRIDGE_CONSUMED");
        fail(Boolean(row.approved_at), "BRIDGE_CONFLICT");
        fail(row.approval_hash !== input.approvalHash || !row.browser_hash || row.challenge_hash !== input.challengeHash, "BRIDGE_CONFLICT");
        await client.query(`UPDATE miniprogram_webview_flows SET user_id = $2, native_session_id = $3,
          native_session_hash = $4, approved_at = clock_timestamp() WHERE flow_hash = $1`,
        [input.flowHash, input.userId, input.sessionId, input.sessionTokenHash]);
        return { approved: true, user: userView(native.user), expiresAt: iso(row.expires_at) };
      });
    },
    async consumeWebviewFlow(input) {
      // This initial read determines the lock owner only. Everything, including
      // browser binding and exact session, is rechecked under transaction locks.
      const found = await pool.query("SELECT * FROM miniprogram_webview_flows WHERE flow_hash = $1 AND app_id = $2", [input.flowHash, input.appId]);
      const initial = activeFlow(found.rows[0]);
      browserFlow(initial, input);
      fail(Boolean(initial.consumed_at), "BRIDGE_CONSUMED");
      fail(!initial.approved_at, "BRIDGE_CONFLICT");
      fail(String(initial.user_id) !== input.expectedOwner, "BRIDGE_ACCOUNT_CHANGED");
      return transaction(pool, async client => {
        const native = await exactNative(client, { userId: initial.user_id, sessionId: initial.native_session_id, sessionTokenHash: initial.native_session_hash });
        const locked = await client.query("SELECT * FROM miniprogram_webview_flows WHERE flow_hash = $1 AND app_id = $2 FOR UPDATE", [input.flowHash, input.appId]);
        const row = locked.rows[0];
        browserFlow(row, input);
        fail(Boolean(row.consumed_at), "BRIDGE_CONSUMED");
        fail(!row.approved_at || String(row.user_id) !== input.expectedOwner || row.native_session_id !== initial.native_session_id || row.native_session_hash !== initial.native_session_hash, "BRIDGE_ACCOUNT_CHANGED");
        if (input.browserSessionHash) {
          // Do not lock a different account's session. A different UUID must
          // explicitly sign out and start a fresh flow.
          const browser = await client.query(`SELECT id FROM user_sessions WHERE token_hash = $1 AND user_id = $2
            AND revoked_at IS NULL AND expires_at > clock_timestamp() FOR UPDATE`, [input.browserSessionHash, row.user_id]);
          fail(browser.rowCount !== 1, "BRIDGE_ACCOUNT_CHANGED");
        }
        const deviceId = await claimAnonymousDevice(client, input.anonymousDeviceId, row.user_id);
        const expiresAt = new Date(Math.min(new Date(input.sessionExpiresAt).getTime(), new Date(native.session.expires_at).getTime()));
        fail(expiresAt.getTime() <= Date.now(), "BRIDGE_AUTHENTICATION_REQUIRED");
        await client.query(`INSERT INTO user_sessions (user_id, device_id, token_hash, expires_at)
          VALUES ($1, $2, $3, $4)`, [row.user_id, deviceId, input.sessionTokenHash, expiresAt]);
        await client.query("UPDATE miniprogram_webview_flows SET consumed_at = clock_timestamp() WHERE flow_hash = $1", [input.flowHash]);
        await client.query("UPDATE app_users SET last_login_at = now(), updated_at = now() WHERE id = $1", [row.user_id]);
        return { user: userView(native.user), expiresAt: iso(expiresAt) };
      });
    },
  };
}

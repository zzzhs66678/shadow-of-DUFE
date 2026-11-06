CREATE TABLE miniprogram_webview_flows (
    flow_hash text PRIMARY KEY CHECK (flow_hash ~ '^[0-9a-f]{64}$'),
    approval_hash text NOT NULL CHECK (approval_hash ~ '^[0-9a-f]{64}$'),
    app_id text NOT NULL CHECK (app_id ~ '^wx[0-9a-f]{16}$'),
    browser_hash text CHECK (browser_hash ~ '^[0-9a-f]{64}$'),
    challenge_hash text CHECK (challenge_hash ~ '^[0-9a-f]{64}$'),
    initial_browser_session_hash text CHECK (initial_browser_session_hash ~ '^[0-9a-f]{64}$'),
    user_id uuid REFERENCES app_users(id) ON DELETE CASCADE,
    native_session_id uuid,
    native_session_hash text CHECK (native_session_hash ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    browser_bound_at timestamptz,
    approved_at timestamptz,
    consumed_at timestamptz,
    FOREIGN KEY (native_session_id, user_id) REFERENCES user_sessions(id, user_id) ON DELETE CASCADE,
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '2 minutes'),
    CHECK ((browser_hash IS NULL) = (challenge_hash IS NULL)
       AND (browser_hash IS NULL) = (browser_bound_at IS NULL)),
    CHECK (initial_browser_session_hash IS NULL OR browser_hash IS NOT NULL),
    CHECK ((user_id IS NULL) = (native_session_id IS NULL)
       AND (user_id IS NULL) = (native_session_hash IS NULL)
       AND (user_id IS NULL) = (approved_at IS NULL)),
    CHECK (browser_bound_at IS NULL OR (browser_bound_at >= created_at AND browser_bound_at <= expires_at)),
    CHECK (approved_at IS NULL OR (browser_bound_at IS NOT NULL AND approved_at >= browser_bound_at AND approved_at <= expires_at)),
    CHECK (consumed_at IS NULL OR (approved_at IS NOT NULL AND consumed_at >= approved_at AND consumed_at <= expires_at))
);

CREATE INDEX miniprogram_webview_flows_expiry_idx ON miniprogram_webview_flows (expires_at);
CREATE INDEX miniprogram_webview_flows_native_session_idx ON miniprogram_webview_flows (native_session_id)
    WHERE native_session_id IS NOT NULL;

COMMENT ON TABLE miniprogram_webview_flows IS
    'Two-minute one-use browser-bound handoffs from an exact native session to a separate website session. All bearer-like values are purpose-separated HMACs; no Cookie, AppSecret, OpenID or plaintext token.';

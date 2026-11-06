import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import test from "node:test";

import pg from "pg";

import {
  __test as adminSecurityTest,
  createAdminSecurity,
} from "../services/auth-api/src/admin-security.mjs";
import { createAvatarProcessor } from "../services/auth-api/src/avatars.mjs";
import { loadConfig } from "../services/auth-api/src/config.mjs";
import {
  createAuthStore,
  createDatabasePool,
} from "../services/auth-api/src/db.mjs";
import { createPasswordService } from "../services/auth-api/src/passwords.mjs";
import { createWechatProvider } from "../services/auth-api/src/providers/mock-wechat.mjs";
import { createApiRateLimiters } from "../services/auth-api/src/rate-limit.mjs";
import { createAuthServer } from "../services/auth-api/src/server.mjs";
import { createOpaqueToken, tokenDigest } from "../services/auth-api/src/tokens.mjs";
import {
  applyPrivateBundle,
  rollbackImportBatch,
} from "../scripts/academic-import-apply.mjs";
import { createTeacherReviewStore } from "../services/auth-api/src/teacher-review-store.mjs";
import { createTeacherStore } from "../services/auth-api/src/teacher-store.mjs";

const enabled = process.env.POSTGRES_INTEGRATION === "true";
const { Pool } = pg;

test("webview bridge has one winner across real runtime PostgreSQL connections", {
  skip: !enabled,
  timeout: 30_000,
}, async () => {
  const owner = poolFor(process.env.POSTGRES_USER, process.env.POSTGRES_PASSWORD);
  const runtime = poolFor(process.env.AUTH_DB_USER, process.env.AUTH_DB_PASSWORD);
  const store = createAuthStore(runtime);
  const userId = randomUUID(), sessionId = randomUUID(), suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  let anonymousId = null;
  try {
    await owner.query(`INSERT INTO app_users(id, username, normalized_username, display_name, status, registered_via)
      VALUES ($1, $2, $2, '桥接并发合成账号', 'active', 'credential')`, [userId, `bridge-${suffix}`]);
    const nativeHash = sha256(`ci-native-bridge:${suffix}`);
    await owner.query(`INSERT INTO user_sessions(id,user_id,token_hash,expires_at)
      VALUES ($1,$2,$3,clock_timestamp()+interval '1 hour')`, [sessionId, userId, nativeHash]);
    const flow = { appId: "wx1cb3e08b6adc0fcd", flowHash: sha256(`ci-flow:${suffix}`),
      approvalHash: sha256(`ci-approval:${suffix}`), browserHash: sha256(`ci-browser:${suffix}`),
      challengeHash: sha256(`ci-challenge:${suffix}`), browserSessionHash: null,
      expiresAt: new Date(Date.now() + 90_000) };
    await store.createWebviewFlow(flow);
    await store.beginWebviewFlow(flow);
    await store.approveWebviewFlow({ ...flow, userId, sessionId, sessionTokenHash: nativeHash });
    const device = await store.getOrCreateAnonymousDevice(sha256(`ci-device:${suffix}`));
    anonymousId = device.id;
    // Pool max 20 allows these transactions to overlap on real PG connections.
    // This test is intentionally separate from PGlite's serialized connection shim.
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, index) => store.consumeWebviewFlow({
      ...flow, expectedOwner: userId, anonymousDeviceId: anonymousId,
      sessionTokenHash: sha256(`ci-web:${suffix}:${index}`), sessionExpiresAt: new Date(Date.now() + 86_400_000),
    })));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    for (const result of results.filter(result => result.status === "rejected")) assert.equal(result.reason.code, "BRIDGE_CONSUMED");
    const sessions = await owner.query("SELECT token_hash FROM user_sessions WHERE user_id=$1", [userId]);
    assert.equal(sessions.rowCount, 2);
    assert.ok(sessions.rows.some(row => row.token_hash === nativeHash));
    const consumed = await owner.query("SELECT consumed_at FROM miniprogram_webview_flows WHERE flow_hash=$1", [flow.flowHash]);
    assert.ok(consumed.rows[0].consumed_at);
  } finally {
    await owner.query("DELETE FROM app_users WHERE id=$1", [userId]);
    if (anonymousId) await owner.query("DELETE FROM anonymous_devices WHERE id=$1", [anonymousId]);
    await Promise.allSettled([runtime.end(), owner.end()]);
  }
});

function poolFor(user, password) {
  return new Pool({
    host: process.env.PGHOST ?? "127.0.0.1",
    port: Number(process.env.PGPORT ?? 5432),
    database: process.env.POSTGRES_DB,
    user,
    password,
    max: 20,
    connectionTimeoutMillis: 3_000,
    query_timeout: 10_000,
  });
}

async function denied(pool, statement) {
  await assert.rejects(
    pool.query(statement),
    (error) => error?.code === "42501",
  );
}

async function assertTablePrivilege(pool, table, privilege, expected) {
  const result = await pool.query(
    `SELECT has_table_privilege(current_user, $1, $2) AS allowed`,
    [table, privilege],
  );
  assert.equal(result.rows[0].allowed, expected, `${table} ${privilege}`);
}

async function assertFunctionPrivilege(pool, functionName, expected) {
  const result = await pool.query(
    `SELECT has_function_privilege(current_user, $1, 'EXECUTE') AS allowed`,
    [functionName],
  );
  assert.equal(result.rows[0].allowed, expected, functionName);
}

function integrationConfig() {
  const mfaKey = Buffer.alloc(32, 0x44).toString("base64");
  return loadConfig({
    NODE_ENV: "test",
    AUTH_API_PORT: "3100",
    AUTH_TOKEN_PEPPER: "ci-token-pepper-that-is-longer-than-thirty-two-characters",
    AUTH_ALLOWED_ORIGINS: "https://dufesh.cn",
    AUTH_PUBLIC_ORIGIN: "https://dufesh.cn",
    AUTH_DB_USER: process.env.AUTH_DB_USER,
    AUTH_DB_PASSWORD: process.env.AUTH_DB_PASSWORD,
    POSTGRES_DB: process.env.POSTGRES_DB,
    PGHOST: process.env.PGHOST ?? "127.0.0.1",
    PGPORT: process.env.PGPORT ?? "5432",
    AUTH_WECHAT_MODE: "disabled",
    AUTH_PASSWORD_RESET_MODE: "response",
    AUTH_EMAIL_VERIFICATION_MODE: "response",
    AUTH_ADMIN_ENABLED: "true",
    AUTH_ADMIN_MFA_ACTIVE_KEY_ID: "ci-key",
    AUTH_ADMIN_MFA_KEYS: JSON.stringify({ "ci-key": mfaKey }),
    AUTH_ADMIN_RECOVERY_PEPPER:
      "ci-recovery-pepper-that-is-longer-than-thirty-two-characters",
  });
}

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function integrationAcademicBundle(label) {
  const teacherKey = `ci-teacher-${label}`;
  return {
    schemaVersion: 1,
    mappingVersion: `ci-${label}`,
    private: true,
    sources: {
      teacher: {
        filename: `ci-teachers-${label}.xlsx`,
        sha256: sha256(`teacher-source:${label}`),
      },
      textbook: {
        filename: `ci-textbooks-${label}.xlsx`,
        sha256: sha256(`textbook-source:${label}`),
      },
    },
    teachers: [{
      sourceLocator: "教师评价!C2",
      externalTeacherKey: teacherKey,
      displayName: `并发导入教师-${label}`,
      collegeName: `并发测试学院-${label}`,
      sourceDigest: sha256(`teacher-row:${label}`),
    }],
    reviewCandidates: [{
      sourceLocator: "教师评价!D2",
      sourceRow: 2,
      sourceColumn: 4,
      externalTeacherKey: teacherKey,
      sanitizedBody: `这是一条用于真实 PostgreSQL 并发审核的脱敏历史评价-${label}`,
      originalBodySha256: sha256(`review-original:${label}`),
      normalizedBodySha256: sha256(`review-normalized:${label}`),
      riskFlags: [],
    }],
    textbooks: [],
  };
}

function integrationTextbookBundle(label, sourceRevision, materialRevision = sourceRevision) {
  const bundle = integrationAcademicBundle(label);
  bundle.reviewCandidates = [];
  bundle.sources.textbook = {
    filename: `ci-textbooks-${label}-${sourceRevision}.xlsx`,
    sha256: sha256(`textbook-source:${label}:${sourceRevision}`),
  };
  bundle.textbooks = [{
    sourceLocator: "教材!A2:Y2",
    sourceRow: 2,
    termKey: "2026-2027-fall",
    courseId: `CI-COURSE-${label}`,
    courseTitle: `并发教材课程-${label}`,
    courseCollege: `并发课程学院-${label}`,
    sectionNo: "01",
    teacherName: `并发导入教师-${label}`,
    teacherCollege: `并发测试学院-${label}`,
    externalTeacherKey: `ci-teacher-${label}`,
    materialKind: "book",
    selectionStatus: "specified",
    position: 1,
    recordStatus: "current",
    materialSha256: sha256(`material:${materialRevision}`),
    title: `教材-${sourceRevision}`,
    author: "测试作者",
    publisher: "测试出版社",
    publicationDate: null,
    publicationDateRaw: null,
    edition: null,
    printing: null,
    isbn: null,
    isbnStatus: "missing",
  }];
  return bundle;
}

function integrationCourseScheduleBundle(label, revision, mode = "multi") {
  const bundle = integrationAcademicBundle(label);
  const secondTeacherKey = `ci-teacher-${label}-second`;
  bundle.reviewCandidates = [];
  bundle.teachers.push({
    sourceLocator: "教师评价!C3",
    externalTeacherKey: secondTeacherKey,
    displayName: `第二位并发导入教师-${label}`,
    collegeName: `并发测试学院-${label}`,
    sourceDigest: sha256(`teacher-row:${label}:second`),
  });
  bundle.sources.courseSections = {
    filename: `ci-course-sections-${label}-${revision}.json`,
    sha256: sha256(`course-sections:${label}:${revision}`),
  };
  const externalTeacherKeys = mode === "zero"
    ? []
    : mode === "one"
      ? [secondTeacherKey]
      : [bundle.teachers[0].externalTeacherKey, secondTeacherKey];
  bundle.courseSections = [{
    sourceLocator: "courseSections!A2",
    catalogId: `CI-SCHEDULE-${label}`,
    scheduleId: `fall-CI-${label}-01-1`,
    externalTeacherKeys,
  }];
  return bundle;
}

function integrationCourseCatalog(bundle) {
  return {
    catalogId: bundle.courseSections[0].catalogId,
    schedules: [{ id: bundle.courseSections[0].scheduleId }],
  };
}

function cookieHeader(response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";", 1)[0])
    .join("; ");
}

async function closeServer(server) {
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

test("PostgreSQL 17 migrations and role boundaries hold under runtime traffic", {
  skip: !enabled,
  timeout: 30_000,
}, async () => {
  const owner = poolFor(process.env.POSTGRES_USER, process.env.POSTGRES_PASSWORD);
  const runtime = poolFor(process.env.AUTH_DB_USER, process.env.AUTH_DB_PASSWORD);
  const aclRuntime = poolFor(
    process.env.AUTH_DB_USER,
    process.env.AUTH_DB_PASSWORD,
  );
  const importer = poolFor(process.env.IMPORT_DB_USER, process.env.IMPORT_DB_PASSWORD);
  const backup = poolFor(process.env.BACKUP_DB_USER, process.env.BACKUP_DB_PASSWORD);
  const migrator = poolFor(
    process.env.MIGRATION_DB_USER,
    process.env.MIGRATION_DB_PASSWORD,
  );
  // Each run gets fresh synthetic limiter identities; persistence is asserted
  // within this run without depending on a previously empty shared fixture DB.
  const digestA = createHash("sha256").update(randomUUID()).digest();
  const digestB = createHash("sha256").update(randomUUID()).digest();

  try {
    const version = await owner.query("SHOW server_version_num");
    assert.equal(Number(version.rows[0].server_version_num) >= 170000, true);

    const expectedMigrations = (
      await readdir(new URL("../ops/postgres/migrations/", import.meta.url))
    )
      .filter((name) => /^\d{4}_.+\.sql$/.test(name))
      .sort();
    const migrations = await owner.query(
      "SELECT version FROM schema_migrations ORDER BY version",
    );
    assert.deepEqual(
      migrations.rows.map(({ version: migrationVersion }) => migrationVersion),
      expectedMigrations,
    );

    await denied(migrator, "SELECT * FROM app_users LIMIT 1");
    await denied(migrator, "SELECT * FROM miniprogram_webview_flows LIMIT 1");
    const migrationRole = await migrator.query(
      `SELECT roles.rolinherit, roles.rolsuper, roles.rolcreaterole,
              roles.rolcreatedb, roles.rolreplication, roles.rolbypassrls,
              ARRAY(
                SELECT granted.rolname::text
                FROM pg_auth_members AS membership
                INNER JOIN pg_roles AS granted ON granted.oid = membership.roleid
                WHERE membership.member = roles.oid
                ORDER BY granted.rolname
              ) AS memberships
       FROM pg_roles AS roles
       WHERE roles.rolname = current_user`,
    );
    assert.deepEqual(migrationRole.rows[0], {
      rolinherit: false,
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      rolbypassrls: false,
      memberships: [process.env.MIGRATION_DB_ROLE],
    });
    const schemaOwnerRole = await owner.query(
      `SELECT roles.rolcanlogin, roles.rolinherit, roles.rolsuper,
              roles.rolcreaterole, roles.rolcreatedb, roles.rolreplication,
              roles.rolbypassrls,
              (SELECT namespace.nspowner = roles.oid
               FROM pg_namespace AS namespace
               WHERE namespace.nspname = 'public') AS owns_public_schema,
              (SELECT count(*)::integer
               FROM pg_auth_members
               WHERE member = roles.oid) AS membership_count,
              (SELECT count(*)::integer
               FROM pg_class AS relation
               INNER JOIN pg_namespace AS namespace
                 ON namespace.oid = relation.relnamespace
               WHERE namespace.nspname = 'public'
                 AND relation.relkind IN ('r', 'p', 'S')
                 AND relation.relowner <> roles.oid) AS foreign_relation_count,
              (SELECT count(*)::integer
               FROM pg_proc AS procedure
               INNER JOIN pg_namespace AS namespace
                 ON namespace.oid = procedure.pronamespace
               WHERE namespace.nspname = 'public'
                 AND procedure.prokind = 'f'
                 AND procedure.proowner <> roles.oid) AS foreign_function_count
       FROM pg_roles AS roles
       WHERE roles.rolname = $1`,
      [process.env.MIGRATION_DB_ROLE],
    );
    assert.deepEqual(schemaOwnerRole.rows[0], {
      rolcanlogin: false,
      rolinherit: false,
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      rolbypassrls: false,
      owns_public_schema: true,
      membership_count: 0,
      foreign_relation_count: 0,
      foreign_function_count: 0,
    });
    assert.match(process.env.MIGRATION_DB_ROLE, /^[a-z][a-z0-9_]{2,62}$/u);
    const migrationClient = await migrator.connect();
    try {
      await migrationClient.query("BEGIN");
      await migrationClient.query(`SET ROLE "${process.env.MIGRATION_DB_ROLE}"`);
      const effectiveRole = await migrationClient.query(
        `SELECT session_user, current_user,
                has_schema_privilege(current_user, 'public', 'CREATE') AS can_create`,
      );
      assert.deepEqual(effectiveRole.rows[0], {
        session_user: process.env.MIGRATION_DB_USER,
        current_user: process.env.MIGRATION_DB_ROLE,
        can_create: true,
      });
      await migrationClient.query(
        "CREATE TABLE ci_migrator_transaction_probe (id integer PRIMARY KEY)",
      );
      await migrationClient.query("ROLLBACK");
    } finally {
      migrationClient.release();
    }
    const rolledBackProbe = await owner.query(
      "SELECT to_regclass('public.ci_migrator_transaction_probe') AS relation",
    );
    assert.equal(rolledBackProbe.rows[0].relation, null);

    const attempts = await Promise.all(
      Array.from({ length: 20 }, () =>
        runtime.query(
          `SELECT consume_api_rate_limit($1, $2, $3, $4) AS allowed`,
          ["ci-credential", digestA, 5, 1e-9],
        ),
      ),
    );
    assert.equal(
      attempts.filter((result) => result.rows[0].allowed).length,
      5,
    );

    await runtime.end();
    const restartedRuntime = poolFor(
      process.env.AUTH_DB_USER,
      process.env.AUTH_DB_PASSWORD,
    );
    try {
      const persisted = await restartedRuntime.query(
        `SELECT consume_api_rate_limit($1, $2, $3, $4) AS allowed`,
        ["ci-credential", digestA, 5, 1e-9],
      );
      assert.equal(persisted.rows[0].allowed, false);
      const separateKey = await restartedRuntime.query(
        `SELECT consume_api_rate_limit($1, $2, $3, $4) AS allowed`,
        ["ci-credential", digestB, 5, 1e-9],
      );
      const separateScope = await restartedRuntime.query(
        `SELECT consume_api_rate_limit($1, $2, $3, $4) AS allowed`,
        ["ci-password-reset", digestA, 5, 1e-9],
      );
      assert.equal(separateKey.rows[0].allowed, true);
      assert.equal(separateScope.rows[0].allowed, true);
      await denied(
        restartedRuntime,
        "SELECT * FROM api_rate_limit_buckets LIMIT 1",
      );
      await denied(
        restartedRuntime,
        "UPDATE admin_audit_events SET action = action",
      );
    } finally {
      await restartedRuntime.end();
    }

    await denied(importer, "SELECT * FROM app_users LIMIT 1");
    await denied(importer, "SELECT * FROM user_sessions LIMIT 1");
    await denied(importer, "SELECT * FROM teacher_review_candidate_decisions LIMIT 1");
    await denied(
      importer,
      `SELECT consume_api_rate_limit(
         'ci-importer-denied',
         decode(repeat('43', 32), 'hex'),
         1,
         1
       )`,
    );

    for (const [table, privilege, expected] of [
      ["teachers", "SELECT", true],
      ["registration_challenges", "SELECT", true],
      ["registration_challenges", "UPDATE", true],
      ["security_mail_sends", "INSERT", true],
      ["teachers", "INSERT", false],
      ["teacher_source_identities", "UPDATE", false],
      ["course_schedule_teachers", "SELECT", true],
      ["course_schedule_teachers", "INSERT", false],
      ["teacher_reviews", "SELECT", true],
      ["teacher_reviews", "INSERT", true],
      ["teacher_reviews", "UPDATE", true],
      ["teacher_reviews", "DELETE", false],
      ["teacher_review_comments", "INSERT", true],
      ["teacher_review_comments", "UPDATE", true],
      ["teacher_review_comments", "DELETE", false],
      ["teacher_review_comments", "TRUNCATE", false],
      ["teacher_review_comment_edits", "INSERT", true],
      ["teacher_review_comment_edits", "UPDATE", false],
      ["teacher_review_comment_edits", "DELETE", false],
      ["teacher_review_comment_edits", "TRUNCATE", false],
      ["teacher_review_candidates", "SELECT", false],
      ["teacher_review_candidate_decisions", "SELECT", false],
      ["data_import_batches", "SELECT", false],
      ["data_import_rows", "SELECT", false],
      ["data_import_mutations", "SELECT", false],
      ["admin_audit_events", "INSERT", true],
      ["admin_audit_events", "UPDATE", false],
      ["admin_audit_events", "DELETE", false],
      ["admin_audit_events", "TRUNCATE", false],
      ["community_content_edits", "INSERT", true],
      ["community_content_edits", "UPDATE", false],
      ["community_content_edits", "DELETE", false],
      ["community_content_edits", "TRUNCATE", false],
      ["community_moderation_actions", "INSERT", true],
      ["community_moderation_actions", "DELETE", false],
      ["community_moderation_actions", "TRUNCATE", false],
      ["community_topics", "UPDATE", true],
      ["community_topics", "DELETE", false],
      ["community_topics", "TRUNCATE", false],
      ["community_comments", "DELETE", false],
      ["community_comments", "TRUNCATE", false],
      ["community_announcements", "SELECT", true],
      ["community_announcements", "INSERT", true],
      ["community_announcements", "UPDATE", false],
      ["community_announcements", "DELETE", false],
      ["community_announcements", "TRUNCATE", false],
      ["miniprogram_webview_flows", "SELECT", true],
      ["miniprogram_webview_flows", "INSERT", true],
      ["miniprogram_webview_flows", "UPDATE", true],
      ["miniprogram_webview_flows", "DELETE", true],
      ["miniprogram_webview_flows", "TRUNCATE", false],
    ]) {
      await assertTablePrivilege(aclRuntime, table, privilege, expected);
    }
    for (const [functionName, expected] of [
      [
        "list_teacher_review_candidates_for_admin(uuid,uuid,text,text,timestamptz,uuid,integer)",
        true,
      ],
      [
        "moderate_teacher_review_candidate(uuid,uuid,text,uuid,text,text,uuid,text,text)",
        true,
      ],
      ["require_elevated_teacher_review_admin(uuid,uuid,text)", false],
      ["rollback_teacher_review_candidate_for_import(uuid,uuid)", false],
    ]) {
      await assertFunctionPrivilege(aclRuntime, functionName, expected);
    }

    for (const [table, privilege, expected] of [
      ["data_import_batches", "SELECT", true],
      ["data_import_batches", "INSERT", true],
      ["data_import_batches", "UPDATE", true],
      ["data_import_batches", "DELETE", false],
      ["data_import_rows", "SELECT", true],
      ["data_import_rows", "INSERT", true],
      ["data_import_rows", "UPDATE", false],
      ["data_import_mutations", "INSERT", true],
      ["teacher_review_candidates", "SELECT", true],
      ["teacher_review_candidates", "INSERT", true],
      ["teacher_review_candidates", "UPDATE", false],
      ["course_schedule_teachers", "SELECT", true],
      ["course_schedule_teachers", "INSERT", true],
      ["course_schedule_teachers", "UPDATE", true],
      ["course_schedule_teachers", "DELETE", false],
      ["teacher_review_candidate_decisions", "SELECT", false],
      ["teacher_reviews", "SELECT", true],
      ["teacher_reviews", "INSERT", false],
      ["app_users", "SELECT", false],
      ["user_sessions", "SELECT", false],
      ["miniprogram_webview_flows", "SELECT", false],
      ["miniprogram_webview_flows", "INSERT", false],
      ["admin_audit_events", "INSERT", false],
    ]) {
      await assertTablePrivilege(importer, table, privilege, expected);
    }
    for (const [functionName, expected] of [
      ["rollback_teacher_review_candidate_for_import(uuid,uuid)", true],
      [
        "list_teacher_review_candidates_for_admin(uuid,uuid,text,text,timestamptz,uuid,integer)",
        false,
      ],
      [
        "moderate_teacher_review_candidate(uuid,uuid,text,uuid,text,text,uuid,text,text)",
        false,
      ],
      [
        "consume_api_rate_limit(text,bytea,double precision,double precision)",
        false,
      ],
    ]) {
      await assertFunctionPrivilege(importer, functionName, expected);
    }
    const importerRole = await importer.query(
      `SELECT rolinherit, rolsuper, rolcreaterole, rolcreatedb, rolreplication,
              rolbypassrls,
              (SELECT count(*)::integer
               FROM pg_auth_members
               WHERE member = current_user::regrole) AS membership_count
       FROM pg_roles
       WHERE rolname = current_user`,
    );
    assert.deepEqual(importerRole.rows[0], {
      rolinherit: false,
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      rolbypassrls: false,
      membership_count: 0,
    });

    for (const [table, privilege, expected] of [
      ["schema_migrations", "SELECT", true],
      ["app_users", "SELECT", true],
      ["password_credentials", "SELECT", true],
      ["admin_audit_events", "SELECT", true],
      ["community_topics", "SELECT", true],
      ["teachers", "SELECT", true],
      ["course_schedule_teachers", "SELECT", true],
      ["app_users", "INSERT", false],
      // The existing read-only backup role must include all added tables so a
      // restore is complete. These hold HMAC proofs, never plaintext codes.
      ["registration_challenges", "SELECT", true],
      ["security_mail_sends", "SELECT", true],
      ["registration_email_attempts", "SELECT", true],
      ["registration_challenges", "INSERT", false],
      ["registration_challenges", "UPDATE", false],
      ["security_mail_sends", "DELETE", false],
      ["registration_email_attempts", "TRUNCATE", false],
      ["miniprogram_webview_flows", "SELECT", true],
      ["miniprogram_webview_flows", "INSERT", false],
      ["miniprogram_webview_flows", "UPDATE", false],
      ["miniprogram_webview_flows", "DELETE", false],
      ["miniprogram_webview_flows", "TRUNCATE", false],
      ["app_users", "UPDATE", false],
      ["app_users", "DELETE", false],
      ["app_users", "TRUNCATE", false],
      ["admin_audit_events", "INSERT", false],
    ]) {
      await assertTablePrivilege(backup, table, privilege, expected);
    }
    for (const functionName of [
      "consume_api_rate_limit(text,bytea,double precision,double precision)",
      "rollback_teacher_review_candidate_for_import(uuid,uuid)",
      "moderate_teacher_review_candidate(uuid,uuid,text,uuid,text,text,uuid,text,text)",
    ]) {
      await assertFunctionPrivilege(backup, functionName, false);
    }
    const backupRole = await backup.query(
      `SELECT rolinherit, rolsuper, rolcreaterole, rolcreatedb, rolreplication,
              rolbypassrls,
              (SELECT count(*)::integer
               FROM pg_auth_members
               WHERE member = current_user::regrole) AS membership_count
       FROM pg_roles
       WHERE rolname = current_user`,
    );
    assert.deepEqual(backupRole.rows[0], {
      rolinherit: false,
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      rolbypassrls: false,
      membership_count: 0,
    });
  } finally {
    await Promise.allSettled([
      owner.end(),
      runtime.end(),
      aclRuntime.end(),
      importer.end(),
      backup.end(),
      migrator.end(),
    ]);
  }
});

test("academic import and review moderation serialize on PostgreSQL", {
  skip: !enabled,
  timeout: 45_000,
}, async () => {
  const owner = poolFor(process.env.POSTGRES_USER, process.env.POSTGRES_PASSWORD);
  const runtime = poolFor(process.env.AUTH_DB_USER, process.env.AUTH_DB_PASSWORD);
  const importer = poolFor(process.env.IMPORT_DB_USER, process.env.IMPORT_DB_PASSWORD);
  const adminId = randomUUID();
  const sessionId = randomUUID();
  const elevationHash = `ci-elevation-${randomUUID()}`;
  const label = randomUUID().slice(0, 8);
  const reviewStore = createTeacherReviewStore(runtime);
  const teacherStore = createTeacherStore(runtime);
  const adminInput = (extra) => ({
    actorUserId: adminId,
    actorSessionId: sessionId,
    actorElevationTokenHash: elevationHash,
    ipHash: sha256(`ip:${label}`),
    userAgentHash: sha256(`user-agent:${label}`),
    ...extra,
  });

  try {
    await owner.query(
      `INSERT INTO app_users (
         id, status, display_name, role, username, normalized_username,
         registered_via
       ) VALUES ($1::uuid, 'active', $2, 'admin', $3, $3, 'credential')`,
      [adminId, `并发审核管理员-${label}`, `ci-review-admin-${label}`],
    );
    await owner.query(
      `INSERT INTO user_sessions (id, user_id, token_hash, expires_at)
       VALUES ($1::uuid, $2::uuid, $3, now() + interval '1 hour')`,
      [sessionId, adminId, `ci-review-session-${label}`],
    );
    await owner.query(
      `INSERT INTO admin_elevated_sessions (
         user_id, base_session_id, token_hash, method, expires_at
       ) VALUES ($1::uuid, $2::uuid, $3, 'totp', now() + interval '10 minutes')`,
      [adminId, sessionId, elevationHash],
    );

    const idempotentBundle = integrationAcademicBundle(`idempotent-${label}`);
    const concurrentImports = await Promise.all([
      applyPrivateBundle(importer, idempotentBundle),
      applyPrivateBundle(importer, idempotentBundle),
    ]);
    assert.deepEqual(
      concurrentImports
        .map((result) => result.teacherBatch.idempotent)
        .sort(),
      [false, true],
    );
    assert.deepEqual(
      concurrentImports
        .map((result) => result.textbookBatch.idempotent)
        .sort(),
      [false, true],
    );
    assert.equal(
      new Set(concurrentImports.map((result) => result.teacherBatch.batchId)).size,
      1,
    );

    const idempotentCandidate = await owner.query(
      `SELECT candidate.id
       FROM teacher_review_candidates AS candidate
       INNER JOIN data_import_rows AS import_row
         ON import_row.id = candidate.import_row_id
       WHERE import_row.batch_id = $1::uuid`,
      [concurrentImports[0].teacherBatch.batchId],
    );
    assert.equal(idempotentCandidate.rowCount, 1);
    const decisionAttempts = await Promise.allSettled([
      reviewStore.moderateAdminTeacherReviewCandidate(adminInput({
        candidateId: idempotentCandidate.rows[0].id,
        decision: "approve",
        reason: "第一条并发审核请求尝试批准同一历史评价候选",
        requestId: randomUUID(),
      })),
      reviewStore.moderateAdminTeacherReviewCandidate(adminInput({
        candidateId: idempotentCandidate.rows[0].id,
        decision: "approve",
        reason: "第二条并发审核请求尝试批准同一历史评价候选",
        requestId: randomUUID(),
      })),
    ]);
    assert.equal(
      decisionAttempts.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(
      decisionAttempts.filter(
        (result) => result.status === "rejected" &&
          result.reason?.code === "TEACHER_REVIEW_CANDIDATE_CONFLICT",
      ).length,
      1,
    );
    const singleDecision = await owner.query(
      `SELECT
         candidate.moderation_status,
         (SELECT count(*)::integer
          FROM teacher_review_candidate_decisions
          WHERE candidate_id = candidate.id) AS decision_count,
         (SELECT count(*)::integer
          FROM teacher_reviews
          WHERE import_candidate_id = candidate.id) AS review_count
       FROM teacher_review_candidates AS candidate
       WHERE candidate.id = $1::uuid`,
      [idempotentCandidate.rows[0].id],
    );
    assert.deepEqual(singleDecision.rows[0], {
      moderation_status: "approved",
      decision_count: 1,
      review_count: 1,
    });

    const raceBundle = integrationAcademicBundle(`rollback-${label}`);
    const raceImport = await applyPrivateBundle(importer, raceBundle);
    const raceCandidate = await owner.query(
      `SELECT candidate.id
       FROM teacher_review_candidates AS candidate
       INNER JOIN data_import_rows AS import_row
         ON import_row.id = candidate.import_row_id
       WHERE import_row.batch_id = $1::uuid`,
      [raceImport.teacherBatch.batchId],
    );
    assert.equal(raceCandidate.rowCount, 1);
    const moderationRollbackRace = await Promise.allSettled([
      reviewStore.moderateAdminTeacherReviewCandidate(adminInput({
        candidateId: raceCandidate.rows[0].id,
        decision: "approve",
        reason: "并发审核与导入回滚只能有一条状态路径成功提交",
        requestId: randomUUID(),
      })),
      rollbackImportBatch(importer, raceImport.teacherBatch.batchId),
    ]);
    assert.equal(
      moderationRollbackRace.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(
      moderationRollbackRace.filter((result) => result.status === "rejected").length,
      1,
    );

    const raceState = await owner.query(
      `SELECT
         batch.status AS batch_status,
         candidate.moderation_status,
         (SELECT count(*)::integer
          FROM teacher_review_candidate_decisions
          WHERE candidate_id = candidate.id) AS decision_count,
         (SELECT count(*)::integer
          FROM teacher_reviews
          WHERE import_candidate_id = candidate.id) AS review_count
       FROM data_import_batches AS batch
       INNER JOIN data_import_rows AS import_row ON import_row.batch_id = batch.id
       INNER JOIN teacher_review_candidates AS candidate
         ON candidate.import_row_id = import_row.id
       WHERE batch.id = $1::uuid`,
      [raceImport.teacherBatch.batchId],
    );
    assert.equal(raceState.rowCount, 1);
    if (raceState.rows[0].batch_status === "applied") {
      assert.deepEqual(raceState.rows[0], {
        batch_status: "applied",
        moderation_status: "approved",
        decision_count: 1,
        review_count: 1,
      });
    } else {
      assert.deepEqual(raceState.rows[0], {
        batch_status: "rolled_back",
        moderation_status: "rolled_back",
        decision_count: 0,
        review_count: 0,
      });
    }

    const concurrentLabel = `textbook-race-${label}`;
    const concurrentTextbooks = await Promise.all([
      applyPrivateBundle(importer, integrationTextbookBundle(concurrentLabel, "X")),
      applyPrivateBundle(importer, integrationTextbookBundle(concurrentLabel, "Y")),
    ]);
    assert.deepEqual(
      concurrentTextbooks.map((result) => result.textbookBatch.idempotent),
      [false, false],
    );
    const concurrentState = await owner.query(
      `SELECT record_status, material_sha256
       FROM teaching_section_textbooks
       WHERE course_id = $1
       ORDER BY created_at, id`,
      [`CI-COURSE-${concurrentLabel}`],
    );
    assert.equal(concurrentState.rowCount, 2);
    assert.equal(
      concurrentState.rows.filter((row) => row.record_status === "current").length,
      1,
    );
    assert.equal(
      concurrentState.rows.filter((row) => row.record_status === "superseded").length,
      1,
    );

    const cycleLabel = `textbook-cycle-${label}`;
    await applyPrivateBundle(importer, integrationTextbookBundle(cycleLabel, "A"));
    await applyPrivateBundle(importer, integrationTextbookBundle(cycleLabel, "B"));
    await applyPrivateBundle(importer, integrationTextbookBundle(cycleLabel, "A-again", "A"));
    const expectedA = sha256("material:A");
    const cycleState = await owner.query(
      `SELECT material_sha256, record_status
       FROM teaching_section_textbooks
       WHERE course_id = $1
       ORDER BY created_at, id`,
      [`CI-COURSE-${cycleLabel}`],
    );
    assert.equal(cycleState.rowCount, 3);
    assert.equal(
      cycleState.rows.filter((row) => row.record_status === "current").length,
      1,
    );
    assert.equal(
      cycleState.rows.find((row) => row.record_status === "current").material_sha256,
      expectedA,
    );

    const restoreBundle = integrationAcademicBundle(`teacher-restore-${label}`);
    const restoreFirst = await applyPrivateBundle(importer, restoreBundle);
    const originalTeacher = await owner.query(
      `SELECT teacher.id
       FROM teachers AS teacher
       INNER JOIN teacher_source_identities AS source_identity
         ON source_identity.teacher_id = teacher.id
       WHERE source_identity.external_teacher_key = $1`,
      [restoreBundle.teachers[0].externalTeacherKey],
    );
    await rollbackImportBatch(importer, restoreFirst.teacherBatch.batchId);
    const restoreSecond = await applyPrivateBundle(importer, restoreBundle);
    assert.equal(restoreSecond.teacherBatch.idempotent, false);
    const restoredTeacher = await owner.query(
      `SELECT teacher.id, teacher.identity_status, source_identity.mapping_status
       FROM teachers AS teacher
       INNER JOIN teacher_source_identities AS source_identity
         ON source_identity.teacher_id = teacher.id
       WHERE source_identity.external_teacher_key = $1`,
      [restoreBundle.teachers[0].externalTeacherKey],
    );
    assert.deepEqual(restoredTeacher.rows[0], {
      id: originalTeacher.rows[0].id,
      identity_status: "pending",
      mapping_status: "current",
    });

    const scheduleLabel = `schedule-${label}`;
    const scheduleMulti = integrationCourseScheduleBundle(
      scheduleLabel,
      "multi-v1",
      "multi",
    );
    const courseCatalog = integrationCourseCatalog(scheduleMulti);
    const multiResult = await applyPrivateBundle(importer, scheduleMulti, courseCatalog);
    assert.equal(multiResult.courseSectionBatch.idempotent, false);
    assert.equal(
      (await teacherStore.listPublicTeachersBySchedule({
        catalogId: scheduleMulti.courseSections[0].catalogId,
        scheduleId: scheduleMulti.courseSections[0].scheduleId,
      })).length,
      2,
    );
    assert.equal(
      (await applyPrivateBundle(importer, scheduleMulti, courseCatalog)).courseSectionBatch.idempotent,
      true,
    );

    const scheduleZero = integrationCourseScheduleBundle(
      scheduleLabel,
      "zero-v2",
      "zero",
    );
    const zeroResult = await applyPrivateBundle(importer, scheduleZero, courseCatalog);
    assert.deepEqual(
      await teacherStore.listPublicTeachersBySchedule({
        catalogId: scheduleZero.courseSections[0].catalogId,
        scheduleId: scheduleZero.courseSections[0].scheduleId,
      }),
      [],
    );
    await rollbackImportBatch(importer, zeroResult.courseSectionBatch.batchId);
    assert.equal(
      (await teacherStore.listPublicTeachersBySchedule({
        catalogId: scheduleMulti.courseSections[0].catalogId,
        scheduleId: scheduleMulti.courseSections[0].scheduleId,
      })).length,
      2,
    );

    const scheduleOne = integrationCourseScheduleBundle(
      scheduleLabel,
      "one-v3",
      "one",
    );
    const oneResult = await applyPrivateBundle(importer, scheduleOne, courseCatalog);
    assert.equal(
      (await teacherStore.listPublicTeachersBySchedule({
        catalogId: scheduleOne.courseSections[0].catalogId,
        scheduleId: scheduleOne.courseSections[0].scheduleId,
      })).length,
      1,
    );
    await rollbackImportBatch(importer, oneResult.courseSectionBatch.batchId);
    assert.equal(
      (await teacherStore.listPublicTeachersBySchedule({
        catalogId: scheduleMulti.courseSections[0].catalogId,
        scheduleId: scheduleMulti.courseSections[0].scheduleId,
      })).length,
      2,
    );
  } finally {
    await Promise.allSettled([owner.end(), runtime.end(), importer.end()]);
  }
});

test("real auth, community, and admin HTTP flows persist on PostgreSQL", {
  skip: !enabled,
  timeout: 45_000,
}, async () => {
  const config = { ...integrationConfig(), registrationMode: "smtp", registrationKey: "independent-ci-registration-key-longer-than-32" };
  const mailbox = new Map();
  const fixtureOwner = poolFor(
    process.env.POSTGRES_USER,
    process.env.POSTGRES_PASSWORD,
  );
  const store = createAuthStore(createDatabasePool(config));
  const adminSecurity = createAdminSecurity({
    activeKeyId: config.adminMfaActiveKeyId,
    keyring: config.adminMfaKeys,
    recoveryPepper: config.adminRecoveryPepper,
  });
  const server = createAuthServer({
    store,
    config,
    wechatProvider: createWechatProvider(config),
    passwordService: createPasswordService(),
    avatarProcessor: createAvatarProcessor(),
    adminSecurity,
    mailDelivery: { async sendRegistrationCode(input) { mailbox.set(input.to, input.code); } },
    rateLimiters: createApiRateLimiters({ store }),
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const suffix = randomUUID().slice(0, 8);
  const teacherName = `原生同名教师-${suffix}`;
  const teacherId = randomUUID();
  const sameNameTeacherId = randomUUID();
  const requestHeaders = {
    "Content-Type": "application/json",
    Origin: "https://dufesh.cn",
  };

  async function register(label) {
    const email = `ci-${label}-${suffix}@example.com`;
    const challengeResponse = await fetch(`${baseUrl}/api/auth/register/challenge`, {
      method: "POST", headers: requestHeaders, body: JSON.stringify({ email }),
    });
    assert.equal(challengeResponse.status, 202);
    const challenge = await challengeResponse.json();
    const registrationCookie = cookieHeader(challengeResponse);
    for (let attempt = 0; attempt < 100; attempt++) {
      const delivered = await fixtureOwner.query("SELECT delivered_at FROM registration_challenges WHERE id=$1", [challenge.challengeId]);
      if (delivered.rows[0]?.delivered_at && mailbox.has(email)) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { ...requestHeaders, Cookie: registrationCookie },
      body: JSON.stringify({
        challengeId: challenge.challengeId, code: mailbox.get(email),
        username: `ci-${label}-${suffix}`,
        email: `ci-${label}-${suffix}@example.com`,
        password: "Moonlight!2026-long-passphrase",
      }),
    });
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.authenticated, true);
    assert.equal(body.user.username, `ci-${label}-${suffix}`);
    const cookie = cookieHeader(response);
    assert.match(cookie, /__Host-dufesh_session=/u);
    assert.match(cookie, /__Host-dufesh_device=/u);
    return { body, cookie };
  }

  try {
    await fixtureOwner.query(
      `INSERT INTO teachers (
         id, display_name, normalized_name, college_name,
         normalized_college, identity_status
       ) VALUES
         ($1::uuid, $2, $3, $4, $5, 'active'),
         ($6::uuid, $2, $3, $7, $8, 'active')`,
      [
        teacherId,
        teacherName,
        teacherName.toLocaleLowerCase("zh-CN"),
        `测试学院甲-${suffix}`,
        `测试学院甲-${suffix}`.toLocaleLowerCase("zh-CN"),
        sameNameTeacherId,
        `测试学院乙-${suffix}`,
        `测试学院乙-${suffix}`.toLocaleLowerCase("zh-CN"),
      ],
    );

    const owner = await register("owner");
    const replier = await register("replier");
    const filteredUser = await register("filtered");
    const administrator = await register("admin");

    const health = await fetch(`${baseUrl}/api/auth/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });

    const sameNameIndex = await fetch(
      `${baseUrl}/api/teachers?${new URLSearchParams({ q: teacherName, limit: "10" })}`,
    );
    const sameNameIndexBody = await sameNameIndex.json();
    assert.equal(sameNameIndex.status, 200);
    assert.equal(sameNameIndexBody.items.length, 2);
    const indexedTeacher = sameNameIndexBody.items.find(
      (teacher) => teacher.id === teacherId,
    );
    const indexedSameNameTeacher = sameNameIndexBody.items.find(
      (teacher) => teacher.id === sameNameTeacherId,
    );
    assert.deepEqual(
      {
        name: indexedTeacher?.displayName,
        college: indexedTeacher?.collegeName,
      },
      { name: teacherName, college: `测试学院甲-${suffix}` },
    );
    assert.deepEqual(
      {
        name: indexedSameNameTeacher?.displayName,
        college: indexedSameNameTeacher?.collegeName,
      },
      { name: teacherName, college: `测试学院乙-${suffix}` },
    );

    const sameNameDetails = await Promise.all(
      [teacherId, sameNameTeacherId].map((id) =>
        fetch(`${baseUrl}/api/teachers/${id}`).then(async (response) => ({
          status: response.status,
          body: await response.json(),
        })),
      ),
    );
    assert.deepEqual(
      sameNameDetails.map(({ status, body }) => ({
        status,
        id: body.teacher.id,
        college: body.teacher.collegeName,
      })),
      [
        { status: 200, id: teacherId, college: `测试学院甲-${suffix}` },
        { status: 200, id: sameNameTeacherId, college: `测试学院乙-${suffix}` },
      ],
    );

    const ownerSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: owner.cookie },
    });
    const ownerSessionBody = await ownerSession.json();
    assert.equal(ownerSession.status, 200);
    assert.equal(ownerSessionBody.authenticated, true);
    assert.equal(ownerSessionBody.user.id, owner.body.user.id);

    assert.equal(ownerSessionBody.user.emailVerified, true);
    const alreadyVerified = await fetch(`${baseUrl}/api/auth/email/verification/request`, {
      method: "POST", headers: { Origin: "https://dufesh.cn", Cookie: owner.cookie },
    });
    assert.equal(alreadyVerified.status, 200);
    assert.deepEqual(await alreadyVerified.json(), { ok: true, alreadyVerified: true });

    // Seed a genuine legacy unverified fixture instead of downgrading a newly
    // verified registration. Old users still use the independent confirmation.
    const legacyUserId = randomUUID();
    const legacyToken = createOpaqueToken();
    const legacyCookie = `${config.sessionCookie}=${legacyToken}`;
    await fixtureOwner.query(`INSERT INTO app_users(id,display_name,email,normalized_email,registered_via)
      VALUES($1,'合成旧账号',$2,$2,'credential')`, [legacyUserId, `ci-legacy-${suffix}@example.com`]);
    await fixtureOwner.query(`INSERT INTO password_credentials(user_id,password_hash)
      VALUES($1,$2)`, [legacyUserId, await createPasswordService().hash("LegacyHarbor!2026")]);
    await fixtureOwner.query(`INSERT INTO user_sessions(id,user_id,token_hash,expires_at)
      VALUES($1,$2,$3,now()+interval '1 hour')`, [randomUUID(), legacyUserId, tokenDigest(legacyToken, config.tokenPepper)]);
    const verificationRequest = await fetch(
      `${baseUrl}/api/auth/email/verification/request`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: legacyCookie },
        body: JSON.stringify({ password: "LegacyHarbor!2026" }),
      },
    );
    const verificationRequestBody = await verificationRequest.json();
    assert.equal(verificationRequest.status, 202);
    assert.match(verificationRequestBody.debugToken, /^[A-Za-z0-9_-]{43}$/u);
    const verificationAttempts = await Promise.all(
      Array.from({ length: 2 }, () =>
        fetch(`${baseUrl}/api/auth/email/verification/confirm`, {
          method: "POST",
          headers: { ...requestHeaders, Cookie: legacyCookie },
          body: JSON.stringify({ token: verificationRequestBody.debugToken }),
        })
      ),
    );
    assert.deepEqual(
      verificationAttempts.map((response) => response.status).sort(),
      [200, 400],
    );
    const verifiedSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: legacyCookie },
    });
    assert.equal((await verifiedSession.json()).user.emailVerified, true);

    const forbiddenAdmin = await fetch(`${baseUrl}/api/admin/session`, {
      headers: { Cookie: owner.cookie },
    });
    assert.equal(forbiddenAdmin.status, 403);
    assert.deepEqual(await forbiddenAdmin.json(), { error: "admin_forbidden" });

    const topicResponse = await fetch(`${baseUrl}/api/community/topics`, {
      method: "POST",
      headers: { ...requestHeaders, Cookie: owner.cookie },
      body: JSON.stringify({
        title: "PostgreSQL 集成测试主题",
        body: "这条主题通过真实 HTTP、会话与数据库写入。",
        visibility: "public",
      }),
    });
    const topicBody = await topicResponse.json();
    assert.equal(topicResponse.status, 201);
    assert.equal(topicBody.topic.version, 1);

    const unauthorizedEdit = await fetch(
      `${baseUrl}/api/community/topics/${topicBody.topic.id}`,
      {
        method: "PATCH",
        headers: { ...requestHeaders, Cookie: replier.cookie },
        body: JSON.stringify({
          body: "另一个账号不能改写原作者主题。",
          version: 1,
        }),
      },
    );
    assert.equal(unauthorizedEdit.status, 404);
    assert.deepEqual(await unauthorizedEdit.json(), {
      error: "community_content_not_found",
    });

    const replyResponse = await fetch(
      `${baseUrl}/api/community/topics/${topicBody.topic.id}/comments`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: replier.cookie },
        body: JSON.stringify({ body: "这是第二个真实账号提交的回复。" }),
      },
    );
    const replyBody = await replyResponse.json();
    assert.equal(replyResponse.status, 201);
    assert.equal(replyBody.comment.version, 1);

    const topicAfterEditAttempt = await fetch(
      `${baseUrl}/api/community/topics/${topicBody.topic.id}`,
      { headers: { Cookie: replier.cookie } },
    );
    const topicAfterEditAttemptBody = await topicAfterEditAttempt.json();
    assert.equal(topicAfterEditAttempt.status, 200);
    assert.equal(
      topicAfterEditAttemptBody.topic.author.id,
      owner.body.user.id,
    );
    assert.equal(
      topicAfterEditAttemptBody.topic.body,
      "这条主题通过真实 HTTP、会话与数据库写入。",
    );

    const comments = await fetch(
      `${baseUrl}/api/community/topics/${topicBody.topic.id}/comments`,
      { headers: { Cookie: owner.cookie } },
    );
    const commentsBody = await comments.json();
    assert.equal(comments.status, 200);
    assert.equal(commentsBody.items.length, 1);
    assert.equal(commentsBody.items[0].id, replyBody.comment.id);
    assert.equal(commentsBody.items[0].author.id, replier.body.user.id);

    const unread = await fetch(
      `${baseUrl}/api/community/notifications/unread-count`,
      { headers: { Cookie: owner.cookie } },
    );
    assert.equal(unread.status, 200);
    assert.deepEqual(await unread.json(), { unread: 1 });

    const notifications = await fetch(
      `${baseUrl}/api/community/notifications?limit=10`,
      { headers: { Cookie: owner.cookie } },
    );
    const notificationsBody = await notifications.json();
    assert.equal(notifications.status, 200);
    assert.equal(notificationsBody.items.length, 1);
    assert.equal(notificationsBody.items[0].type, "topic_reply");
    assert.equal(notificationsBody.items[0].actor.id, replier.body.user.id);

    const marked = await fetch(
      `${baseUrl}/api/community/notifications/${notificationsBody.items[0].id}`,
      {
        method: "PUT",
        headers: { Origin: "https://dufesh.cn", Cookie: owner.cookie },
      },
    );
    assert.equal(marked.status, 200);

    const afterRead = await fetch(
      `${baseUrl}/api/community/notifications/unread-count`,
      { headers: { Cookie: owner.cookie } },
    );
    assert.deepEqual(await afterRead.json(), { unread: 0 });

    const syncState = {
      profile: {
        entranceYear: 2026,
        college: "测试学院",
        majorId: "ci-major",
        className: "测试2601",
      },
      skipped: false,
      plans: [{
        id: "default",
        name: "默认课表",
        scheduleIds: ["ci-section-meeting-1", "ci-section-meeting-2"],
      }],
      activePlanId: "default",
      activities: [
        { id: "ci-legacy-weekly", title: "旧每周例会", weekday: 7, block: 2, location: "", notes: "", color: "red" },
        { id: "ci-clock-event", title: "周末日程", weekday: 7, block: 2, location: "图书馆", notes: "", color: "green", date: "2026-10-11", repeat: "none", startTime: "12:05", endTime: "12:45" },
      ],
      assignments: [],
      favoriteRooms: ["之远楼401"],
      recentRooms: ["笃行楼302"],
      preferredTerm: "fall",
      theme: "system",
    };
    const syncMutation = {
      mutationId: `ci-sync-${suffix}-0001`,
      baseRevision: 0,
      clientUpdatedAt: new Date().toISOString(),
      state: syncState,
    };
    const syncWrite = await fetch(`${baseUrl}/api/auth/sync`, {
      method: "PUT",
      headers: { ...requestHeaders, Cookie: owner.cookie },
      body: JSON.stringify(syncMutation),
    });
    const syncWriteBody = await syncWrite.json();
    assert.equal(syncWrite.status, 200);
    assert.equal(syncWriteBody.revision, 1);
    assert.equal(syncWriteBody.state.plans[0].scheduleIds.length, 2);
    assert.deepEqual([...syncWriteBody.state.activities].sort((a, b) => a.id.localeCompare(b.id)),
      [...syncState.activities].sort((a, b) => a.id.localeCompare(b.id)));

    const syncRetry = await fetch(`${baseUrl}/api/auth/sync`, {
      method: "PUT",
      headers: { ...requestHeaders, Cookie: owner.cookie },
      body: JSON.stringify(syncMutation),
    });
    assert.equal(syncRetry.status, 200);
    assert.equal((await syncRetry.json()).deduplicated, true);

    const isolatedSync = await fetch(`${baseUrl}/api/auth/sync`, {
      headers: { Cookie: replier.cookie },
    });
    const isolatedSyncBody = await isolatedSync.json();
    assert.equal(isolatedSync.status, 200);
    assert.equal(isolatedSyncBody.revision, 0);

    const staleSync = await fetch(`${baseUrl}/api/auth/sync`, {
      method: "PUT",
      headers: { ...requestHeaders, Cookie: owner.cookie },
      body: JSON.stringify({
        ...syncMutation,
        mutationId: `ci-sync-${suffix}-0002`,
      }),
    });
    assert.equal(staleSync.status, 409);
    assert.equal((await staleSync.json()).revision, 1);

    // Old tabs may send only block-based fields after reading a new snapshot.
    // They may edit titles, but must not turn one-off events into weekly ones.
    const oldClientActivities = syncState.activities.map((item) => ({
      id: item.id, title: item.title, weekday: 1, block: 4,
      location: item.location, notes: item.notes, color: item.color,
    }));
    const legacyWrite = await fetch(`${baseUrl}/api/auth/sync`, {
      method: "PUT", headers: { ...requestHeaders, Cookie: owner.cookie },
      body: JSON.stringify({ ...syncMutation, mutationId: `ci-sync-${suffix}-0003`, baseRevision: 1, state: { ...syncState, activities: oldClientActivities } }),
    });
    assert.equal(legacyWrite.status, 200);
    const legacyBody = await legacyWrite.json();
    assert.deepEqual(legacyBody.state.activities.find((item) => item.id === "ci-clock-event"), syncState.activities[1]);
    const syncRead = await fetch(`${baseUrl}/api/auth/sync`, { headers: { Cookie: owner.cookie } });
    assert.equal(syncRead.status, 200);
    assert.deepEqual((await syncRead.json()).state.activities, legacyBody.state.activities);
    const invalidClock = await fetch(`${baseUrl}/api/auth/sync`, {
      method: "PUT", headers: { ...requestHeaders, Cookie: owner.cookie },
      body: JSON.stringify({ ...syncMutation, mutationId: `ci-sync-${suffix}-invalid`, baseRevision: 2, state: { ...syncState, activities: [{ ...syncState.activities[1], endTime: "12:05" }] } }),
    });
    assert.equal(invalidClock.status, 400);

    const ratings = {
      courseOrganization: 5,
      contentClarity: 4,
      assessmentExplanation: 4,
      classroomInteraction: 3,
      materialCompleteness: 5,
    };
    const reviewCreated = await fetch(
      `${baseUrl}/api/teachers/${teacherId}/my-review`,
      {
        method: "PUT",
        headers: { ...requestHeaders, Cookie: owner.cookie },
        body: JSON.stringify({
          body: "课程结构清楚，课堂示例能帮助理解概念之间的关系。",
          ratings,
        }),
      },
    );
    const reviewCreatedBody = await reviewCreated.json();
    assert.equal(reviewCreated.status, 201);
    assert.equal(reviewCreatedBody.review.version, 1);

    const otherUsersReview = await fetch(
      `${baseUrl}/api/teachers/${teacherId}/my-review`,
      { headers: { Cookie: replier.cookie } },
    );
    assert.equal(otherUsersReview.status, 200);
    assert.deepEqual(await otherUsersReview.json(), { review: null });

    const competingUpdates = await Promise.all([
      "第一次并发更新补充了作业反馈与课堂节奏。",
      "第二次并发更新补充了例题难度与讲解速度。",
    ].map((body) =>
      fetch(`${baseUrl}/api/teachers/${teacherId}/my-review`, {
        method: "PUT",
        headers: { ...requestHeaders, Cookie: owner.cookie },
        body: JSON.stringify({ body, ratings, expectedVersion: 1 }),
      })
    ));
    assert.deepEqual(
      competingUpdates.map((response) => response.status).sort(),
      [200, 409],
    );

    const publicReviews = await fetch(
      `${baseUrl}/api/teachers/${teacherId}/reviews?limit=20`,
    );
    const publicReviewsBody = await publicReviews.json();
    assert.equal(publicReviews.status, 200);
    assert.equal(publicReviewsBody.items.length, 1);
    assert.equal(publicReviewsBody.items[0].sourceType, "user");

    const publicReviewId = publicReviewsBody.items[0].id;
    const reviewCommentResponse = await fetch(
      `${baseUrl}/api/teachers/${teacherId}/reviews/${publicReviewId}/comments`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: replier.cookie },
        body: JSON.stringify({ body: "这条真实 PostgreSQL 回复会通知评价作者。" }),
      },
    );
    const reviewCommentBody = await reviewCommentResponse.json();
    assert.equal(reviewCommentResponse.status, 201);
    assert.equal(reviewCommentBody.comment.reviewId, publicReviewId);
    assert.equal(reviewCommentBody.comment.author.id, replier.body.user.id);
    const wrongTeacherThread = await fetch(
      `${baseUrl}/api/teachers/${sameNameTeacherId}/reviews/${publicReviewId}/comments?limit=20`,
      { headers: { Cookie: owner.cookie } },
    );
    assert.equal(wrongTeacherThread.status, 404);
    assert.match(wrongTeacherThread.headers.get("cache-control"), /no-store/u);
    const ownerReviewNotifications = await fetch(
      `${baseUrl}/api/community/notifications?limit=20`,
      { headers: { Cookie: owner.cookie } },
    );
    const ownerReviewNotificationsBody = await ownerReviewNotifications.json();
    assert.equal(ownerReviewNotifications.status, 200);
    assert.equal(ownerReviewNotificationsBody.items.some(
      (item) => item.type === "teacher_review_reply" && item.teacherReviewId === publicReviewId,
    ), true);

    const isolatedSameNameReviews = await fetch(
      `${baseUrl}/api/teachers/${sameNameTeacherId}/reviews?limit=20`,
    );
    assert.equal(isolatedSameNameReviews.status, 200);
    assert.deepEqual(await isolatedSameNameReviews.json(), {
      items: [],
      nextCursor: null,
    });

    const isolatedSameNameOwnReview = await fetch(
      `${baseUrl}/api/teachers/${sameNameTeacherId}/my-review`,
      { headers: { Cookie: owner.cookie } },
    );
    assert.equal(isolatedSameNameOwnReview.status, 200);
    assert.deepEqual(await isolatedSameNameOwnReview.json(), { review: null });

    const enrollment = adminSecurity.createEnrollment({
      userId: administrator.body.user.id,
      accountLabel: administrator.body.user.email,
    });
    await store.bootstrapAdmin({
      userId: administrator.body.user.id,
      enrollment,
    });

    const revokedBootstrapSession = await fetch(
      `${baseUrl}/api/auth/session`,
      { headers: { Cookie: administrator.cookie } },
    );
    assert.equal(revokedBootstrapSession.status, 200);
    assert.equal((await revokedBootstrapSession.json()).authenticated, false);

    const adminLogins = await Promise.all(
      Array.from({ length: 2 }, () =>
        fetch(`${baseUrl}/api/auth/login`, {
          method: "POST",
          headers: requestHeaders,
          body: JSON.stringify({
            identifier: `ci-admin-${suffix}@example.com`,
            password: "Moonlight!2026-long-passphrase",
          }),
        })
      ),
    );
    assert.deepEqual(adminLogins.map((response) => response.status), [200, 200]);
    const adminBaseCookies = adminLogins.map(cookieHeader);

    const totp = adminSecurityTest.codeForStep(
      enrollment.secret,
      Math.floor(Date.now() / 1_000 / 30),
    );
    const elevationAttempts = await Promise.all(
      adminBaseCookies.map((cookie) =>
        fetch(`${baseUrl}/api/admin/elevation`, {
          method: "POST",
          headers: { ...requestHeaders, Cookie: cookie },
          body: JSON.stringify({ code: totp }),
        })
      ),
    );
    assert.deepEqual(
      elevationAttempts.map((response) => response.status).sort(),
      [200, 403],
    );
    const elevationIndex = elevationAttempts.findIndex(
      (response) => response.status === 200,
    );
    const elevation = elevationAttempts[elevationIndex];
    const adminBaseCookie = adminBaseCookies[elevationIndex];
    const elevationCookie = cookieHeader(elevation);
    assert.match(elevationCookie, /__Host-dufesh_admin_elevation=/u);
    const totpElevatedAdminCookie = `${adminBaseCookie}; ${elevationCookie}`;

    const recoveryAttempts = await Promise.all(
      Array.from({ length: 2 }, () =>
        fetch(`${baseUrl}/api/admin/elevation`, {
          method: "POST",
          headers: { ...requestHeaders, Cookie: adminBaseCookie },
          body: JSON.stringify({ code: enrollment.recoveryCodes[0] }),
        })
      ),
    );
    assert.deepEqual(
      recoveryAttempts.map((response) => response.status).sort(),
      [200, 403],
    );
    const recoveryIndex = recoveryAttempts.findIndex(
      (response) => response.status === 200,
    );
    const recoveryElevationCookie = cookieHeader(
      recoveryAttempts[recoveryIndex],
    );
    assert.match(
      recoveryElevationCookie,
      /__Host-dufesh_admin_elevation=/u,
    );
    const elevatedAdminCookie =
      `${adminBaseCookie}; ${recoveryElevationCookie}`;

    const revokedTotpElevation = await fetch(
      `${baseUrl}/api/admin/session`,
      { headers: { Cookie: totpElevatedAdminCookie } },
    );
    assert.equal(revokedTotpElevation.status, 200);
    assert.equal((await revokedTotpElevation.json()).elevated, false);

    const adminSession = await fetch(`${baseUrl}/api/admin/session`, {
      headers: { Cookie: elevatedAdminCookie },
    });
    assert.equal(adminSession.status, 200);
    const adminSessionBody = await adminSession.json();
    assert.deepEqual(
      { role: adminSessionBody.role, elevated: adminSessionBody.elevated },
      { role: "admin", elevated: true },
    );

    const overviewResponse = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Cookie: elevatedAdminCookie },
    });
    const registrationResponse = await fetch(`${baseUrl}/api/admin/users/${owner.body.user.id}/registration`, {
      method: "POST", headers: { ...requestHeaders, Cookie: elevatedAdminCookie }, body: "{}",
    });
    assert.equal(registrationResponse.status, 200);
    const registration = (await registrationResponse.json()).registration;
    assert.equal(registration.id, owner.body.user.id);
    assert.match(registration.email, /@/u);
    assert.equal("passwordHash" in registration, false);
    const registrationAudit = await fetch(`${baseUrl}/api/admin/audit`, {
      headers: { Cookie: elevatedAdminCookie },
    });
    assert.equal((await registrationAudit.json()).events.some(event => event.action === "admin.user.registration_viewed" && event.targetId === owner.body.user.id), true);
    const overviewBody = await overviewResponse.json();
    assert.equal(overviewResponse.status, 200);
    assert.equal(overviewBody.overview.registrationTrend.length, 30);
    assert.deepEqual(
      [...overviewBody.overview.registrationTrend]
        .map((entry) => entry.date)
        .sort(),
      overviewBody.overview.registrationTrend.map((entry) => entry.date),
    );
    assert.equal(
      overviewBody.overview.registrationTrend.every(
        (entry) => /^\d{4}-\d{2}-\d{2}$/u.test(entry.date)
          && Number.isInteger(entry.count)
          && entry.count >= 0,
      ),
      true,
    );
    assert.equal(
      overviewBody.overview.registrationTrend.at(-1)?.date,
      new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date()),
    );
    assert.equal(
      overviewBody.overview.registrationTrend.at(-1)?.count >= 4,
      true,
    );

    const firstUserPageResponse = await fetch(
      `${baseUrl}/api/admin/users?${new URLSearchParams({
        role: "user",
        status: "active",
        limit: "1",
      })}`,
      { headers: { Cookie: elevatedAdminCookie } },
    );
    const firstUserPageBody = await firstUserPageResponse.json();
    assert.equal(firstUserPageResponse.status, 200);
    assert.equal(firstUserPageBody.users.length, 1);
    assert.equal(typeof firstUserPageBody.nextCursor, "string");

    const secondUserPageResponse = await fetch(
      `${baseUrl}/api/admin/users?${new URLSearchParams({
        role: "user",
        status: "active",
        limit: "1",
        cursor: firstUserPageBody.nextCursor,
      })}`,
      { headers: { Cookie: elevatedAdminCookie } },
    );
    const secondUserPageBody = await secondUserPageResponse.json();
    assert.equal(secondUserPageResponse.status, 200);
    assert.equal(secondUserPageBody.users.length, 1);
    assert.notEqual(secondUserPageBody.users[0].id, firstUserPageBody.users[0].id);

    const shanghaiToday = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
    }).format(new Date());
    const filteredUserListResponse = await fetch(
      `${baseUrl}/api/admin/users?${new URLSearchParams({
        query: owner.body.user.username,
        role: "user",
        status: "active",
        registeredFrom: shanghaiToday,
        registeredTo: shanghaiToday,
        limit: "20",
      })}`,
      { headers: { Cookie: elevatedAdminCookie } },
    );
    const filteredUserListBody = await filteredUserListResponse.json();
    assert.equal(filteredUserListResponse.status, 200);
    assert.deepEqual(
      filteredUserListBody.users.map((user) => user.id),
      [owner.body.user.id],
    );
    assert.equal(filteredUserListBody.nextCursor, null);

    const disabledFilteredUserResponse = await fetch(
      `${baseUrl}/api/admin/users/${filteredUser.body.user.id}/status`,
      {
        method: "PATCH",
        headers: { ...requestHeaders, Cookie: elevatedAdminCookie },
        body: JSON.stringify({
          status: "disabled",
          expectedStatus: "active",
          reason: "验证管理员账号状态筛选与会话撤销闭环。",
        }),
      },
    );
    assert.equal(disabledFilteredUserResponse.status, 200);

    const disabledUserListResponse = await fetch(
      `${baseUrl}/api/admin/users?${new URLSearchParams({
        query: filteredUser.body.user.username,
        role: "user",
        status: "disabled",
        limit: "20",
      })}`,
      { headers: { Cookie: elevatedAdminCookie } },
    );
    const disabledUserListBody = await disabledUserListResponse.json();
    assert.equal(disabledUserListResponse.status, 200);
    assert.deepEqual(
      disabledUserListBody.users.map((user) => ({ id: user.id, status: user.status })),
      [{ id: filteredUser.body.user.id, status: "disabled" }],
    );

    const adminRoleListResponse = await fetch(
      `${baseUrl}/api/admin/users?${new URLSearchParams({
        query: administrator.body.user.username,
        role: "admin",
        limit: "20",
      })}`,
      { headers: { Cookie: elevatedAdminCookie } },
    );
    const adminRoleListBody = await adminRoleListResponse.json();
    assert.equal(adminRoleListResponse.status, 200);
    assert.deepEqual(
      adminRoleListBody.users.map((user) => user.id),
      [administrator.body.user.id],
    );

    const invalidUserFilterResponse = await fetch(
      `${baseUrl}/api/admin/users?role=owner&status=locked&limit=500`,
      { headers: { Cookie: elevatedAdminCookie } },
    );
    assert.equal(invalidUserFilterResponse.status, 400);
    assert.deepEqual(await invalidUserFilterResponse.json(), {
      error: "invalid_admin_query",
    });

    const ownerProfileResponse = await fetch(
      `${baseUrl}/api/admin/users/${owner.body.user.id}/public-profile?kind=topics&limit=1`,
      { headers: { Cookie: elevatedAdminCookie } },
    );
    const ownerProfileBody = await ownerProfileResponse.json();
    assert.equal(ownerProfileResponse.status, 200);
    assert.deepEqual(
      Object.keys(ownerProfileBody.profile).sort(),
      [
        "accountStatus",
        "avatarUrl",
        "commentCount",
        "displayName",
        "id",
        "joinedAt",
        "topicCount",
        "username",
      ],
    );
    assert.equal(ownerProfileBody.kind, "topics");
    assert.equal(ownerProfileBody.profile.id, owner.body.user.id);
    assert.equal(ownerProfileBody.profile.topicCount >= 1, true);
    assert.equal(ownerProfileBody.items[0].id, topicBody.topic.id);
    assert.equal(ownerProfileBody.items[0].title, "PostgreSQL 集成测试主题");
    assert.equal(ownerProfileBody.nextCursor, null);

    const replierProfileResponse = await fetch(
      `${baseUrl}/api/admin/users/${replier.body.user.id}/public-profile?kind=comments&limit=1`,
      { headers: { Cookie: elevatedAdminCookie } },
    );
    const replierProfileBody = await replierProfileResponse.json();
    assert.equal(replierProfileResponse.status, 200);
    assert.equal(replierProfileBody.kind, "comments");
    assert.equal(replierProfileBody.profile.id, replier.body.user.id);
    assert.equal(replierProfileBody.profile.commentCount >= 1, true);
    assert.equal(replierProfileBody.items[0].id, replyBody.comment.id);
    assert.equal(replierProfileBody.items[0].topicId, topicBody.topic.id);

    for (const profileBody of [ownerProfileBody, replierProfileBody]) {
      const serialized = JSON.stringify(profileBody);
      assert.equal(serialized.includes("@example.com"), false);
      assert.equal(/"(?:email|emailMasked|emailVerified|schoolAccount|role|lastLoginAt)"/u.test(serialized), false);
    }

    const userProfileBoundary = await fetch(
      `${baseUrl}/api/admin/users/${owner.body.user.id}/public-profile?kind=topics&limit=1`,
      { headers: { Cookie: replier.cookie } },
    );
    assert.equal(userProfileBoundary.status, 403);

    const reportResponse = await fetch(`${baseUrl}/api/community/reports`, {
      method: "POST",
      headers: { ...requestHeaders, Cookie: replier.cookie },
      body: JSON.stringify({
        targetType: "topic",
        targetId: topicBody.topic.id,
        reasonCode: "spam",
        detail: "原生 PostgreSQL 管理流程使用的测试举报。",
      }),
    });
    const reportBody = await reportResponse.json();
    assert.equal(reportResponse.status, 201);
    const teacherReplyReportResponse = await fetch(`${baseUrl}/api/community/reports`, {
      method: "POST",
      headers: { ...requestHeaders, Cookie: owner.cookie },
      body: JSON.stringify({
        targetType: "teacher_review_comment",
        targetId: reviewCommentBody.comment.id,
        reasonCode: "other",
        detail: "真实 PostgreSQL 教师评价回复举报进入统一治理队列。",
      }),
    });
    const teacherReplyReportBody = await teacherReplyReportResponse.json();
    assert.equal(teacherReplyReportResponse.status, 201);
    await assert.rejects(
      fixtureOwner.query(
        `UPDATE community_reports
         SET evidence_body = 'tampered evidence'
         WHERE id = $1::uuid`,
        [reportBody.report.id],
      ),
      (error) => error?.code === "P0001",
    );

    const reports = await fetch(
      `${baseUrl}/api/admin/community/reports?status=open`,
      { headers: { Cookie: elevatedAdminCookie } },
    );
    const reportsBody = await reports.json();
    assert.equal(reports.status, 200);
    assert.equal(reportsBody.reports.length, 2);
    const topicReportQueueItem = reportsBody.reports.find((item) => item.id === reportBody.report.id);
    const teacherReportQueueItem = reportsBody.reports.find(
      (item) => item.id === teacherReplyReportBody.report.id,
    );
    assert.equal(topicReportQueueItem.evidenceBody.includes("真实 HTTP"), true);
    assert.equal(teacherReportQueueItem.targetType, "teacher_review_comment");
    assert.equal(teacherReportQueueItem.evidenceBody, reviewCommentBody.comment.body);

    const teacherOpenedCase = await fetch(
      `${baseUrl}/api/admin/community/reports/${teacherReplyReportBody.report.id}/case`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: elevatedAdminCookie },
        body: JSON.stringify({ reason: "教师评价回复举报进入人工复核。" }),
      },
    );
    const teacherOpenedCaseBody = await teacherOpenedCase.json();
    assert.equal(teacherOpenedCase.status, 200);
    const teacherCaseId = teacherOpenedCaseBody.case.id;

    const hideTeacherReply = await fetch(
      `${baseUrl}/api/admin/community/cases/${teacherCaseId}/actions`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: elevatedAdminCookie },
        body: JSON.stringify({ action: "hide", reason: "先隐藏教师评价回复并保留原始证据。" }),
      },
    );
    assert.equal(hideTeacherReply.status, 200);
    const hiddenEdit = await fetch(
      `${baseUrl}/api/teachers/review-comments/${reviewCommentBody.comment.id}`,
      {
        method: "PATCH",
        headers: { ...requestHeaders, Cookie: replier.cookie },
        body: JSON.stringify({ body: "隐藏期间不能偷换正文。", version: reviewCommentBody.comment.version + 1 }),
      },
    );
    assert.equal(hiddenEdit.status, 409);
    assert.deepEqual(await hiddenEdit.json(), { error: "community_content_unavailable" });

    const restoreTeacherReply = await fetch(
      `${baseUrl}/api/admin/community/cases/${teacherCaseId}/actions`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: elevatedAdminCookie },
        body: JSON.stringify({ action: "restore", reason: "复核后恢复原始教师评价回复。" }),
      },
    );
    assert.equal(restoreTeacherReply.status, 200);
    const restoredTeacherReply = await fixtureOwner.query(
      `SELECT body,status FROM teacher_review_comments WHERE id=$1::uuid`,
      [reviewCommentBody.comment.id],
    );
    assert.deepEqual(restoredTeacherReply.rows[0], {
      body: reviewCommentBody.comment.body,
      status: "published",
    });

    const secondTeacherReport = await fixtureOwner.query(
      `UPDATE community_reports SET status='open', resolved_at=NULL
       WHERE id=$1::uuid RETURNING id`,
      [teacherReplyReportBody.report.id],
    ).catch(() => ({ rows: [] }));
    assert.equal(secondTeacherReport.rows.length, 0);
    const deleteReportResponse = await fetch(`${baseUrl}/api/community/reports`, {
      method: "POST",
      headers: { ...requestHeaders, Cookie: owner.cookie },
      body: JSON.stringify({
        targetType: "teacher_review_comment",
        targetId: reviewCommentBody.comment.id,
        reasonCode: "other",
        detail: "恢复后再次举报，用于验证最终删除状态。",
      }),
    });
    const deleteReportBody = await deleteReportResponse.json();
    assert.equal(deleteReportResponse.status, 201);
    const deleteCaseResponse = await fetch(
      `${baseUrl}/api/admin/community/reports/${deleteReportBody.report.id}/case`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: elevatedAdminCookie },
        body: JSON.stringify({ reason: "再次复核后执行最终删除。" }),
      },
    );
    const deleteCaseBody = await deleteCaseResponse.json();
    assert.equal(deleteCaseResponse.status, 200);
    const deleteTeacherReply = await fetch(
      `${baseUrl}/api/admin/community/cases/${deleteCaseBody.case.id}/actions`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: elevatedAdminCookie },
        body: JSON.stringify({ action: "delete", reason: "证据确认后软删除教师评价回复。" }),
      },
    );
    assert.equal(deleteTeacherReply.status, 200);
    await assert.rejects(
      fixtureOwner.query(`UPDATE teacher_review_comments SET status='published' WHERE id=$1::uuid`, [reviewCommentBody.comment.id]),
      /invalid teacher review comment status transition/u,
    );
    const deletedThread = await fetch(
      `${baseUrl}/api/teachers/${teacherId}/reviews/${publicReviewId}/comments?limit=20`,
      { headers: { Cookie: owner.cookie } },
    );
    const deletedThreadBody = await deletedThread.json();
    assert.equal(deletedThread.status, 200);
    const deletedTeacherReply = deletedThreadBody.items.find(
      (item) => item.id === reviewCommentBody.comment.id,
    );
    assert.equal(deletedTeacherReply.status, "deleted");
    assert.equal(deletedTeacherReply.body, null);

    const openedCase = await fetch(
      `${baseUrl}/api/admin/community/reports/${reportBody.report.id}/case`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: elevatedAdminCookie },
        body: JSON.stringify({ reason: "测试举报进入管理员人工复核流程" }),
      },
    );
    const openedCaseBody = await openedCase.json();
    assert.equal(openedCase.status, 200);
    assert.equal(openedCaseBody.case.status, "reviewing");

    await fixtureOwner.query(
      "DROP TRIGGER IF EXISTS ci_reject_community_hide_audit ON admin_audit_events",
    );
    await fixtureOwner.query(
      "DROP FUNCTION IF EXISTS ci_reject_community_hide_audit()",
    );
    await fixtureOwner.query(
      `CREATE OR REPLACE FUNCTION ci_reject_community_hide_audit()
       RETURNS trigger
       LANGUAGE plpgsql
       AS $$
       BEGIN
         IF NEW.action = 'admin.community.hide' THEN
           RAISE EXCEPTION 'ci injected admin audit failure';
         END IF;
         RETURN NEW;
       END
       $$`,
    );
    await fixtureOwner.query(
      `CREATE TRIGGER ci_reject_community_hide_audit
       BEFORE INSERT ON admin_audit_events
       FOR EACH ROW
       EXECUTE FUNCTION ci_reject_community_hide_audit()`,
    );
    try {
      const rejectedHide = await fetch(
        `${baseUrl}/api/admin/community/cases/${openedCaseBody.case.id}/actions`,
        {
          method: "POST",
          headers: { ...requestHeaders, Cookie: elevatedAdminCookie },
          body: JSON.stringify({
            action: "hide",
            reason: "故障注入必须回滚内容、案件、举报、通知和双审计",
          }),
        },
      );
      assert.equal(rejectedHide.status, 503);
      assert.deepEqual(await rejectedHide.json(), {
        error: "service_unavailable",
      });

      const rolledBackModeration = await fixtureOwner.query(
        `SELECT
           topics.status AS topic_status,
           topics.version::integer AS topic_version,
           cases.status AS case_status,
           reports.status AS report_status,
           (SELECT count(*)::integer
            FROM community_moderation_actions
            WHERE case_id = $2::uuid AND action = 'hide') AS action_count,
           (SELECT count(*)::integer
            FROM admin_audit_events
            WHERE action = 'admin.community.hide'
              AND target_id = $1::text) AS audit_count,
           (SELECT count(*)::integer
            FROM community_notifications
            WHERE topic_id = $1::uuid AND body IS NOT NULL) AS original_notification_count
         FROM community_topics AS topics
         JOIN community_moderation_cases AS cases ON cases.id = $2::uuid
         JOIN community_reports AS reports ON reports.id = $3::uuid
         WHERE topics.id = $1::uuid`,
        [topicBody.topic.id, openedCaseBody.case.id, reportBody.report.id],
      );
      assert.deepEqual(rolledBackModeration.rows[0], {
        topic_status: "published",
        topic_version: 1,
        case_status: "reviewing",
        report_status: "reviewing",
        action_count: 0,
        audit_count: 0,
        original_notification_count: 1,
      });
    } finally {
      await fixtureOwner.query(
        "DROP TRIGGER IF EXISTS ci_reject_community_hide_audit ON admin_audit_events",
      );
      await fixtureOwner.query(
        "DROP FUNCTION IF EXISTS ci_reject_community_hide_audit()",
      );
    }

    const hidden = await fetch(
      `${baseUrl}/api/admin/community/cases/${openedCaseBody.case.id}/actions`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: elevatedAdminCookie },
        body: JSON.stringify({
          action: "hide",
          reason: "验证隐藏、通知与双审计位于同一事务",
        }),
      },
    );
    const hiddenBody = await hidden.json();
    assert.equal(hidden.status, 200);
    assert.equal(hiddenBody.case.action, "hide");

    const hiddenTopic = await fetch(
      `${baseUrl}/api/community/topics/${topicBody.topic.id}`,
    );
    assert.equal(hiddenTopic.status, 404);
    assert.deepEqual(await hiddenTopic.json(), {
      error: "community_topic_unavailable",
      status: "hidden",
      fallbackPath: "/community",
    });

    const audit = await fetch(`${baseUrl}/api/admin/audit`, {
      headers: { Cookie: elevatedAdminCookie },
    });
    const auditBody = await audit.json();
    assert.equal(audit.status, 200);
    assert.equal(
      auditBody.events.some(
        (event) => event.action === "admin.community.hide",
      ),
      true,
    );

    const deletedAccount = await fetch(
      `${baseUrl}/api/auth/account/delete`,
      {
        method: "POST",
        headers: { ...requestHeaders, Cookie: owner.cookie },
        body: JSON.stringify({ confirmation: "DELETE_MY_ACCOUNT" }),
      },
    );
    assert.equal(deletedAccount.status, 200);

    const retainedEvidence = await fixtureOwner.query(
      `SELECT
         reports.evidence_body,
         reports.evidence_author_label,
         (SELECT count(*)::integer FROM app_users WHERE id = $2::uuid)
           AS remaining_user,
         (SELECT count(*)::integer
          FROM admin_audit_events
          WHERE action = 'admin.community.hide'
            AND target_id = $3::text) AS audit_count
       FROM community_reports AS reports
       WHERE reports.id = $1::uuid`,
      [reportBody.report.id, owner.body.user.id, topicBody.topic.id],
    );
    assert.equal(retainedEvidence.rowCount, 1);
    assert.equal(
      retainedEvidence.rows[0].evidence_body.includes("真实 HTTP"),
      true,
    );
    assert.equal(
      retainedEvidence.rows[0].evidence_author_label.includes("ci-owner"),
      true,
    );
    assert.equal(retainedEvidence.rows[0].remaining_user, 0);
    assert.equal(Number(retainedEvidence.rows[0].audit_count) >= 1, true);
  } finally {
    await closeServer(server);
    await store.close();
    await fixtureOwner.end();
  }
});

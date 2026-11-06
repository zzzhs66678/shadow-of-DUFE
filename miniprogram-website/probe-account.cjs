/* eslint-disable @typescript-eslint/no-require-imports -- Isolated test fixture, never imported by the product entry. */
'use strict';
const { randomUUID, randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function createAccountFixture(records) {
  const { validateSyncWrite } = await import('../services/auth-api/src/sync-contract.mjs');
  const user = { id: randomUUID(), username: 'source-fixture', displayName: '迁移验证账号', avatarUrl: null,
    email: null, emailVerified: false, schoolAccount: null, schoolAccountVerified: false, status: 'active', role: 'user', createdAt: new Date().toISOString() };
  const bearer = randomBytes(32).toString('base64url'), device = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 3600000).toISOString();
  let loggedIn = false, revision = 1, writes = 0;
  let state = { profile: null, skipped: true, plans: [{ id: 'default', name: '合成同步课表', scheduleIds: [] }], activePlanId: 'default',
    activities: [], assignments: [], academicSnapshots: [], trainingPlan: null, favoriteRooms: [], recentRooms: [], preferredTerm: 'fall', theme: 'system' };
  function handle(options) {
    const path = new URL(options.url).pathname;
    if (!path.startsWith('/api/auth/miniprogram/')) return null;
    records.requests.push({ method: options.method, pathname: path, fixture: 'synthetic account; no production traffic' });
    let aborted = false;
    setTimeout(() => {
      if (aborted) return;
      let status = 200, body;
      const authorized = loggedIn && options.header.Authorization === `Bearer ${bearer}`;
      if (path.endsWith('/capabilities')) body = { passwordLogin: true, profileDetails: true, deviceList: true, personalSyncWrite: true, wechatLogin: false, wechatBinding: false };
      else if (path.endsWith('/login')) {
        if (options.data.identifier !== user.username || options.data.password !== 'fixture-only-password') { status = 401; body = { error: 'invalid_credentials' }; }
        else { loggedIn = true; body = { authenticated: true, user, session: { accessToken: bearer, expiresAt }, deviceToken: device }; }
      } else if (!authorized) { status = 401; body = { error: 'authentication_required' }; }
      else if (path.endsWith('/session')) body = { authenticated: true, user, session: { expiresAt, deviceId: null }, wechatLinked: false };
      else if (path.endsWith('/devices')) body = { devices: [] };
      else if (path.endsWith('/snapshot')) body = { revision, state: structuredClone(state) };
      else if (path.endsWith('/sync')) {
        try {
          const payload = validateSyncWrite(options.data);
          if (payload.baseRevision !== revision) { status = 409; body = { revision, state: structuredClone(state), conflict: true }; }
          else { state = payload.state; revision++; writes++; body = { revision, state: structuredClone(state), conflict: false }; }
        } catch { status = 400; body = { error: 'invalid_sync_payload' }; }
      } else if (path.endsWith('/logout')) { loggedIn = false; body = { ok: true }; }
      else { status = 501; body = { error: 'native_feature_unavailable' }; }
      options.success({ statusCode: status, data: body });
    }, 0);
    return { abort() { aborted = true; options.fail({ errMsg: 'fixture abort' }); } };
  }
  async function exercise(window, document) {
    const click = node => {
      assert.ok(node, 'Original source element exists');
      node.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true }));
    };
    const nav = label => [...document.querySelectorAll('.mobile-nav button')].find(node => node.textContent.trim() === label);
    click(nav('我的')); await wait(200);
    click(document.querySelector('.account-center > header button')); await wait(200);
    const form = document.querySelector('.credential-gateway form'); assert.ok(form, 'Original password form is open');
    const inputs = [...form.querySelectorAll('input')];
    const identifier = inputs.find(node => node.getAttribute('type') !== 'password');
    const password = inputs.find(node => node.getAttribute('type') === 'password');
    assert.ok(identifier && password, 'Original credential inputs exist');
    for (const [node, value] of [[identifier, user.username], [password, 'fixture-only-password']]) {
      node.setAttribute('value', value);
      node.dispatchEvent(new window.Event('input', { bubbles: true }));
      await wait(50);
    }
    click(form.querySelector('.credential-submit')); await wait(900);
    assert.ok(loggedIn, 'Original password form submitted native login');
    assert.ok(document.querySelector('.account-authenticated'), 'Original account UI became authenticated');
    assert.ok(document.body.textContent.includes(user.displayName));
    assert.ok(document.body.textContent.includes('云端已同步'), 'Original UI completed the cloud read');
    assert.ok(!document.body.textContent.includes(bearer));
    assert.equal(writes, 0, 'Missing account cache cannot clear the cloud snapshot');
    click(nav('我的课表')); await wait(400);
    const add = [...document.querySelectorAll('.finder-pool .quick-add')].find(node => node.textContent.trim() === '＋');
    assert.ok(add, 'Original course finder exposes a real teaching-section add action');
    click(add); await wait(1600);
    assert.ok(writes > 0, 'Original UI edit used native save');
    assert.ok(state.plans[0].scheduleIds.length > 0, 'Actual public teaching section IDs reached the validated payload');
    click(nav('我的')); await wait(200);
    const toggle = document.querySelector('.account-center > header button');
    if (toggle?.getAttribute('aria-expanded') !== 'true') { click(toggle); await wait(100); }
    const logout = [...document.querySelectorAll('.account-actions button')].find(node => node.textContent.trim() === '退出登录');
    click(logout); await wait(400);
    assert.equal(loggedIn, false); assert.ok(document.querySelector('.account-anonymous'));
    assert.equal(document.body.textContent.includes(user.displayName), false, 'Logout hides the previous owner');
    records.account = { environment: 'synthetic native HTTP fixture + actual compiled original React UI + real sync payload validator',
      login: true, cloudRead: true, writes, savedMeetingIds: [...state.plans[0].scheduleIds], revision, logout: true, tokenInDom: false };
  }
  return { handle, exercise };
}
module.exports = { createAccountFixture };

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createFlowManager } = require('../src/lib/flow.js');
const { createIdentityClient } = require('../src/lib/identity.js');
const source = fs.readFileSync(new URL('../src/pages/bridge/index.js', import.meta.url), 'utf8');
const FLOW = 'f'.repeat(43), SECRET = 's'.repeat(43), CHALLENGE = 'c'.repeat(43), TOKEN = 't'.repeat(43), DEVICE = 'd'.repeat(43);
const OWNER = '11111111-1111-4111-8111-111111111111';
const publicUser = { id: OWNER, username: 'existing-student', displayName: 'momo' };
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; }
function session() { return { authenticated: true, linked: true, user: publicUser,
  session: { accessToken: TOKEN, expiresAt: new Date(Date.now() + 3600000).toISOString() }, deviceToken: DEVICE }; }

async function environment(options = {}) {
  let now = Date.now(), page, stack = [], factoryCount = 0, wxCount = 0;
  const methods = [], requests = [], navigation = [], patches = [], wxRequests = [];
  const flow = createFlowManager(async (path, init) => {
    requests.push({ path, init });
    return { flowToken: FLOW, approvalSecret: SECRET, expiresAt: new Date(now + 60000).toISOString(),
      connectUrl: '/api/auth/webview/connect?flow=' + FLOW };
  }, () => now);
  if (options.prepare !== false) await flow.prepare();
  const parent = options.parent === null ? null : { route: options.parentRoute || 'pages/site/index', bridgeFlow: flow };
  let visibleUser = null, disposed = false;
  const handlers = options.handlers || {};
  const apiRequest = async (path, init) => {
    requests.push({ path, init: structuredClone(init) });
    if (options.request) return options.request(path, init);
    return path.endsWith('/approve') ? { approved: true } : path.endsWith('/logout') ? { ok: true } : session();
  };
  const fakeFactory = ({ wxLogin }) => {
    factoryCount++;
    return {
      current: () => disposed || !visibleUser ? null : { user: { ...visibleUser }, expiresAt: new Date(now + 60000).toISOString(), wechatLinked: true },
      async wechat() {
        methods.push({ name: 'wechat' }); await wxLogin();
        const result = handlers.wechat ? await handlers.wechat(methods.filter(call => call.name === 'wechat').length) : { authenticated: true, linked: true };
        if (!result.needsBinding) visibleUser = publicUser;
        return result;
      },
      async passwordLogin(identifier, password) {
        methods.push({ name: 'passwordLogin', identifier, password });
        if (handlers.passwordLogin) await handlers.passwordLogin(); visibleUser = publicUser;
      },
      async bind(password) { methods.push({ name: 'bind', password }); if (handlers.bind) await handlers.bind(); visibleUser = publicUser; },
      async approveFlow(value) { methods.push({ name: 'approveFlow', value }); return handlers.approveFlow ? handlers.approveFlow() : { approved: true }; },
      dispose() { methods.push({ name: 'dispose' }); disposed = true; visibleUser = null; },
    };
  };
  vm.runInNewContext(source, {
    getCurrentPages: () => stack,
    wx: {
      login(value) { wxCount++; wxRequests.push(value); value.success({ code: 'synthetic-wx-code' }); },
      navigateBack(value) { navigation.push(structuredClone(value)); },
    },
    require(name) { return name.endsWith('/api') ? { request: apiRequest } : {
      createIdentityClient: options.actualIdentity ? value => { factoryCount++; return createIdentityClient(value); } : fakeFactory,
    }; },
    Page(value) { page = value; },
  });
  page.data = structuredClone(page.data);
  page.setData = patch => { patches.push(structuredClone(patch)); Object.assign(page.data, patch); };
  stack = parent ? [parent, page] : [page];
  return { page, parent, flow, methods, requests, navigation, patches, wxRequests,
    open: (query = { flow: FLOW, challenge: CHALLENGE }) => page.onLoad(query),
    expire: () => { now += 61000; },
    setStack: value => { stack = value; },
    wxCount: () => wxCount, factoryCount: () => factoryCount };
}

test('直接打开批准页不能建立活动flow或调用微信登录', async () => {
  const e = await environment({ parent: null, prepare: false }); e.open(); await flush();
  assert.equal(e.factoryCount(), 0); assert.equal(e.wxCount(), 0); assert.equal(e.requests.length, 0);
  assert.equal(e.navigation.length, 0); assert.ok(e.page.data.error);
  assert.throws(() => e.flow.claim(FLOW, CHALLENGE));
});

test('错误父页、未准备flow、其他flow和过期flow均在wx.login前拒绝', async () => {
  const cases = [
    { options: { parentRoute: 'pages/other/index' } },
    { options: { prepare: false } },
    { options: {}, query: { flow: 'x'.repeat(43), challenge: CHALLENGE } },
    { options: {}, expire: true },
  ];
  for (const scenario of cases) {
    const e = await environment(scenario.options); if (scenario.expire) e.expire();
    e.open(scenario.query); await flush();
    assert.equal(e.factoryCount(), 0); assert.equal(e.wxCount(), 0); assert.equal(e.navigation.length, 0);
    assert.ok(e.page.data.error);
  }
});

test('正确父页和锁定challenge才调用wx.login，批准后返回原网站页面', async () => {
  const e = await environment(); e.flow.claim(FLOW, CHALLENGE);
  e.open({ flow: FLOW, challenge: 'x'.repeat(43) }); await flush();
  assert.equal(e.wxCount(), 0); assert.equal(e.factoryCount(), 0);
  const valid = await environment(); valid.open(); await flush();
  assert.equal(valid.wxCount(), 1); assert.equal(valid.factoryCount(), 1);
  assert.deepEqual(valid.methods.map(call => call.name), ['wechat', 'approveFlow']);
  assert.deepEqual(valid.methods[1].value, { flowToken: FLOW, approvalSecret: SECRET, challengeToken: CHALLENGE });
  assert.deepEqual(valid.navigation, [{ delta: 1 }]);
});

test('微信未绑定时必须先密码登录，再取已认证挑战并明确绑定', async () => {
  const e = await environment({ handlers: { wechat: async turn => ({ authenticated: false, needsBinding: true, requiresLogin: turn === 1 }) } });
  e.open(); await flush(); assert.equal(e.page.data.requiresLogin, true); assert.equal(e.page.data.bindingPrompt, false);
  e.page.setData({ identifier: ' existing-student ', password: 'SyntheticPassword!' });
  await e.page.login();
  assert.deepEqual(e.methods.map(call => call.name), ['wechat', 'passwordLogin', 'wechat']);
  assert.equal(e.methods[1].identifier, 'existing-student'); assert.equal(e.page.data.password, '');
  assert.equal(e.page.data.requiresLogin, false); assert.equal(e.page.data.bindingPrompt, true);
  e.page.setData({ password: 'SyntheticPassword!' }); await e.page.bind();
  assert.deepEqual(e.methods.map(call => call.name), ['wechat', 'passwordLogin', 'wechat', 'bind', 'approveFlow']);
  assert.equal(e.page.data.password, ''); assert.deepEqual(e.navigation, [{ delta: 1 }]);
});

test('busy期间重复点击微信、密码或绑定不重复提交', async () => {
  const hold = deferred(), e = await environment({ handlers: { wechat: () => hold.promise } });
  e.open(); await flush(); assert.equal(e.page.data.busy, true);
  await Promise.all([e.page.wechat(), e.page.login(), e.page.bind()]);
  assert.equal(e.wxCount(), 1); assert.deepEqual(e.methods.map(call => call.name), ['wechat']);
  hold.resolve({ authenticated: false, needsBinding: true, requiresLogin: true }); await flush();
  assert.equal(e.page.data.busy, false); assert.equal(e.navigation.length, 0);
});

test('用户返回并卸载后，迟到微信结果不批准、不导航、不恢复页面数据', async () => {
  const hold = deferred(), e = await environment({ handlers: { wechat: () => hold.promise } });
  e.open(); await flush(); e.page.back(); e.page.onUnload(); const afterUnload = e.patches.length;
  hold.resolve({ authenticated: true, linked: true }); await flush();
  assert.deepEqual(e.methods.map(call => call.name), ['wechat', 'dispose']);
  assert.deepEqual(e.navigation, [{ delta: 1 }]); assert.equal(e.patches.length, afterUnload);
  assert.equal(e.page.data.user, null); assert.equal(e.page.data.password, '');
});

test('密码登录等待时卸载，迟到结果不继续第二次微信认证', async () => {
  const hold = deferred(), e = await environment({ handlers: {
    wechat: async () => ({ authenticated: false, needsBinding: true, requiresLogin: true }),
    passwordLogin: () => hold.promise,
  } });
  e.open(); await flush(); e.page.setData({ identifier: 'student-a', password: 'SyntheticPassword!' });
  const pending = e.page.login(); await flush(); e.page.onUnload(); hold.resolve(); await pending;
  assert.deepEqual(e.methods.map(call => call.name), ['wechat', 'passwordLogin', 'dispose']);
  assert.equal(e.navigation.length, 0); assert.equal(e.page.data.password, '');
});

test('绑定等待时卸载，迟到成功不能批准网站', async () => {
  const hold = deferred(), e = await environment({ handlers: {
    wechat: async () => ({ authenticated: false, needsBinding: true, requiresLogin: false }), bind: () => hold.promise,
  } });
  e.open(); await flush(); e.page.setData({ password: 'SyntheticPassword!' });
  const pending = e.page.bind(); await flush(); e.page.onUnload(); hold.resolve(); await pending;
  assert.deepEqual(e.methods.map(call => call.name), ['wechat', 'bind', 'dispose']); assert.equal(e.navigation.length, 0);
});

test('身份等待期间父flow被清除、过期或页面栈变化，不执行批准', async () => {
  for (const invalidate of [e => e.flow.clear(), e => e.expire(), e => e.setStack([e.parent, e.page, { route: 'pages/other/index' }])]) {
    const hold = deferred(), e = await environment({ handlers: { wechat: () => hold.promise } });
    e.open(); await flush(); invalidate(e); hold.resolve({ authenticated: true, linked: true }); await flush();
    assert.equal(e.methods.some(call => call.name === 'approveFlow'), false); assert.equal(e.navigation.length, 0);
  }
});

test('批准等待期间卸载后不再次navigateBack', async () => {
  const hold = deferred(), e = await environment({ handlers: { approveFlow: () => hold.promise } });
  e.open(); await flush(); assert.equal(e.methods.at(-1).name, 'approveFlow'); e.page.onUnload();
  hold.resolve({ approved: true }); await flush(); assert.equal(e.navigation.length, 0);
});

test('原生页面与实际identity合约一致，令牌不进入URL或setData', async () => {
  const e = await environment({ actualIdentity: true }); e.open(); await flush();
  assert.equal(e.wxCount(), 1); assert.deepEqual(e.navigation, [{ delta: 1 }]);
  const approval = e.requests.find(call => call.path.endsWith('/approve'));
  assert.equal(approval.init.token, TOKEN); assert.equal(approval.init.data.expectedOwner, OWNER);
  assert.deepEqual(approval.init.data, { flowToken: FLOW, approvalSecret: SECRET, challengeToken: CHALLENGE, expectedOwner: OWNER });
  assert.ok(!JSON.stringify(e.patches).includes(TOKEN)); assert.ok(!JSON.stringify(e.patches).includes(SECRET));
  assert.ok(!JSON.stringify(e.navigation).includes(TOKEN)); assert.ok(!JSON.stringify(e.navigation).includes(SECRET));
  assert.equal(e.page.data.user.id, OWNER);
  e.page.onUnload(); await flush();
  assert.equal(e.requests.some(call => call.path.endsWith('/logout')), false);
});

test('实际identity完整绑定链路仍保持网站UUID，密码重验后才批准', async () => {
  const binding = loggedIn => ({ authenticated: false, needsBinding: true, binding: {
    challengeToken: 'h'.repeat(43), expiresAt: new Date(Date.now() + 300000).toISOString(), requiresAuthenticatedExchange: !loggedIn,
  } });
  const e = await environment({ actualIdentity: true, request: (path, init) => {
    if (path.endsWith('/wechat')) return binding(Boolean(init.token));
    if (path.endsWith('/login')) return session();
    if (path.endsWith('/bind')) return { authenticated: true, linked: true, user: publicUser,
      session: { expiresAt: new Date(Date.now() + 3600000).toISOString() } };
    return path.endsWith('/approve') ? { approved: true } : { ok: true };
  } });
  e.open(); await flush(); assert.equal(e.page.data.requiresLogin, true);
  e.page.setData({ identifier: 'existing-student', password: 'SyntheticPassword!' }); await e.page.login();
  assert.equal(e.wxCount(), 2); assert.equal(e.page.data.bindingPrompt, true); assert.equal(e.navigation.length, 0);
  assert.equal(e.requests.some(call => call.path.endsWith('/approve')), false);
  e.page.setData({ password: 'SyntheticPassword!' }); await e.page.bind();
  const bind = e.requests.find(call => call.path.endsWith('/bind'));
  assert.deepEqual(bind.init.data, { challengeToken: 'h'.repeat(43), expectedOwner: OWNER, password: 'SyntheticPassword!' });
  assert.equal(e.requests.find(call => call.path.endsWith('/approve')).init.data.expectedOwner, OWNER);
  assert.equal(e.page.data.password, ''); assert.deepEqual(e.navigation, [{ delta: 1 }]);
  assert.ok(!JSON.stringify(e.patches).includes(TOKEN)); assert.ok(!JSON.stringify(e.patches).includes(SECRET));
});

test('实际identity的迟到新会话被注销，控制器不会批准或导航', async () => {
  const hold = deferred(), requested = deferred();
  const e = await environment({ actualIdentity: true, request: (path) => {
    if (path.endsWith('/wechat')) { requested.resolve(); return hold.promise; }
    return { ok: true };
  } });
  e.open(); await requested.promise; e.page.onUnload(); hold.resolve(session()); await flush();
  assert.equal(e.requests.some(call => call.path.endsWith('/approve')), false);
  assert.equal(e.requests.some(call => call.path.endsWith('/logout') && call.init.token === TOKEN), true);
  assert.equal(e.navigation.length, 0); assert.equal(e.page.data.user, null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createIdentityClient } = require('../src/lib/identity.js');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'a'.repeat(43), TOKEN_B = 'b'.repeat(43), DEVICE = 'd'.repeat(43), CHALLENGE = 'c'.repeat(43);
const FLOW = { flowToken: 'f'.repeat(43), approvalSecret: 's'.repeat(43), challengeToken: 'h'.repeat(43) };
const expires = () => new Date(Date.now() + 3600000).toISOString();
const user = (id = A) => ({ id, username: id === A ? 'student-a' : 'student-b', displayName: 'momo', accountName: 'momo', nameMode: 'momo' });
const accepted = (id = A, token = TOKEN) => ({ authenticated: true, linked: true, wechatLinked: true, user: user(id),
  session: { accessToken: token, expiresAt: expires() }, deviceToken: DEVICE });
const linkedExisting = (id = A) => ({ authenticated: true, linked: true, user: user(id), session: { expiresAt: expires() } });
const needsBinding = (loggedIn = false) => ({ authenticated: false, needsBinding: true,
  binding: { challengeToken: CHALLENGE, expiresAt: new Date(Date.now() + 300000).toISOString(), requiresAuthenticatedExchange: !loggedIn } });
const rejected = (code, status = 401) => Object.assign(new Error('PRIVATE upstream server response'), { code, status });
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const settle = () => new Promise(resolve => setImmediate(resolve));
function environment() {
  const calls = [];
  let handler = path => path.endsWith('/wechat') ? accepted() : path.endsWith('/login') ? accepted() : path.endsWith('/bind') ? linkedExisting() : { approved: true };
  let login = async () => 'synthetic-wx-code';
  const client = createIdentityClient({
    request: async (path, options) => { calls.push({ path, options: structuredClone(options) }); return path.endsWith('/logout') ? { ok: true } : handler(path, options); },
    wxLogin: () => login(),
  });
  return { client, calls, respond: value => { handler = value; }, wxLogin: value => { login = value; } };
}

test('微信登录只公开投影身份，不导出凭据或持久化适配器', async () => {
  const e = environment();
  e.respond(() => ({ ...accepted(), user: { ...user(), accessToken: 'unexpected-field' } }));
  assert.equal(e.client.current(), null);
  assert.deepEqual(await e.client.wechat(), { authenticated: true, linked: true });
  assert.deepEqual(Object.keys(e.client), ['current', 'wechat', 'passwordLogin', 'bind', 'approveFlow', 'dispose']);
  const state = e.client.current();
  assert.deepEqual(Object.keys(state), ['user', 'expiresAt', 'wechatLinked']);
  assert.equal(state.user.id, A); assert.equal(state.wechatLinked, true);
  assert.ok(!JSON.stringify(state).includes(TOKEN)); assert.equal(state.user.accessToken, undefined);
  state.user.username = 'modified-outside'; assert.equal(e.client.current().user.username, 'student-a');
  assert.deepEqual(e.calls[0].options.data, { code: 'synthetic-wx-code' });
});

test('未绑定微信先登录已有账号，重新取挑战并明确密码重验后才允许批准网页', async () => {
  const e = environment(); let login = false, wrongPassword = true;
  e.respond((path, options) => {
    if (path.endsWith('/wechat')) return needsBinding(Boolean(options.token));
    if (path.endsWith('/login')) { login = true; return accepted(); }
    if (path.endsWith('/bind')) { if (wrongPassword) throw rejected('invalid_binding_credentials'); return linkedExisting(); }
    return { approved: true, user: { id: A }, private: TOKEN };
  });
  assert.equal((await e.client.wechat()).requiresLogin, true);
  assert.equal(e.client.current(), null);
  await assert.rejects(e.client.bind('SyntheticPassword!'), { code: 'binding_challenge_expired' });
  await e.client.passwordLogin(' student-a ', 'SyntheticPassword!'); assert.equal(login, true);
  assert.equal(e.client.current().wechatLinked, false);
  await assert.rejects(e.client.approveFlow(FLOW), { code: 'wechat_required' });
  const pending = await e.client.wechat(); assert.equal(pending.requiresLogin, false);
  await assert.rejects(e.client.bind('wrong'), error => error.code === 'invalid_binding_credentials' && !error.message.includes('PRIVATE'));
  wrongPassword = false;
  await e.client.bind('SyntheticPassword!');
  assert.equal(e.client.current().wechatLinked, true);
  const binds = e.calls.filter(call => call.path.endsWith('/bind'));
  assert.deepEqual(binds[1].options, { method: 'POST', token: TOKEN,
    data: { challengeToken: CHALLENGE, expectedOwner: A, password: 'SyntheticPassword!' } });
  assert.deepEqual(await e.client.approveFlow(FLOW), { approved: true });
  assert.deepEqual(e.calls.at(-1), { path: '/api/auth/miniprogram/webview/approve', options: { method: 'POST', token: TOKEN,
    data: { ...FLOW, expectedOwner: A } } });
  assert.ok(!JSON.stringify(e.client.current()).includes('SyntheticPassword!'));
});

test('已有密码会话验证其同一微信时保留UUID且无需重新产生原生令牌', async () => {
  const e = environment(); await e.client.passwordLogin('student-a', 'pw');
  e.respond(() => linkedExisting()); await e.client.wechat();
  assert.equal(e.client.current().user.id, A); assert.equal(e.client.current().wechatLinked, true);
  assert.equal(e.calls.at(-1).options.token, TOKEN);
});

test('微信返回其他账号不能覆盖已有账号，意外签发的令牌会撤销', async () => {
  const e = environment(); await e.client.passwordLogin('student-a', 'pw');
  e.respond(() => accepted(B, TOKEN_B));
  await assert.rejects(e.client.wechat(), { code: 'account_changed' }); await settle();
  assert.equal(e.client.current().user.id, A); assert.equal(e.client.current().wechatLinked, false);
  assert.ok(e.calls.some(call => call.path.endsWith('/logout') && call.options.token === TOKEN_B));
});

test('切号先清除旧身份，后到的旧密码登录会撤销且不覆盖较新账号', async () => {
  const e = environment(), first = deferred();
  e.respond((_path, options) => options.data.identifier === 'student-a' ? first.promise : accepted(B, TOKEN_B));
  const late = e.client.passwordLogin('student-a', 'pw');
  const lateCheck = assert.rejects(late, { code: 'operation_changed' });
  await e.client.passwordLogin('student-b', 'pw'); first.resolve(accepted());
  await lateCheck; await settle();
  assert.equal(e.client.current().user.id, B);
  assert.ok(e.calls.some(call => call.path.endsWith('/logout') && call.options.token === TOKEN));
});

test('密码切号失败仍清除旧身份，不自动恢复旧会话', async () => {
  const e = environment(); await e.client.wechat();
  e.respond(() => { throw rejected('invalid_credentials'); });
  await assert.rejects(e.client.passwordLogin('student-b', 'bad'), { code: 'invalid_credentials' }); await settle();
  assert.equal(e.client.current(), null);
  assert.ok(e.calls.some(call => call.path.endsWith('/logout') && call.options.token === TOKEN));
});

test('关闭页面后迟到微信登录不能恢复身份，并撤销该新会话', async () => {
  const e = environment(), response = deferred(), requested = deferred();
  e.respond(() => { requested.resolve(); return response.promise; });
  const pending = e.client.wechat(), checked = assert.rejects(pending, { code: 'client_disposed' });
  await requested.promise; e.client.dispose(); response.resolve(accepted()); await checked; await settle();
  assert.equal(e.client.current(), null);
  assert.ok(e.calls.some(call => call.path.endsWith('/logout') && call.options.token === TOKEN));
});

test('关闭页面时微信code尚未返回，则不再发起身份请求', async () => {
  const e = environment(), code = deferred(); e.wxLogin(() => code.promise);
  const pending = e.client.wechat(), checked = assert.rejects(pending, { code: 'client_disposed' });
  e.client.dispose(); code.resolve('late-wx-code'); await checked; assert.equal(e.calls.length, 0);
});

test('dispose只撤销一次，无法再登录或批准，错误不包含上游文本', async () => {
  const e = environment(); await e.client.wechat(); e.client.dispose(); e.client.dispose(); await settle();
  assert.equal(e.calls.filter(call => call.path.endsWith('/logout')).length, 1);
  await assert.rejects(e.client.wechat(), { code: 'client_disposed' });
  await assert.rejects(e.client.passwordLogin('student-a', 'pw'), { code: 'client_disposed' });
  await assert.rejects(e.client.approveFlow(FLOW), { code: 'client_disposed' });
  assert.equal(e.client.current(), null);
});

test('已批准返回网站时清空内存但保留服务器会话供网页完成一次消费', async () => {
  const e = environment(); await e.client.wechat(); await e.client.approveFlow(FLOW);
  e.client.dispose(); await settle();
  assert.equal(e.client.current(), null);
  assert.equal(e.calls.filter(call => call.path.endsWith('/logout')).length, 0);
  assert.equal(e.calls.filter(call => call.path.endsWith('/approve')).length, 1);
});

test('真实会话过期清除身份和绑定挑战', async t => {
  const e = environment(); await e.client.passwordLogin('student-a', 'pw');
  e.respond(() => needsBinding(true)); await e.client.wechat();
  const afterExpiry = Date.parse(e.client.current().expiresAt) + 1;
  t.mock.method(Date, 'now', () => afterExpiry);
  assert.equal(e.client.current(), null);
  await assert.rejects(e.client.bind('pw'), { code: 'binding_challenge_expired' });
  await assert.rejects(e.client.approveFlow(FLOW), { code: 'wechat_required' });
});

test('code失效保留有效账号，服务器会话撤销则清除身份', async () => {
  const e = environment(); await e.client.passwordLogin('student-a', 'pw');
  e.respond(() => { throw rejected('wechat_login_failed'); });
  await assert.rejects(e.client.wechat(), { code: 'wechat_login_failed' }); assert.equal(e.client.current().user.id, A);
  e.respond(() => { throw rejected('authentication_required'); });
  await assert.rejects(e.client.wechat(), { code: 'authentication_required' }); assert.equal(e.client.current(), null);
});

test('绑定挑战过期或取消后的重试不再次消费旧挑战', async () => {
  const e = environment(); await e.client.passwordLogin('student-a', 'pw');
  e.respond(() => needsBinding(true)); await e.client.wechat();
  e.respond(() => { throw rejected('binding_challenge_expired', 409); });
  await assert.rejects(e.client.bind('pw'), { code: 'binding_challenge_expired' }); const count = e.calls.length;
  await assert.rejects(e.client.bind('pw'), { code: 'binding_challenge_expired' }); assert.equal(e.calls.length, count);
});

test('批准必须使用固定端点与内存令牌，拒绝无效flow或非批准响应', async () => {
  const e = environment(); await e.client.wechat(); const count = e.calls.length;
  await assert.rejects(e.client.approveFlow({ ...FLOW, flowToken: 'https://untrusted.invalid/' }), { code: 'invalid_flow' });
  assert.equal(e.calls.length, count);
  e.respond(() => ({ ok: true, detail: 'PRIVATE upstream response' }));
  await assert.rejects(e.client.approveFlow(FLOW), { code: 'approval_failed' });
});

test('批准等待期间切号不能把旧批准结果当成新身份成功', async () => {
  const e = environment(), approved = deferred(); await e.client.wechat();
  e.respond(path => path.endsWith('/approve') ? approved.promise : accepted(B, TOKEN_B));
  const pending = e.client.approveFlow(FLOW), checked = assert.rejects(pending, { code: 'operation_changed' });
  await e.client.passwordLogin('student-b', 'pw'); approved.resolve({ approved: true }); await checked;
  assert.equal(e.client.current().user.id, B); assert.equal(e.client.current().wechatLinked, false);
});

test('未知服务错误和微信错误使用固定文案，不输出服务器detail或code', async () => {
  const e = environment(); e.respond(() => { throw rejected('PRIVATE-secret-code', 500); });
  await assert.rejects(e.client.wechat(), error => error.code === 'request_failed' && !error.message.includes('PRIVATE'));
  e.wxLogin(() => { throw new Error('PRIVATE WeChat response'); });
  await assert.rejects(e.client.wechat(), error => error.code === 'wechat_login_failed' && !error.message.includes('PRIVATE'));
});

test('异常会话不公开身份并尽力撤销有效格式的签发令牌', async () => {
  const e = environment(); e.respond(() => ({ ...accepted(), session: { accessToken: TOKEN, expiresAt: 'invalid' } }));
  await assert.rejects(e.client.wechat(), { code: 'invalid_session' }); await settle();
  assert.equal(e.client.current(), null); assert.ok(e.calls.some(call => call.path.endsWith('/logout')));
});

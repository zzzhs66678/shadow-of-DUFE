'use strict';

// Native credentials stay in this closure. The website completes its own
// Cookie/CSRF exchange; neither a page model nor a URL receives this token.
const PREFIX = '/api/auth/miniprogram';
const OPAQUE = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MESSAGES = Object.freeze({
  client_disposed: '登录页面已关闭，请重新打开。',
  operation_changed: '登录操作已变化，请重新验证微信。',
  authentication_required: '登录已过期，请重新验证微信。',
  invalid_credentials: '账号或密码不正确，请重试。',
  invalid_binding_credentials: '密码不正确，请重新输入后确认绑定。',
  binding_challenge_expired: '绑定验证已过期，请重新验证微信。',
  account_changed: '账号已变化，请重新验证微信。',
  wechat_account_conflict: '微信与账号已有其他绑定，请使用原来的登录方式。',
  wechat_login_failed: '微信验证未完成，请重新验证微信。',
  wechat_login_unavailable: '微信登录暂未开放，请稍后重试。',
  wechat_required: '请先验证已绑定的微信，再继续网站登录。',
  invalid_login_input: '请输入账号和密码。',
  invalid_binding_input: '请输入当前网站密码确认绑定。',
  invalid_session: '登录信息无法确认，请重新验证微信。',
  invalid_flow: '网站登录验证无效，请返回网站重新发起。',
  approval_failed: '网站登录未完成，请返回网站重试。',
  rate_limited: '操作太频繁，请稍后重试。',
  service_unavailable: '服务暂时不可用，请稍后重试。',
  request_failed: '连接失败，请检查网络后重试。',
});

function failure(code, status) {
  const error = new Error(MESSAGES[code] || MESSAGES.request_failed);
  error.code = Object.prototype.hasOwnProperty.call(MESSAGES, code) ? code : 'request_failed';
  if (Number.isInteger(status)) error.status = status;
  return error;
}
function publicError(error) {
  if (Object.prototype.hasOwnProperty.call(MESSAGES, error?.code)) return failure(error.code, error.status);
  if (error?.status === 429) return failure('rate_limited', 429);
  if (error?.status === 503) return failure('service_unavailable', 503);
  return failure('request_failed');
}
function future(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now(); }
function userView(value) {
  if (!value || !UUID.test(value.id || '') || typeof value.username !== 'string' || !value.username) return null;
  const result = { id: value.id, username: value.username };
  for (const key of ['displayName', 'accountName', 'nameMode', 'nameModeAvailableAt']) {
    if (typeof value[key] === 'string' || value[key] === null) result[key] = value[key];
  }
  return result;
}

function createIdentityClient({ request, wxLogin }) {
  if (typeof request !== 'function' || typeof wxLogin !== 'function') throw new TypeError('Identity adapters are required.');
  let session = null, pending = null, generation = 0, disposed = false, handedOffToken = null;

  function retire(token) {
    if (typeof token !== 'string' || !OPAQUE.test(token)) return;
    // Best effort revocation must never resurrect a local identity or disclose
    // an upstream error if the page has already closed.
    Promise.resolve().then(() => request(PREFIX + '/logout', { method: 'POST', token, data: {} })).catch(() => {});
  }
  function retireResult(result) {
    const token = result?.session?.accessToken;
    if (token !== session?.token) retire(token);
  }
  function live() {
    if (disposed) throw failure('client_disposed');
    if (session && !future(session.expiresAt)) { session = null; pending = null; handedOffToken = null; generation++; }
  }
  function current() {
    if (disposed) return null;
    live();
    return session ? { user: { ...session.user }, expiresAt: session.expiresAt, wechatLinked: session.wechatLinked === true } : null;
  }
  function same(turn, owner) {
    live();
    if (generation !== turn || (session?.user.id || null) !== owner) throw failure('operation_changed');
  }
  function accept(result, linked) {
    const user = userView(result?.user), token = result?.session?.accessToken, device = result?.deviceToken;
    if (result?.authenticated !== true || !user || typeof token !== 'string' || !OPAQUE.test(token) ||
        typeof device !== 'string' || !OPAQUE.test(device) || !future(result?.session?.expiresAt)) {
      retireResult(result);
      throw failure('invalid_session');
    }
    session = { user, token, device, expiresAt: result.session.expiresAt, wechatLinked: linked === true };
    pending = null; handedOffToken = null;
    return current();
  }
  function rejected(error, turn) {
    if (error?.code === 'authentication_required' && generation === turn && !disposed) {
      const old = session; session = null; pending = null; handedOffToken = null; generation++; retire(old?.token);
    }
    return publicError(error);
  }

  async function passwordLogin(identifier, password) {
    live();
    if (typeof identifier !== 'string' || !identifier.trim() || identifier.length > 254 ||
        typeof password !== 'string' || !password || password.length > 256) throw failure('invalid_login_input');
    const old = session, turn = ++generation;
    session = null; pending = null; handedOffToken = null; retire(old?.token);
    let result;
    try {
      result = await request(PREFIX + '/login', { method: 'POST', device: old?.device, data: { identifier: identifier.trim(), password } });
      try { same(turn, null); } catch (error) { retireResult(result); throw error; }
      return accept(result, false);
    } catch (error) { throw rejected(error, turn); }
  }

  async function wechat() {
    live();
    const old = session, owner = old?.user.id || null, turn = ++generation;
    pending = null;
    let result;
    try {
      let code;
      try { code = await wxLogin(); } catch { throw failure('wechat_login_failed'); }
      same(turn, owner);
      if (typeof code !== 'string' || !code || code.length > 2048) throw failure('wechat_login_failed');
      result = await request(PREFIX + '/wechat', { method: 'POST', token: old?.token, device: old?.device, data: { code } });
      try { same(turn, owner); } catch (error) { retireResult(result); throw error; }
      if (result?.authenticated === true) {
        if (!old) { accept(result, true); return { authenticated: true, linked: true }; }
        const user = userView(result.user);
        if (!user || user.id !== owner || result.linked !== true || !future(result.session?.expiresAt) || result.session?.accessToken) {
          retireResult(result); throw failure('account_changed');
        }
        session.user = user; session.expiresAt = result.session.expiresAt; session.wechatLinked = true;
        return { authenticated: true, linked: true };
      }
      const binding = result?.binding;
      if (result?.authenticated !== false || result.needsBinding !== true || typeof binding?.challengeToken !== 'string' ||
          !OPAQUE.test(binding.challengeToken) || !future(binding.expiresAt) || Date.parse(binding.expiresAt) > Date.now() + 10 * 60000 ||
          binding.requiresAuthenticatedExchange !== !old) throw failure('invalid_session');
      if (old) pending = { token: binding.challengeToken, owner, expiresAt: binding.expiresAt, generation: turn };
      return { authenticated: false, needsBinding: true, requiresLogin: !old, expiresAt: binding.expiresAt };
    } catch (error) { throw rejected(error, turn); }
  }

  async function bind(password) {
    live();
    const challenge = pending, old = session;
    if (!challenge || !old || challenge.owner !== old.user.id || challenge.generation !== generation || !future(challenge.expiresAt)) {
      pending = null; throw failure('binding_challenge_expired');
    }
    if (typeof password !== 'string' || !password || password.length > 256) throw failure('invalid_binding_input');
    const turn = ++generation;
    pending = null;
    try {
      const result = await request(PREFIX + '/wechat/bind', { method: 'POST', token: old.token,
        data: { challengeToken: challenge.token, expectedOwner: challenge.owner, password } });
      same(turn, challenge.owner);
      const user = userView(result?.user);
      if (result?.authenticated !== true || result.linked !== true || !user || user.id !== challenge.owner || !future(result.session?.expiresAt)) {
        throw failure('account_changed');
      }
      session.user = user; session.expiresAt = result.session.expiresAt; session.wechatLinked = true;
      return current();
    } catch (error) {
      if (generation === turn && !disposed && error?.code === 'invalid_binding_credentials' && future(challenge.expiresAt)) {
        pending = { ...challenge, generation: turn };
      }
      throw rejected(error, turn);
    }
  }

  async function approveFlow(flow) {
    live();
    if (!session || !session.wechatLinked) throw failure('wechat_required');
    const { flowToken, approvalSecret, challengeToken } = flow || {};
    if (![flowToken, approvalSecret, challengeToken].every(value => typeof value === 'string' && OPAQUE.test(value))) throw failure('invalid_flow');
    const old = session, turn = generation;
    try {
      const result = await request(PREFIX + '/webview/approve', { method: 'POST', token: old.token,
        data: { flowToken, approvalSecret, challengeToken, expectedOwner: old.user.id } });
      same(turn, old.user.id);
      if (result?.approved !== true) throw failure('approval_failed');
      handedOffToken = old.token;
      return { approved: true };
    } catch (error) { throw rejected(error, turn); }
  }

  function dispose() {
    if (disposed) return;
    disposed = true; generation++;
    const old = session, handedOff = handedOffToken;
    session = null; pending = null; handedOffToken = null;
    // The browser's one-time consume transaction must still be able to verify
    // this session after navigateBack destroys the native approval page.
    if (old?.token !== handedOff) retire(old?.token);
  }

  return { current, wechat, passwordLogin, bind, approveFlow, dispose };
}

module.exports = { createIdentityClient };

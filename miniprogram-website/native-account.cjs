'use strict';

const BASE = 'https://dufesh.cn/api/auth/miniprogram';
const KEY = 'dufesh.source.account.v1';
const OPAQUE = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_FIELDS = ['id', 'username', 'displayName', 'accountName', 'nameMode', 'nameModeAvailableAt', 'nameModeChangedAt',
  'avatarUrl', 'email', 'emailVerified', 'schoolAccount', 'schoolAccountVerified', 'createdAt', 'lastLoginAt', 'status', 'role'];
const response = (status, body) => ({ status, ok: status >= 200 && status < 300,
  json: async () => body, text: async () => JSON.stringify(body) });
const failure = (name, message) => Object.assign(new Error(message), { name });
const projectUser = user => user && UUID.test(user.id || '')
  ? Object.fromEntries(USER_FIELDS.filter(key => Object.hasOwn(user, key)).map(key => [key, user[key]])) : null;

function createNativeAccountClient(window, wxApi) {
  let session = null, epoch = 0, disposed = false, pendingBinding = null, caps = null, wechatFlow = 0;
  const tasks = new Set();
  function notify() {
    if (!disposed) window.dispatchEvent(new window.Event('dufesh-native-auth-changed'));
  }
  function clear(announce = true) {
    epoch++; wechatFlow++; session = null; pendingBinding = null;
    for (const cancel of [...tasks]) cancel();
    let removed = true;
    try { wxApi.removeStorageSync(KEY); } catch { removed = false; }
    if (announce) notify();
    return removed;
  }
  function valid(value) {
    return value?.version === 1 && projectUser(value.user) && OPAQUE.test(value.token || '') && OPAQUE.test(value.device || '') &&
      Number.isFinite(Date.parse(value.expiresAt)) && Date.parse(value.expiresAt) > Date.now();
  }
  function current() {
    if (session && Date.parse(session.expiresAt) <= Date.now()) clear();
    return session;
  }
  // A resumed mini-program must revalidate its session and cloud revision. The
  // original account owner listens to this event and cancels earlier requests.
  function resume() { if (!disposed && current()) notify(); }
  wxApi.onAppShow?.(resume);
  try { const value = wxApi.getStorageSync(KEY); if (valid(value)) session = { ...value, user: projectUser(value.user) }; }
  catch { /* A missing local login is anonymous, not a server authentication. */ }

  function send(path, method = 'GET', data, { signal, actor = current(), turn = epoch, guard = true } = {}) {
    return new Promise((resolve, reject) => {
      if (disposed && !(path === 'logout' && guard === false) || signal?.aborted) { reject(failure('AbortError', 'The account request was cancelled.')); return; }
      let settled = false, task, abortPending = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true; clearTimeout(timer); tasks.delete(cancel); signal?.removeEventListener('abort', cancel); fn(value);
      };
      const cancel = () => {
        finish(reject, failure('AbortError', 'The account request was cancelled.'));
        abortPending = true; try { task?.abort(); } catch { /* Already cancelled. */ }
      };
      const timer = setTimeout(() => {
        finish(reject, failure('TimeoutError', '账号服务连接超时，请稍后重试。'));
        abortPending = true; try { task?.abort(); } catch { /* Already timed out. */ }
      }, 15000);
      tasks.add(cancel); signal?.addEventListener('abort', cancel, { once: true });
      const header = { Accept: 'application/json', ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}) };
      if (actor?.token) header.Authorization = `Bearer ${actor.token}`;
      if (actor?.device) header['X-Dufesh-Mini-Device'] = actor.device;
      try {
        task = wxApi.request({ url: `${BASE}/${path}`, method, header, data, timeout: 15000, dataType: 'json', enableCache: false,
          success(result) {
            const status = result.statusCode;
            if (!Number.isInteger(status) || status < 100 || status > 599) { finish(reject, new TypeError('账号服务响应无效。')); return; }
            let body;
            try { body = typeof result.data === 'string' ? JSON.parse(result.data) : result.data; }
            catch { finish(reject, new TypeError('账号服务响应无效。')); return; }
            if (settled || guard && (disposed || epoch !== turn || (actor?.token || null) !== (session?.token || null))) {
              if (['login', 'wechat'].includes(path) && OPAQUE.test(body?.session?.accessToken || '') && OPAQUE.test(body?.deviceToken || '')) {
                void retire({ token: body.session.accessToken, device: body.deviceToken });
              }
              if (!settled) cancel();
              return;
            }
            finish(resolve, { status, body });
          },
          fail() { finish(reject, new TypeError('账号服务暂时无法连接。')); },
        });
        if (abortPending) task?.abort();
      } catch { finish(reject, new TypeError('账号服务暂时无法连接。')); }
    });
  }
  async function retire(actor) {
    if (!actor?.token) return;
    try { await send('logout', 'POST', {}, { actor, guard: false }); } catch { /* Never restore local access after a failed remote revoke. */ }
  }
  async function capabilities(signal) {
    const result = await send('capabilities', 'GET', undefined, { signal });
    if (result.status !== 200 || !result.body || typeof result.body.passwordLogin !== 'boolean') throw new Error('账号能力暂时无法读取。');
    caps = result.body;
    return caps;
  }
  const loginView = capability => ({ credentialsAvailable: capability.passwordLogin === true && capability.profileDetails === true,
    wechatAvailable: capability.wechatLogin === true && capability.profileDetails === true,
    passwordResetAvailable: false, emailVerificationAvailable: false });
  function save(result, turn) {
    const next = { version: 1, user: projectUser(result.user), token: result.session?.accessToken,
      expiresAt: result.session?.expiresAt, device: result.deviceToken, wechatLinked: result.wechatLinked === true || result.linked === true };
    if (disposed || epoch !== turn) { void retire(next); throw failure('AbortError', '登录状态已变化，请重新登录。'); }
    if (!valid(next)) { void retire(next); throw new TypeError('登录信息无法确认，请重试。'); }
    try { wxApi.setStorageSync(KEY, next); }
    catch { void retire(next); throw new Error('登录状态无法保存，请检查微信存储空间。'); }
    epoch++; for (const cancel of [...tasks]) cancel();
    session = next; pendingBinding = null;
    notify();
  }
  async function sessionView(signal) {
    const available = await capabilities(signal);
    const actor = current();
    if (!actor) return response(200, { authenticated: false, user: null, login: loginView(available) });
    if (available.profileDetails !== true) return response(503, { error: 'native_account_upgrade_required' });
    const result = await send('session', 'GET', undefined, { signal, actor });
    if (result.status === 401) { clear(); return response(401, { error: 'authentication_required' }); }
    const user = projectUser(result.body?.user);
    if (result.status === 200 && (result.body?.authenticated !== true || !user || user.id !== actor.user.id)) {
      clear(); throw new Error('账号已变化，请重新登录。');
    }
    if (result.status === 200) {
      session.user = user;
      if (typeof result.body.wechatLinked === 'boolean') session.wechatLinked = result.body.wechatLinked;
      return response(200, { authenticated: true, user, session: { expiresAt: result.body.session?.expiresAt, deviceId: result.body.session?.deviceId ?? null }, login: loginView(available) });
    }
    return response(result.status, { error: result.body?.error || 'native_account_unavailable' });
  }
  function readBody(init) {
    if (typeof init.body !== 'string') throw new TypeError('账号请求需要JSON正文。');
    const body = JSON.parse(init.body);
    if (!body || Array.isArray(body) || typeof body !== 'object') throw new TypeError('账号请求正文无效。');
    return body;
  }
  async function fetch(url, init = {}) {
    const method = String(init.method || 'GET').toUpperCase();
    if (url.search || url.origin !== 'https://dufesh.cn' || url.username || url.password) throw new TypeError('账号请求地址无效。');
    const path = url.pathname;
    if (path === '/api/auth/session' && method === 'GET') return sessionView(init.signal);
    if (path === '/api/auth/login' && method === 'POST') {
      const data = readBody(init), old = current();
      const removed = clear();
      const turn = epoch;
      void retire(old);
      if (!removed) throw new Error('无法清除旧登录状态，请先清理此小程序的登录数据。');
      const available = await capabilities(init.signal);
      if (!loginView(available).credentialsAvailable) return response(503, { error: 'credential_login_not_ready' });
      const result = await send('login', 'POST', data, { signal: init.signal, turn });
      if (result.status === 200) { save(result.body, turn); return response(200, { authenticated: true, user: projectUser(result.body.user) }); }
      notify(); return response(result.status, { error: result.body?.error || 'invalid_credentials' });
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      const old = current(); clear();
      if (!old) return response(200, { ok: true });
      const result = await send('logout', 'POST', {}, { actor: old, guard: false });
      return response(result.status, result.body);
    }
    const actor = current();
    if (!actor) return response(401, { error: 'authentication_required' });
    let nativePath;
    if (path === '/api/auth/sync' && method === 'GET') nativePath = 'snapshot';
    else if (path === '/api/auth/sync' && method === 'PUT') nativePath = 'sync';
    else if (path === '/api/auth/devices' && method === 'GET') {
      if (caps?.deviceList !== true) return response(501, { error: 'native_feature_unavailable' });
      nativePath = 'devices';
    } else return response(501, { error: 'native_feature_unavailable' });
    const ownerHeader = typeof init.headers?.get === 'function' ? init.headers.get('X-Account-Owner') :
      Object.entries(init.headers || {}).find(([key]) => key.toLowerCase() === 'x-account-owner')?.[1];
    if (ownerHeader && ownerHeader !== actor.user.id) return response(409, { error: 'account_changed' });
    const result = await send(nativePath, method, method === 'PUT' ? readBody(init) : undefined, { signal: init.signal, actor });
    if (result.status === 401) clear();
    if (['snapshot', 'sync'].includes(nativePath) && [200, 409].includes(result.status)) {
      const value = result.body;
      if (!Number.isSafeInteger(value?.revision) || value.revision < 0 || !value.state ||
          !['plans', 'activities', 'assignments'].every(key => Array.isArray(value.state[key])) ||
          result.status === 409 && value.conflict !== true) throw new Error('云端课表响应无法确认，本机内容仍会保留。');
    }
    if (nativePath === 'devices' && result.status === 200 && !Array.isArray(result.body?.devices)) throw new Error('设备列表响应无法确认。');
    // Preserve conflict bodies for the website's existing three-way merge.
    return response(result.status, result.body);
  }
  async function wxCode() {
    return new Promise((resolve, reject) => {
      if (typeof wxApi.login !== 'function') { reject(new Error('请在微信中重试登录。')); return; }
      let settled = false;
      const finish = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };
      const timer = setTimeout(() => finish(reject, new Error('微信验证超时，请重试。')), 10000);
      try { wxApi.login({ timeout: 10000, success: value => value?.code ? finish(resolve, value.code) : finish(reject, new Error('微信验证未完成。')),
        fail: () => finish(reject, new Error('微信验证未完成。')) }); }
      catch { finish(reject, new Error('微信验证未完成。')); }
    });
  }
  function assertTurn(turn, flow = wechatFlow) { if (disposed || epoch !== turn || flow !== wechatFlow) throw failure('AbortError', '账号已变化，请重新验证微信。'); }
  async function wechat() {
    pendingBinding = null;
    const flow = ++wechatFlow, turn = epoch, actor = current(), available = await capabilities();
    assertTurn(turn, flow);
    if (!loginView(available).wechatAvailable) throw new Error('微信登录暂未开放。');
    const code = await wxCode(); assertTurn(turn, flow);
    const result = await send('wechat', 'POST', { code }, { actor, turn });
    assertTurn(turn, flow);
    if (result.status !== 200) throw new Error('微信验证暂时无法完成，请重试。');
    if (result.body.authenticated === true && result.body.session?.accessToken && !actor) {
      save(result.body, turn); return { authenticated: true };
    }
    if (result.body.linked === true && actor && result.body.user?.id === actor.user.id) {
      session.wechatLinked = true; notify(); return { linked: true };
    }
    const binding = result.body.binding;
    if (result.body.needsBinding !== true || !OPAQUE.test(binding?.challengeToken || '') ||
        !(Date.parse(binding.expiresAt) > Date.now() && Date.parse(binding.expiresAt) <= Date.now() + 600000)) throw new Error('微信验证信息无法确认。');
    if (!actor) return { needsLogin: true };
    if (binding.requiresAuthenticatedExchange !== false) throw new Error('请重新验证微信。');
    pendingBinding = { token: binding.challengeToken, expiresAt: binding.expiresAt, userId: actor.user.id, turn, flow };
    return { needsBinding: true, userId: actor.user.id };
  }
  async function bind(password) {
    const pending = pendingBinding, actor = current();
    if (!actor || !pending || pending.turn !== epoch || pending.flow !== wechatFlow || pending.userId !== actor.user.id || Date.parse(pending.expiresAt) <= Date.now()) {
      pendingBinding = null; throw new Error('绑定验证已过期，请重新验证微信。');
    }
    const result = await send('wechat/bind', 'POST', { challengeToken: pending.token, expectedOwner: pending.userId, password }, { actor });
    assertTurn(pending.turn, pending.flow);
    if (result.status === 401) {
      if (result.body?.error === 'authentication_required') clear();
      throw new Error('密码不正确或登录已过期，请重新验证。');
    }
    if (result.status !== 200 || result.body.linked !== true || result.body.user?.id !== actor.user.id) throw new Error('绑定未完成，请重新验证。');
    pendingBinding = null; session.wechatLinked = true; notify(); return { linked: true };
  }
  const publicApi = { wechat, bind, cancelBinding: () => { pendingBinding = null; wechatFlow++; },
    async startLogin() {
      try {
        const result = await wechat();
        if (result.needsLogin && !disposed) wxApi.showModal?.({ title: '微信尚未绑定', content: '请先用已有网站账号登录，再在账号管理中绑定微信。', showCancel: false });
      } catch (error) {
        if (!disposed && error.name !== 'AbortError') wxApi.showModal?.({ title: '微信登录未完成', content: error.message, showCancel: false });
      }
    },
    state: () => ({ userId: current()?.user.id || null, wechatLinked: current()?.wechatLinked === true,
      wechatBinding: caps?.wechatBinding === true && caps?.profileDetails === true }) };
  return { fetch, handles: pathname => pathname.startsWith('/api/auth/'), publicApi,
    dispose() { if (disposed) return; disposed = true; wxApi.offAppShow?.(resume); epoch++; for (const cancel of [...tasks]) cancel(); pendingBinding = null; session = null; } };
}
module.exports = { createNativeAccountClient };

// Served only inside nonce-protected /api/auth/webview/connect. Its sole input
// is the validated non-authorizing flow locator embedded by the server.
(() => {
  const status = document.getElementById('status');
  const login = document.getElementById('login');
  const confirm = document.getElementById('confirm');
  const retry = document.getElementById('retry');
  let challenge = '', owner = '', busy = false, complete = false, started = false;
  const failure = error => {
    if (error?.code === 'bridge_sdk_unavailable') {
      complete = true;
      status.textContent = '微信登录没有加载成功，请返回小程序重新打开，或先打开网站。';
      retry.hidden = true; login.hidden = true; confirm.hidden = true;
    } else if (error?.code === 'bridge_account_changed') {
      complete = true;
      status.textContent = '网页账号已变化，或与微信账号不同。请先打开网站，退出原账号后重新发起微信登录。';
      retry.hidden = true; login.hidden = true; confirm.hidden = true;
    } else if (['bridge_flow_expired', 'bridge_flow_consumed'].includes(error?.code)) {
      complete = true;
      status.textContent = '这次登录连接已失效，请返回小程序重新打开。';
      retry.hidden = true; login.hidden = true; confirm.hidden = true;
    } else { status.textContent = '没有连接成功，请重试。原网站账号和数据不会改变。'; retry.hidden = false; }
  };
  async function request(path, value) {
    const response = await fetch(path, { method: value ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
      ...(value ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) } : {}) });
    const payload = await response.json();
    if (!response.ok) throw Object.assign(new Error('connection_failed'), { code: payload.error });
    return payload;
  }
  function render(value) {
    if (value.state === 'approved' && value.user?.id) {
      owner = value.user.id;
      status.textContent = `即将以“${value.user.accountName || '网站账号'}”登录。确认后使用该账号原有的课表和日程。`;
      login.hidden = true; confirm.hidden = false; retry.hidden = true;
    } else if (value.state === 'consumed') {
      complete = true; status.textContent = '这次登录已完成，请重新打开网站。'; login.hidden = true; confirm.hidden = true;
    } else {
      status.textContent = '用已绑定的微信登录你原有的网站账号。';
      login.hidden = !challenge; confirm.hidden = true;
    }
  }
  async function begin() {
    if (busy || complete) return;
    busy = true; retry.hidden = true;
    try {
      const value = await request('/api/auth/webview/begin', { flowToken: bridgeFlow });
      challenge = value.challengeToken || ''; started = true; render(value);
    } catch (error) { failure(error); }
    finally { busy = false; }
  }
  async function refresh() {
    if (!started || busy || complete || document.visibilityState === 'hidden') return;
    busy = true;
    try { render(await request(`/api/auth/webview/status?flow=${encodeURIComponent(bridgeFlow)}`)); }
    catch (error) { failure(error); }
    finally { busy = false; }
  }
  login.addEventListener('click', () => {
    if (busy || !challenge || !window.wx?.miniProgram) return;
    window.wx.miniProgram.navigateTo({ url: `/pages/bridge/index?flow=${encodeURIComponent(bridgeFlow)}&challenge=${encodeURIComponent(challenge)}`,
      fail: failure });
  });
  confirm.addEventListener('click', async () => {
    if (busy || complete || !owner) return;
    busy = true; confirm.disabled = true;
    try {
      const value = await request('/api/auth/webview/consume', { flowToken: bridgeFlow, expectedOwner: owner });
      if (value.authenticated !== true || value.user?.id !== owner || value.returnTo !== '/') throw new Error('connection_failed');
      complete = true; location.replace('/');
    } catch (error) { failure(error); }
    finally { busy = false; confirm.disabled = false; }
  });
  retry.addEventListener('click', () => void begin());
  window.addEventListener('pageshow', () => void refresh());
  document.addEventListener('visibilitychange', () => void refresh());
  if (window.wx?.miniProgram?.getEnv) {
    window.wx.miniProgram.getEnv(value => {
      if (value.miniprogram === true) void begin();
      else { status.textContent = '请从冬菜之影小程序打开微信登录。'; }
    });
  } else failure({ code: 'bridge_sdk_unavailable' });
  const timer = setInterval(() => { if (complete) clearInterval(timer); else void refresh(); }, 1500);
  window.addEventListener('pagehide', () => { if (complete) clearInterval(timer); });
})();

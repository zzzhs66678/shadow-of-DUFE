const ORIGIN = 'https://dufesh.cn';
const PATHS = new Set([
  '/api/auth/miniprogram/login', '/api/auth/miniprogram/logout',
  '/api/auth/miniprogram/wechat', '/api/auth/miniprogram/wechat/bind',
  '/api/auth/miniprogram/webview/flow', '/api/auth/miniprogram/webview/approve',
]);
const MESSAGES = {
  invalid_credentials: '账号或密码不正确，请重试。',
  invalid_binding_credentials: '密码不正确，请重新输入后确认绑定。',
  wechat_account_conflict: '微信与账号已有其他绑定，请使用原来的登录方式。',
  binding_challenge_expired: '绑定验证已过期，请重新验证微信。',
  wechat_login_failed: '微信验证未完成，请重试。',
  account_changed: '账号已变化，请重新打开登录。',
  authentication_required: '登录已过期，请重新验证微信。',
  bridge_flow_conflict: '登录流程已变化，请重新打开网站。',
  bridge_flow_consumed: '此登录已完成，请返回网站。',
  bridge_flow_expired: '登录已过期，请重新打开网站。',
  bridge_account_changed: '账号已变化，请重新打开登录。',
};
function request(path, options = {}) {
  if (!PATHS.has(path) || options.method !== 'POST') return Promise.reject(new Error('请求地址不可用。'));
  return new Promise((resolve, reject) => {
    const header = { 'Content-Type': 'application/json' };
    if (options.token) header.Authorization = 'Bearer ' + options.token;
    if (options.device) header['X-Dufesh-Mini-Device'] = options.device;
    wx.request({ url: ORIGIN + path, method: 'POST', header, data: options.data, timeout: 15000,
      success(result) {
        if ([200, 201].includes(result.statusCode)) { resolve(result.data); return; }
        const code = typeof result.data?.error === 'string' && Object.hasOwn(MESSAGES, result.data.error) ? result.data.error : '';
        const error = new Error(MESSAGES[code] || (result.statusCode === 503 ? '微信登录暂时不可用，你可以先打开网站。' : result.statusCode === 429 ? '操作太频繁，请稍后重试。' : '暂时无法完成，请重新打开登录。'));
        error.status = result.statusCode; error.code = code; reject(error);
      },
      fail() { reject(new Error('连接失败，请检查网络后重试。')); },
    });
  });
}
module.exports = { request };

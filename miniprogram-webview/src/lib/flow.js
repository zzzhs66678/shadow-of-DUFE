const OPAQUE = /^[A-Za-z0-9_-]{43}$/;
const ORIGIN = 'https://dufesh.cn';
function createFlowManager(request, now = Date.now) {
  let active = null, epoch = 0;
  function clear() { active = null; epoch++; }
  async function prepare() {
    clear(); const turn = epoch;
    const result = await request('/api/auth/miniprogram/webview/flow', { method: 'POST', data: {} });
    const expected = `/api/auth/webview/connect?flow=${result?.flowToken}`;
    const expires = Date.parse(result?.expiresAt);
    if (epoch !== turn || !OPAQUE.test(result?.flowToken || '') || !OPAQUE.test(result?.approvalSecret || '') ||
      result.connectUrl !== expected || !Number.isFinite(expires) || expires <= now() || expires > now() + 600000) {
      throw new Error('登录入口无法确认，请重新打开网站。');
    }
    active = { flowToken: result.flowToken, approvalSecret: result.approvalSecret, expires, challengeToken: null };
    return ORIGIN + expected;
  }
  function claim(flowToken, challengeToken) {
    if (!active || active.expires <= now() || active.flowToken !== flowToken || !OPAQUE.test(challengeToken || '') ||
      (active.challengeToken && active.challengeToken !== challengeToken)) throw new Error('请从当前网站重新发起微信登录。');
    active.challengeToken = challengeToken;
    return Object.freeze({ flowToken, challengeToken, approvalSecret: active.approvalSecret });
  }
  function matches(flowToken, challengeToken) {
    return Boolean(active && active.expires > now() && active.flowToken === flowToken && active.challengeToken === challengeToken);
  }
  return { prepare, claim, matches, clear };
}
module.exports = { createFlowManager };

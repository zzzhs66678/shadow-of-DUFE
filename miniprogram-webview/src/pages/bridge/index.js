const { request } = require('../../lib/api');
const { createIdentityClient } = require('../../lib/identity');
function wxLogin() {
  return new Promise((resolve, reject) => {
    wx.login({ timeout: 10000, success(result) {
      if (typeof result.code === 'string' && result.code) resolve(result.code);
      else reject(new Error('微信验证未完成，请重试。'));
    }, fail() { reject(new Error('微信验证未完成，请重试。')); } });
  });
}
Page({
  data: { busy: false, error: '', user: null, requiresLogin: false, bindingPrompt: false, identifier: '', password: '' },
  onLoad(query = {}) {
    this.alive = true;
    const pages = getCurrentPages();
    const parent = pages[pages.length - 2];
    if (parent?.route !== 'pages/site/index' || !parent.bridgeFlow) {
      this.setData({ error: '请先从当前网站打开微信登录。' }); return;
    }
    try {
      this.parent = parent;
      this.flow = parent.bridgeFlow.claim(query.flow, query.challenge);
      this.identity = createIdentityClient({ request, wxLogin });
      void this.wechat();
    } catch { this.setData({ error: '登录入口已变化，请返回网站重新打开。' }); }
  },
  validFlow() {
    const pages = getCurrentPages();
    return this.alive && pages[pages.length - 1] === this && pages[pages.length - 2] === this.parent &&
      this.parent?.bridgeFlow?.matches(this.flow?.flowToken, this.flow?.challengeToken);
  },
  field(event) {
    const field = event.currentTarget.dataset.field;
    if (['identifier', 'password'].includes(field)) this.setData({ [field]: event.detail.value });
  },
  async run(action) {
    if (this.data.busy || !this.identity || !this.validFlow()) return;
    this.setData({ busy: true, error: '' });
    try { await action(); }
    catch (error) { if (this.alive) this.setData({ error: error.message }); }
    finally { if (this.alive) this.setData({ busy: false, password: '', user: this.identity.current()?.user || null }); }
  },
  async finishWechat(result) {
    if (!this.validFlow()) return;
    if (result.needsBinding) {
      this.setData({ requiresLogin: result.requiresLogin === true, bindingPrompt: result.requiresLogin !== true }); return;
    }
    await this.approve();
  },
  wechat() {
    return this.run(async () => {
      this.setData({ requiresLogin: false, bindingPrompt: false, password: '' });
      await this.finishWechat(await this.identity.wechat());
    });
  },
  login() {
    return this.run(async () => {
      const { identifier, password } = this.data;
      if (!identifier.trim() || !password) throw new Error('请输入网站账号和密码。');
      await this.identity.passwordLogin(identifier.trim(), password);
      if (this.validFlow()) await this.finishWechat(await this.identity.wechat());
    });
  },
  bind() {
    return this.run(async () => {
      if (!this.data.password) throw new Error('请输入网站密码确认绑定。');
      await this.identity.bind(this.data.password);
      if (this.validFlow()) await this.approve();
    });
  },
  async approve() {
    if (!this.validFlow()) throw new Error('登录已变化，请返回网站重新打开。');
    await this.identity.approveFlow(this.flow);
    if (this.validFlow()) wx.navigateBack({ delta: 1 });
  },
  back() { wx.navigateBack({ delta: 1 }); },
  onUnload() {
    this.alive = false;
    this.identity?.dispose();
    this.flow = null; this.parent = null;
    this.setData({ password: '', identifier: '', user: null });
  },
});

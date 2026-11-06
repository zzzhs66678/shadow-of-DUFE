// Only the fixed website owns its navigation, account Cookie and personal data.
// Launch/share/error payloads must never introduce arbitrary URLs or credentials.
const { request } = require('../../lib/api');
const { createFlowManager } = require('../../lib/flow');
const WEBSITE = 'https://dufesh.cn/';
Page({
  data: { src: '', failed: false, preparing: true, error: '' },
  onLoad() {
    this.alive = true;
    this.bridgeFlow = createFlowManager(request);
    void this.openWechat();
  },
  async openWechat() {
    const turn = this.openEpoch = (this.openEpoch || 0) + 1;
    this.startLoading(); this.setData({ src: '', failed: false, preparing: true, error: '' });
    try {
      const src = await this.bridgeFlow.prepare();
      if (this.alive && this.openEpoch === turn) this.setData({ src, preparing: false });
    } catch (error) {
      if (this.alive && this.openEpoch === turn) { this.stopLoading(); this.setData({ failed: true, preparing: false, error: error.message }); }
    }
  },
  startLoading() {
    if (!this.loading) { this.loading = true; wx.showNavigationBarLoading(); }
  },
  stopLoading() {
    if (this.loading) { this.loading = false; wx.hideNavigationBarLoading(); }
  },
  loaded() { this.stopLoading(); this.setData({ failed: false, preparing: false }); },
  failedLoad() { this.stopLoading(); this.setData({ failed: true }); },
  retry() { void this.openWechat(); },
  browse() {
    this.openEpoch = (this.openEpoch || 0) + 1;
    this.bridgeFlow.clear(); this.startLoading();
    this.setData({ src: WEBSITE, failed: false, preparing: false, error: '' });
  },
  onShareAppMessage() { return { title: '冬菜之影', path: '/pages/site/index' }; },
  onUnload() { this.alive = false; this.openEpoch = (this.openEpoch || 0) + 1; this.bridgeFlow?.clear(); this.stopLoading(); },
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const { createFlowManager } = createRequire(import.meta.url)('../src/lib/flow.js');
const source = fs.readFileSync(new URL('../src/pages/site/index.js', import.meta.url), 'utf8');
const TOKEN = 'f'.repeat(43), OTHER = 'g'.repeat(43), SECRET = 's'.repeat(43), CHALLENGE = 'c'.repeat(43);
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function reply(token = TOKEN) { return { flowToken: token, approvalSecret: SECRET, expiresAt: new Date(Date.now() + 60000).toISOString(), connectUrl: '/api/auth/webview/connect?flow=' + token }; }
function environment() {
  let page, loading = 0;
  const requests = [], patches = [];
  vm.runInNewContext(source, {
    wx: { showNavigationBarLoading() { loading++; }, hideNavigationBarLoading() { loading--; } },
    require(name) { return name.endsWith('/api') ? { request(path, options) {
      const pending = deferred(); requests.push({ path, options: structuredClone(options), pending }); return pending.promise;
    } } : { createFlowManager }; },
    Page(value) { page = value; },
  });
  page.data = structuredClone(page.data);
  page.setData = patch => { patches.push(structuredClone(patch)); Object.assign(page.data, patch); };
  return { page, requests, patches, loading: () => loading };
}

test('未完成prepare时关闭网站页，迟到flow不能重新挂载网页或取得批准秘密', async () => {
  const e = environment(); e.page.onLoad({ flow: OTHER, url: 'https://foreign.invalid/', token: 'private' });
  assert.equal(e.requests.length, 1); assert.equal(e.loading(), 1);
  e.page.onUnload(); const afterUnload = e.patches.length;
  e.requests[0].pending.resolve(reply()); await flush();
  assert.equal(e.loading(), 0); assert.equal(e.patches.length, afterUnload); assert.equal(e.page.data.src, '');
  assert.throws(() => e.page.bridgeFlow.claim(TOKEN, CHALLENGE));
  assert.ok(!JSON.stringify(e.patches).includes(SECRET));
});

test('准备登录期间选择先浏览，迟到结果不替换网站或恢复活动flow', async () => {
  const e = environment(); e.page.onLoad(); e.page.browse();
  assert.equal(e.page.data.src, 'https://dufesh.cn/');
  e.requests[0].pending.resolve(reply()); await flush();
  assert.equal(e.page.data.src, 'https://dufesh.cn/'); assert.equal(e.page.data.failed, false);
  assert.throws(() => e.page.bridgeFlow.claim(TOKEN, CHALLENGE));
  e.page.loaded(); assert.equal(e.loading(), 0);
});

test('并发重试只挂载最新flow，早期成功和失败不覆盖当前状态', async () => {
  for (const oldFails of [false, true]) {
    const e = environment(); e.page.onLoad(); e.page.retry();
    assert.equal(e.requests.length, 2); assert.equal(e.loading(), 1);
    e.requests[1].pending.resolve(reply(OTHER)); await flush();
    assert.equal(e.page.data.src, 'https://dufesh.cn/api/auth/webview/connect?flow=' + OTHER);
    if (oldFails) e.requests[0].pending.reject(new Error('Synthetic obsolete error'));
    else e.requests[0].pending.resolve(reply());
    await flush();
    assert.equal(e.page.data.src, 'https://dufesh.cn/api/auth/webview/connect?flow=' + OTHER);
    assert.equal(e.page.data.failed, false); assert.equal(e.page.data.error, '');
    assert.throws(() => e.page.bridgeFlow.claim(TOKEN, CHALLENGE));
    assert.equal(e.page.bridgeFlow.claim(OTHER, CHALLENGE).approvalSecret, SECRET);
    e.page.loaded(); assert.equal(e.loading(), 0);
  }
});

test('已加载网站切到新flow会先清空旧网页及批准能力，失败也不能恢复旧flow', async () => {
  const e = environment(); e.page.onLoad(); e.requests[0].pending.resolve(reply()); await flush(); e.page.loaded();
  assert.equal(e.page.bridgeFlow.claim(TOKEN, CHALLENGE).approvalSecret, SECRET);
  e.page.retry(); assert.equal(e.page.data.src, ''); assert.equal(e.page.data.preparing, true);
  assert.throws(() => e.page.bridgeFlow.claim(TOKEN, CHALLENGE));
  e.requests[1].pending.reject(new Error('Synthetic network error')); await flush();
  assert.equal(e.page.data.failed, true); assert.equal(e.page.data.src, ''); assert.equal(e.loading(), 0);
  assert.throws(() => e.page.bridgeFlow.claim(TOKEN, CHALLENGE));
});

test('网站页controller仅发固定flow请求，网址和setData从不持有approvalSecret', async () => {
  const e = environment(); e.page.onLoad({ approvalSecret: 'private', url: 'https://foreign.invalid/' });
  e.requests[0].pending.resolve(reply()); await flush();
  assert.deepEqual(e.requests.map(({ path, options }) => ({ path, options })), [
    { path: '/api/auth/miniprogram/webview/flow', options: { method: 'POST', data: {} } },
  ]);
  assert.ok(!JSON.stringify(e.patches).includes(SECRET));
  assert.ok(!e.page.data.src.includes(SECRET)); assert.ok(!e.page.data.src.includes('foreign'));
  assert.equal(e.page.bridgeFlow.claim(TOKEN, CHALLENGE).approvalSecret, SECRET);
  e.page.onUnload(); assert.throws(() => e.page.bridgeFlow.claim(TOKEN, CHALLENGE));
  assert.equal(e.loading(), 0);
});

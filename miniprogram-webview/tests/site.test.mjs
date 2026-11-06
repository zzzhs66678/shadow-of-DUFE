import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createFlowManager } = createRequire(import.meta.url)('../src/lib/flow');
const token = 'f'.repeat(43), secret = 's'.repeat(43), challenge = 'c'.repeat(43);
const reply = () => ({ flowToken: token, approvalSecret: secret, expiresAt: new Date(Date.now() + 60000).toISOString(), connectUrl: `/api/auth/webview/connect?flow=${token}` });
const flush = () => new Promise(resolve => setImmediate(resolve));
function page() {
  let instance, loading = 0;
  const wx = { showNavigationBarLoading() { loading++; }, hideNavigationBarLoading() { loading--; } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'src/pages/site/index.js'), 'utf8'), {
    wx, Page(value) { instance = value; },
    require(name) { return name.endsWith('/api') ? { request: async () => reply() } : { createFlowManager }; },
  });
  instance.data = structuredClone(instance.data);
  instance.setData = value => Object.assign(instance.data, value);
  return { instance, loading: () => loading };
}
test('launch parameters cannot change the website or relay credentials', async () => {
  const { instance } = page();
  instance.onLoad({ url: 'https://other.invalid/', token: 'private', code: 'private' });
  await flush();
  assert.equal(instance.data.src, `https://dufesh.cn/api/auth/webview/connect?flow=${token}`);
  assert.equal(JSON.stringify(instance.data).includes(secret), false);
});
test('failure unmounts the website and retry only mounts the fixed origin', async () => {
  const env = page(), p = env.instance;
  p.onLoad(); await flush(); assert.equal(env.loading(), 1);
  p.failedLoad({ detail: { fullUrl: 'https://dufesh.cn/?private=secret' } });
  assert.equal(p.data.failed, true); assert.equal(env.loading(), 0);
  p.retry(); await flush(); assert.equal(p.data.failed, false); assert.equal(p.data.src, `https://dufesh.cn/api/auth/webview/connect?flow=${token}`);
  p.loaded(); assert.equal(env.loading(), 0);
});
test('repeated callbacks and unload leave no navigation loading indicator', async () => {
  const env = page(), p = env.instance;
  p.onLoad(); await flush(); assert.equal(env.loading(), 1);
  p.loaded(); p.loaded(); p.onUnload(); assert.equal(env.loading(), 0);
});
test('sharing never includes current page credentials or private routing', () => {
  const p = page().instance;
  const result = p.onShareAppMessage({ webViewUrl: 'https://dufesh.cn/?token=private#private' });
  assert.equal(result.path, '/pages/site/index');
  assert.equal(JSON.stringify(result).includes('private'), false);
});
test('website navigation is preserved and platform domain validation stays on', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'src/app.json'), 'utf8'));
  const config = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
  assert.deepEqual(app.pages, ['pages/site/index', 'pages/bridge/index']); assert.equal(app.tabBar, undefined);
  assert.equal(config.setting.urlCheck, true);
  assert.match(fs.readFileSync(path.join(root, 'src/pages/site/index.wxml'), 'utf8'), /<web-view/);
});
test('only the current native flow can approve one immutable browser challenge', async () => {
  const flow = createFlowManager(async () => reply());
  await flow.prepare();
  assert.throws(() => flow.claim('a'.repeat(43), challenge));
  assert.equal(flow.claim(token, challenge).approvalSecret, secret);
  assert.throws(() => flow.claim(token, 'x'.repeat(43)));
  flow.clear(); assert.throws(() => flow.claim(token, challenge));
});
test('foreign, expired and credential-bearing entry responses fail closed', async () => {
  for (const patch of [ { connectUrl: 'https://other.invalid/' }, { approvalSecret: 'bad' },
    { connectUrl: `/api/auth/webview/connect?flow=${token}&token=${secret}` },
    { expiresAt: new Date(Date.now() - 1000).toISOString() }, { expiresAt: new Date(Date.now() + 3600000).toISOString() } ]) {
    const flow = createFlowManager(async () => ({ ...reply(), ...patch }));
    await assert.rejects(flow.prepare()); assert.equal(flow.matches(token, challenge), false);
  }
});
test('a canceled asynchronous flow cannot be claimed later', async () => {
  let release;
  const flow = createFlowManager(() => new Promise(resolve => { release = resolve; }));
  const pending = flow.prepare(); flow.clear(); release(reply());
  await assert.rejects(pending); assert.throws(() => flow.claim(token, challenge));
});

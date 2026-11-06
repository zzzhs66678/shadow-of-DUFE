import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/lib/api.js', import.meta.url), 'utf8');
function client(responder) {
  const calls = [], module = { exports: {} };
  vm.runInNewContext(source, { module, wx: { request(options) { calls.push(options); responder?.(options); } } });
  return { ...module.exports, calls };
}
test('native transport only calls fixed endpoints and never forwards Cookie or Origin', async () => {
  const api = client(options => options.success({ statusCode: 201, data: { prepared: true } }));
  await api.request('/api/auth/miniprogram/webview/flow', { method: 'POST', token: 'synthetic', data: {}, headers: { Cookie: 'private', Origin: 'https://other.invalid' } });
  assert.equal(api.calls[0].url, 'https://dufesh.cn/api/auth/miniprogram/webview/flow');
  assert.equal(api.calls[0].header.Authorization, 'Bearer synthetic');
  assert.equal(api.calls[0].header.Cookie, undefined); assert.equal(api.calls[0].header.Origin, undefined);
  await assert.rejects(api.request('https://other.invalid/', { method: 'POST' }));
  await assert.rejects(api.request('/api/auth/miniprogram/webview/flow', { method: 'GET' }));
  assert.equal(api.calls.length, 1);
});
test('server and platform errors never expose response text or credentials', async () => {
  const api = client(options => options.success({ statusCode: 500, data: { error: 'password=secret', detail: 'private' } }));
  await assert.rejects(api.request('/api/auth/miniprogram/wechat', { method: 'POST', data: {} }), error => !/secret|private|password/.test(error.message));
  const offline = client(options => options.fail({ errMsg: 'https://private.invalid/?secret' }));
  await assert.rejects(offline.request('/api/auth/miniprogram/wechat', { method: 'POST', data: {} }), error => !/secret|private/.test(error.message));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { installRuntime, fetch: providedFetch, BrowserEvent } = require('./runtime.cjs');
const KboneEvent = require('miniprogram-render/src/event/event.js');
const KboneCustomEvent = require('miniprogram-render/src/event/custom-event.js');
const KboneEventTarget = require('miniprogram-render/src/event/event-target.js');

function fixture(overrides = {}) {
  const calls = [];
  const tasks = [];
  const window = { URL, AbortController, setTimeout, clearTimeout, ...overrides };
  const wxApi = {
    request(options) {
      calls.push(options);
      const task = { aborted: false, abort() { this.aborted = true; options.fail({ errMsg: 'request:fail abort' }); } };
      tasks.push(task);
      return task;
    },
  };
  installRuntime(window, {}, wxApi);
  return { window, calls, tasks, fetch: window.fetch };
}

test('the provided fetch wrapper rejects before installation', async () => {
  await assert.rejects(providedFetch('/api/teachers'), /not installed/);
});

test('public JSON reads preserve catalog URL and response semantics', async () => {
  const f = fixture();
  const response = f.fetch('/api/catalog/current?version=1#ignored');
  assert.equal(f.calls[0].url, 'https://dufesh.cn/api/catalog/current?version=1');
  assert.equal(f.calls[0].method, 'GET');
  assert.equal(f.calls[0].timeout, 15_000);
  f.calls[0].success({ statusCode: 200, data: '{"catalogId":"actual-source"}' });
  const result = await response;
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { catalogId: 'actual-source' });
  assert.equal(await result.text(), '{"catalogId":"actual-source"}');
});

test('the provided fetch wrapper uses the installed adapter without recursion', async () => {
  const f = fixture();
  const pending = providedFetch('/api/catalog/current');
  assert.equal(f.calls.length, 1);
  f.calls[0].success({ statusCode: 200, data: '{"installed":true}' });
  assert.deepEqual(await (await pending).json(), { installed: true });
});

test('valid URL objects and website public teacher endpoints are supported', async () => {
  const f = fixture();
  const response = f.fetch(new URL('https://dufesh.cn/api/teachers?limit=20'));
  f.calls[0].success({ statusCode: 200, data: { items: [] } });
  assert.deepEqual(await (await response).json(), { items: [] });
});

test('only explicit public paths on the exact HTTPS website are requested', async () => {
  const f = fixture();
  const blocked = [
    'https://example.org/api/catalog/current',
    '//dufesh.cn.attacker.invalid/data/course-core.json',
    'http://dufesh.cn/data/course-core.json',
    'https://dufesh.cn:444/data/course-core.json',
    'https://user:password@dufesh.cn/api/catalog/current',
    '/api/auth/session',
    '/api/auth/miniprogram/session',
    '/api/admin/users',
    '/api/teachers/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/my-review',
    '/api/community/saved',
    '/data/../api/auth/session',
    '/data/%2e%2e%2fapi/auth/session',
    '/api/%61uth/session',
    '/resources/private.json',
    'not a public endpoint',
  ];
  for (const url of blocked) await assert.rejects(f.fetch(url), TypeError);
  assert.equal(f.calls.length, 0);
});

test('all writes and a GET body are refused before wx.request', async () => {
  const f = fixture();
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
    await assert.rejects(f.fetch('/api/materials', { method }), TypeError);
  }
  await assert.rejects(f.fetch('/api/materials', { body: 'private body' }), TypeError);
  assert.equal(f.calls.length, 0);
});

test('caller headers and credentials never reach the public transport', async () => {
  const f = fixture();
  const response = f.fetch('/api/teachers', {
    credentials: 'include',
    headers: { Authorization: 'Bearer private', Cookie: 'private', Origin: 'https://dufesh.cn', 'X-Secret': 'private' },
  });
  assert.deepEqual(f.calls[0].header, { Accept: 'application/json' });
  assert.equal(f.calls[0].data, undefined);
  f.calls[0].success({ statusCode: 200, data: '{}' });
  await response;
});

test('HTTP failures resolve with ok false while network failures reject', async () => {
  const f = fixture();
  const missing = f.fetch('/api/teachers');
  f.calls[0].success({ statusCode: 503, data: '{"error":"unavailable"}' });
  const response = await missing;
  assert.equal(response.ok, false);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'unavailable' });
  const failed = f.fetch('/api/catalog/current');
  f.calls[1].fail({ errMsg: 'private URL or platform detail' });
  await assert.rejects(failed, error => error instanceof TypeError && !error.message.includes('private'));
});

test('invalid JSON stays a JSON parse failure', async () => {
  const f = fixture();
  const pending = f.fetch('/data/course-core.json');
  f.calls[0].success({ statusCode: 200, data: '<html>not JSON</html>' });
  await assert.rejects((await pending).json(), SyntaxError);
});

test('already aborted signals do not start a platform request', async () => {
  const f = fixture();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(f.fetch('/api/teachers', { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(f.calls.length, 0);
});

test('abort cancels the platform task and late success cannot revive it', async () => {
  const f = fixture();
  const controller = new AbortController();
  const pending = f.fetch('/api/teachers', { signal: controller.signal });
  controller.abort();
  f.calls[0].success({ statusCode: 200, data: '{"late":true}' });
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(f.tasks[0].aborted, true);
});

test('timeout cancels the platform task and rejects with TimeoutError', async () => {
  let expire;
  const cleared = [];
  const f = fixture({ setTimeout(callback) { expire = callback; return 42; }, clearTimeout(id) { cleared.push(id); } });
  const pending = f.fetch('/api/catalog/current');
  expire();
  await assert.rejects(pending, { name: 'TimeoutError' });
  assert.equal(f.tasks[0].aborted, true);
  assert.deepEqual(cleared, [42]);
});

test('platform throw and invalid response status fail without leaking details', async () => {
  const window = { URL, setTimeout, clearTimeout };
  installRuntime(window, {}, { request() { throw new Error('private transport details'); } });
  await assert.rejects(window.fetch('/api/teachers'), error => error instanceof TypeError && !error.message.includes('private'));
  const f = fixture();
  const pending = f.fetch('/api/teachers');
  f.calls[0].success({ statusCode: 0, data: '{}' });
  await assert.rejects(pending, TypeError);
});

test('browser Event strings retain the real kbone Event prototype and dispatch', () => {
  const inherited = { get Event() { return KboneEvent; } };
  const window = Object.assign(Object.create(inherited), { URL, setTimeout, clearTimeout, CustomEvent: KboneCustomEvent });
  installRuntime(window, {}, { request() {} });
  assert.equal(window.Event, BrowserEvent);
  assert.equal(inherited.Event, KboneEvent);
  const event = new BrowserEvent('dufesh:auth-changed', { bubbles: true });
  assert.ok(event instanceof KboneEvent);
  assert.ok(event instanceof KboneCustomEvent);
  assert.ok(event instanceof BrowserEvent);
  assert.equal(event.type, 'dufesh:auth-changed');
  assert.equal(event.bubbles, true);
  assert.equal(BrowserEvent.AT_TARGET, KboneEvent.AT_TARGET);
  const target = new KboneEventTarget();
  let received;
  target.addEventListener('dufesh:auth-changed', value => { received = value; value.preventDefault(); });
  target.dispatchEvent(event);
  assert.equal(received, event);
  assert.equal(event.target, target);
  assert.equal(event.returnValue, false);
});

test('legacy event options preserve fields without mutating options', () => {
  const f = fixture({ Event: KboneEvent, CustomEvent: KboneCustomEvent });
  const target = {};
  const options = { name: 'existing-event', target, bubbles: true, detail: { existing: true }, timeStamp: 123 };
  const event = new f.window.Event(options);
  assert.equal(event.type, 'existing-event');
  assert.equal(event.target, target);
  assert.equal(event.timeStamp, 123);
  assert.deepEqual(event.detail, { existing: true });
  assert.deepEqual(options, { name: 'existing-event', target, bubbles: true, detail: { existing: true }, timeStamp: 123 });
  installRuntime(f.window, {}, { request() {} });
  assert.equal(new f.window.Event('after-reinstall').type, 'after-reinstall');
  assert.throws(() => BrowserEvent('without-new'), TypeError);
});

test('native browser Event constructors keep their string constructor contract', () => {
  const f = fixture({ Event });
  const event = new f.window.Event('browser-event', { cancelable: true });
  assert.ok(event instanceof Event);
  event.preventDefault();
  assert.equal(event.defaultPrevented, true);
});

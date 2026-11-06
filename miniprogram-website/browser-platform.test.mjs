import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { installBrowserPlatform } = require('./browser-platform.cjs');
const compatibility = require('./source-compat-loader.cjs');
const ts = require('typescript');
const mp = require('miniprogram-render');
const KboneEventTarget = require('miniprogram-render/src/event/event-target.js');
const { installRuntime } = require('./runtime.cjs');
const { transformCss } = require('./selector-compat.cjs');
const { installSelectorCompat } = require('./selector-runtime.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));
const detailTick = () => new Promise(resolve => setTimeout(resolve, 5));

async function realDetailsPlatform() {
  const previousWx = globalThis.wx;
  const wxApi = { getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }),
    getSystemInfoSync: () => ({ screenWidth: 390, screenHeight: 844, windowWidth: 390, windowHeight: 844 }),
    getStorageSync() {}, setStorageSync() {}, removeStorageSync() {}, request() { throw new Error('Details tests do not request data.'); } };
  globalThis.wx = wxApi;
  const page = mp.createPage('details-test', { origin: 'https://dufesh.cn', entry: '/', router: {}, optimization: {}, runtime: { cookieStore: 'globalmemory' } });
  page.window.$$miniprogram.init('https://dufesh.cn/');
  page.window.URL = URL;
  installRuntime(page.window, page.document, wxApi);
  const dispose = await installBrowserPlatform(page.window, page.document, wxApi);
  const details = page.document.createElement('details'), summary = page.document.createElement('summary'), span = page.document.createElement('span');
  span.textContent = '真实原站摘要'; summary.appendChild(span); details.appendChild(summary);
  const content = page.document.createElement('section'); content.textContent = '关闭时由平台 CSS 隐藏的真实内容'; details.appendChild(content);
  page.document.body.appendChild(details);
  return { ...page, details, summary, span, content, dispose,
    click: (target = summary, extra = {}) => KboneEventTarget.$$process(target, 'click', { timeStamp: Date.now(), touches: [], changedTouches: [] }, extra),
    close() { dispose(); mp.destroyPage(page.pageId); globalThis.wx = previousWx; },
  };
}

test('the actual platform stylesheet hides closed details content while keeping the real summary visible', async () => {
  const f = await realDetailsPlatform();
  const css = fs.readFileSync(new URL('./platform.css', import.meta.url), 'utf8');
  const result = transformCss(css);
  const selectors = installSelectorCompat(f.window, f.document, result.manifest);
  const closed = result.manifest.find(rule => rule.selector === ':not([open])').name;
  const content = result.manifest.find(rule => rule.selector === ':not(summary)').name;
  const owns = (node, name) => node.className.split(/\s+/).includes(name);
  try {
    selectors.flush();
    assert.equal(owns(f.details, closed), true);
    assert.equal(owns(f.summary, content), false);
    assert.equal(owns(f.content, content), true);
    f.click(); await detailTick(); selectors.flush();
    assert.equal(f.details.open, true);
    assert.equal(owns(f.details, closed), false);
    f.details.open = false; await detailTick(); selectors.flush();
    assert.equal(owns(f.details, closed), true);
    assert.equal(owns(f.summary, content), false);
  } finally { selectors.dispose(); f.close(); }
});

test('the original login button implicit submit type reaches the real form once without changing its attributes', async () => {
  const f = await realDetailsPlatform();
  try {
    const form = f.document.createElement('form'), button = f.document.createElement('button'), label = f.document.createElement('span');
    label.textContent = '登录并同步'; button.appendChild(label); form.appendChild(button); f.document.body.appendChild(form);
    let submitted = 0;
    form.addEventListener('submit', event => { submitted++; assert.equal(event.submitter, button); event.preventDefault(); });
    f.click(label); assert.equal(submitted, 1); assert.equal(button.hasAttribute('type'), false);
    button.setAttribute('type', 'button'); f.click(label); assert.equal(submitted, 1);
    button.removeAttribute('type'); button.setAttribute('disabled', ''); f.click(label); assert.equal(submitted, 1);
    button.removeAttribute('disabled');
    form.addEventListener('click', event => event.preventDefault()); f.click(label); assert.equal(submitted, 1);
  } finally { f.close(); }
});

async function platform(options = {}) {
  const listeners = new Map(), natives = [], modals = [], previewRequests = [], toasts = [], scrollRequests = [];
  let nativeResize;
  class Image {
    constructor() { this.values = new Map(); }
    get src() { return this.values.get('src') || ''; }
    set src(value) { this.values.set('src', value); }
    setAttribute(name, value) { this.values.set(name, value); }
    getAttribute(name) { return this.values.get(name); }
  }
  const localStorage = { retained: true };
  const window = {
    URL, innerWidth: 390, innerHeight: 844, localStorage,
    location: { href: 'https://untrusted.invalid/?url=https://other.invalid/' },
    history: { state: null, calls: [], replaceState(state, title, url) {
      if (!url) return; this.state = state; this.calls.push({ state, title, url });
    } },
    addEventListener(type, callback) { const list = listeners.get(type) || new Set(); list.add(callback); listeners.set(type, list); },
    removeEventListener(type, callback) { listeners.get(type)?.delete(callback); },
    $$forceRender() {},
    $$createIntersectionObserver(options) {
      const record = { options, disconnected: false };
      const native = {
        relativeToViewport(margins) { record.margins = margins; return native; },
        relativeTo(selector, margins) { record.root = selector; record.margins = margins; return native; },
        observe(selector, callback) { record.selector = selector; record.callback = callback; },
        disconnect() { record.disconnected = true; },
      };
      natives.push(record); return native;
    },
  };
  const document = { documentElement: { $$scrollTop: 0 }, createElement: name => name === 'img' ? new Image() : { tagName: name } };
  const originalCreateElement = document.createElement;
  if (options.timers) { window.setTimeout = options.timers.setTimeout; window.clearTimeout = options.timers.clearTimeout; }
  const wxApi = {
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }),
    onWindowResize(callback) { nativeResize = callback; },
    offWindowResize(callback) { if (nativeResize === callback) nativeResize = null; },
    nextTick(callback) { callback(); },
    showModal(options) { modals.push(options); },
    previewImage(options) { previewRequests.push(options); },
    showToast(options) { toasts.push(options); },
    pageScrollTo(options) { scrollRequests.push(options); },
  };
  if (options.random) wxApi.getRandomValues = options.random;
  if (options.preview === false) delete wxApi.previewImage;
  if (options.scroll === false) delete wxApi.pageScrollTo;
  const dispose = await installBrowserPlatform(window, document, wxApi);
  return { window, document, wxApi, dispose, natives, modals, previewRequests, toasts, scrollRequests, listeners, localStorage, originalCreateElement,
    resize: value => nativeResize?.({ size: value }),
  };
}

test('matchMedia follows real viewport resize and supplies a declared reduced-motion policy', async () => {
  const e = await platform(), media = e.window.matchMedia('(max-width: 980px)'), changes = [];
  media.addEventListener('change', value => changes.push(value.matches));
  assert.equal(media.matches, true);
  e.resize({ windowWidth: 1200, windowHeight: 844 }); assert.equal(media.matches, false);
  e.resize({ windowWidth: 1200, windowHeight: 844 }); assert.deepEqual(changes, [false]);
  e.resize({ windowWidth: 980, windowHeight: 844 }); assert.deepEqual(changes, [false, true]);
  assert.equal(e.window.matchMedia('(prefers-reduced-motion: reduce)').matches, true);
  assert.equal(e.window.matchMedia('(prefers-reduced-motion: no-preference)').matches, false);
  assert.equal(e.window.__dufeshReducedMotionPolicy, 'mini-program-reduce-motion');
  assert.throws(() => e.window.matchMedia('(unadapted-feature: value)'), TypeError);
  e.dispose(); assert.equal(e.listeners.get('resize').size, 0);
});

test('media change listeners can unsubscribe and once-listeners fire only once', async () => {
  const e = await platform(), media = e.window.matchMedia('(max-width: 980px)');
  let regular = 0, once = 0, legacy = 0, change = 0;
  const callback = () => regular++, old = () => legacy++;
  media.addEventListener('change', callback); media.removeEventListener('change', callback);
  media.addEventListener('change', () => once++, { once: true });
  media.addListener(old); media.removeListener(old); media.onchange = () => change++;
  e.resize({ windowWidth: 1200, windowHeight: 844 }); e.resize({ windowWidth: 390, windowHeight: 844 });
  assert.equal(regular, 0); assert.equal(legacy, 0); assert.equal(once, 1); assert.equal(change, 2);
  e.dispose(); e.resize({ windowWidth: 1200, windowHeight: 844 }); assert.equal(change, 2);
});

test('intersection callbacks use the native ratio and native rectangles, never assumed visibility', async () => {
  const e = await platform(), entries = [], node = { $$nodeId: 'n-7' };
  const observer = new e.window.IntersectionObserver(values => entries.push(...values), { rootMargin: '120px', threshold: [1, 0, 0.5] });
  observer.observe(node); assert.equal(entries.length, 0);
  const native = e.natives[0];
  assert.equal(native.selector, '.miniprogram-root >>> .node-n-7');
  assert.deepEqual(native.margins, { top: 120, right: 120, bottom: 120, left: 120 });
  assert.deepEqual(native.options.thresholds, [0, 0.5, 1]);
  const rect = { left: 8, top: 12, width: 40, height: 30 };
  native.callback({ intersectionRatio: 0, boundingClientRect: rect }); await tick();
  assert.equal(entries[0].isIntersecting, false); assert.equal(entries[0].boundingClientRect, rect);
  native.callback({ intersectionRatio: 0.35, boundingClientRect: rect, intersectionRect: { width: 14, height: 30 } }); await tick();
  assert.equal(entries[1].isIntersecting, true); assert.equal(entries[1].intersectionRatio, 0.35); assert.equal(entries[1].target, node);
  native.callback({ intersectionRatio: Number.NaN }); await tick(); assert.equal(entries.length, 2);
  observer.disconnect(); native.callback({ intersectionRatio: 1 }); await tick();
  assert.equal(entries.length, 2); assert.equal(native.disconnected, true);
  assert.equal(e.window.getBoundingClientRect, undefined); e.dispose();
});

test('observer teardown cancels pending records and supports real kbone roots', async () => {
  const e = await platform(), node = { $$nodeId: 'n-8' }, root = { $$nodeId: 'n-9' }; let calls = 0;
  const observer = new e.window.IntersectionObserver(() => calls++, { root, rootMargin: '1px 2px 3px 4px' });
  observer.observe(node); observer.observe(node); assert.equal(e.natives.length, 1);
  assert.equal(e.natives[0].root, '.miniprogram-root >>> .node-n-9');
  e.natives[0].callback({ intersectionRatio: 1 }); observer.unobserve(node); await tick(); assert.equal(calls, 0);
  observer.observe(node); e.dispose(); e.natives[1].callback({ intersectionRatio: 1 }); await tick(); assert.equal(calls, 0);
  assert.equal(e.natives[1].disconnected, true);
});

test('omitted history URL retains the actual current href and original history state', async () => {
  const e = await platform();
  e.window.history.replaceState({ hubScroll: 123 }, '');
  assert.equal(e.window.history.calls[0].url, e.window.location.href);
  assert.equal(e.window.history.state.hubScroll, 123);
  e.window.history.replaceState({ view: 'rooms' }, '', '/?view=rooms');
  assert.equal(e.window.history.calls[1].url, '/?view=rooms'); e.dispose();
});

test('window vertical scroll options and numeric calls map to the real native pageScrollTo contract', async () => {
  const e = await platform(); e.document.documentElement.$$scrollTop = 47;
  const instant = e.window.scrollTo({ top: 0, behavior: 'instant' });
  assert.equal(e.scrollRequests[0].scrollTop, 0); assert.equal(e.scrollRequests[0].duration, 0);
  assert.equal(e.window.scrollY, 47); e.scrollRequests[0].success({}); assert.equal(await instant, true);
  assert.equal(e.window.scrollY, 47, 'native completion is not a fabricated onPageScroll measurement');
  const numeric = e.window.scrollTo(0, 80); assert.equal(e.scrollRequests[1].scrollTop, 80); e.scrollRequests[1].success({}); await numeric;
  const smooth = e.window.scrollTo({ top: 120, behavior: 'smooth' });
  assert.equal(e.scrollRequests[2].scrollTop, 120); assert.equal(e.scrollRequests[2].duration, 300); e.scrollRequests[2].success({}); await smooth;
  e.document.documentElement.$$scrollTop = 120;
  assert.equal(e.window.scrollY, 120); assert.equal(e.window.pageYOffset, 120); e.dispose();
});

test('scrollBy reads the latest actual native scroll position and clamps vertical bounds', async () => {
  const e = await platform(); e.document.documentElement.$$scrollTop = 100;
  const first = e.window.scrollBy({ top: 25, behavior: 'auto' }); assert.equal(e.scrollRequests[0].scrollTop, 125);
  e.scrollRequests[0].success({}); await first;
  const second = e.window.scrollBy(0, -500); assert.equal(e.scrollRequests[1].scrollTop, 0);
  e.scrollRequests[1].success({}); await second;
  assert.equal(e.window.scrollY, 100);
  e.document.documentElement.$$scrollTop = 240;
  const third = e.window.scrollBy({ top: 10 }); assert.equal(e.scrollRequests[2].scrollTop, 250); e.scrollRequests[2].success({}); await third;
  e.dispose();
});

test('unsupported horizontal scrolling, invalid coordinates and absent native capability fail explicitly', async () => {
  const e = await platform();
  assert.throws(() => e.window.scrollTo(10, 0), TypeError);
  assert.throws(() => e.window.scrollBy({ left: 1, top: 0 }), TypeError);
  assert.throws(() => e.window.scrollTo({ top: Number.NaN }), TypeError);
  assert.throws(() => e.window.scrollTo({ top: 0, behavior: 'not-adapted' }), TypeError);
  assert.equal(e.scrollRequests.length, 0);
  delete e.document.documentElement.$$scrollTop;
  assert.throws(() => e.window.scrollBy({ top: 10 }), /real mini-program page scroll position/); e.dispose();
  const missing = await platform({ scroll: false });
  assert.throws(() => missing.window.scrollTo({ top: 0 }), /scrolling is unavailable/); missing.dispose();
});

test('native scroll failure/cancellation and unloading never fabricate success or geometry', async () => {
  const e = await platform(); e.document.documentElement.$$scrollTop = 30;
  const failed = e.window.scrollTo({ top: 300 }); e.scrollRequests[0].fail({ errMsg: 'pageScrollTo:fail' }); assert.equal(await failed, false);
  const cancelled = e.window.scrollTo({ top: 400 }); e.scrollRequests[1].fail({ errMsg: 'pageScrollTo:fail cancel' }); assert.equal(await cancelled, false);
  const late = e.window.scrollTo({ top: 500 }), retained = e.window.scrollTo;
  e.dispose(); e.scrollRequests[2].success({}); assert.equal(await late, false);
  assert.equal(await retained({ top: 600 }), false); assert.equal(e.document.documentElement.$$scrollTop, 30);
  assert.equal(e.window.scrollTo, undefined); assert.equal(e.window.scrollY, undefined);
});

test('both image src paths resolve relative website assets against the fixed official site', async () => {
  const e = await platform(), image = e.document.createElement('img');
  image.setAttribute('src', '/images/dufe-cat.webp'); assert.equal(image.getAttribute('src'), 'https://dufesh.cn/images/dufe-cat.webp');
  assert.equal(image.getAttribute('webp'), true);
  image.src = 'images/dufe-road.webp'; assert.equal(image.src, 'https://dufesh.cn/images/dufe-road.webp');
  assert.equal(image.getAttribute('webp'), true);
  image.src = 'data:image/svg+xml,%3Csvg%2F%3E'; assert.equal(image.src, 'data:image/svg+xml,%3Csvg%2F%3E');
  assert.equal(image.getAttribute('webp'), false);
  assert.throws(() => image.setAttribute('src', '//untrusted.invalid/image.png'), TypeError);
  assert.equal(e.window.localStorage, e.localStorage);
  assert.equal(e.window.crypto, undefined);
  e.dispose(); assert.equal(e.document.createElement, e.originalCreateElement);
  image.src = '/original-after-dispose'; assert.equal(image.src, '/original-after-dispose');
});

test('real kbone details start closed and reflect open attribute presence, including the string false', async () => {
  const f = await realDetailsPlatform(), events = []; let bubbled = 0;
  try {
    f.details.addEventListener('toggle', event => events.push(event));
    f.document.body.addEventListener('toggle', () => bubbled++);
    assert.equal(f.details.open, false); assert.equal(f.details.hasAttribute('open'), false);
    await detailTick(); assert.equal(events.length, 0);
    f.details.setAttribute('open', false);
    assert.equal(f.details.open, true); assert.equal(f.details.getAttribute('open'), 'false');
    assert.equal(events.length, 0, 'toggle is a queued notification, not a fabricated synchronous click');
    await detailTick();
    assert.equal(events.length, 1); assert.equal(events[0].target, f.details);
    assert.equal(events[0].oldState, 'closed'); assert.equal(events[0].newState, 'open');
    assert.equal(events[0].bubbles, false); assert.equal(events[0].cancelable, false); assert.equal(bubbled, 0);
    f.details.setAttribute('open', 'another value'); await detailTick(); assert.equal(events.length, 1);
    f.details.open = false;
    assert.equal(f.details.hasAttribute('open'), false); await detailTick(); assert.equal(events[1].newState, 'closed');
    f.details.open = true; assert.equal(f.details.getAttribute('open'), ''); await detailTick();
    f.details.removeAttribute('open'); assert.equal(f.details.open, false); await detailTick(); assert.equal(events[3].newState, 'closed');
  } finally { f.close(); }
});

test('real native clicks activate only the first direct summary and work through its ordinary descendants', async () => {
  const f = await realDetailsPlatform(), events = [];
  try {
    f.details.addEventListener('toggle', event => events.push([event.oldState, event.newState]));
    const second = f.document.createElement('summary'); f.details.appendChild(second);
    f.click(f.span); assert.equal(f.details.open, true); await detailTick();
    f.click(second); assert.equal(f.details.open, true); await detailTick(); assert.equal(events.length, 1);
    f.summary.dispatchEvent(new f.window.Event('click', { bubbles: true, cancelable: true }));
    assert.equal(f.details.open, false); await detailTick();
    assert.deepEqual(events, [['closed', 'open'], ['open', 'closed']]);
    f.details.insertBefore(second, f.summary);
    f.click(f.summary); assert.equal(f.details.open, false);
    f.click(second); assert.equal(f.details.open, true);
    const nested = f.document.createElement('summary'); f.content.appendChild(nested);
    f.click(nested); assert.equal(f.details.open, true);
  } finally { f.close(); }
});

test('details activation respects later preventDefault and nested interactive controls without treating stopPropagation as cancellation', async () => {
  const f = await realDetailsPlatform(); let prevent = true;
  const delegated = event => { if (prevent) event.preventDefault(); };
  try {
    f.document.body.addEventListener('click', delegated);
    f.click(); assert.equal(f.details.open, false, 'ancestor delegated handlers finish before the default action');
    prevent = false;
    const stop = event => event.stopPropagation(); f.summary.addEventListener('click', stop);
    f.click(); assert.equal(f.details.open, true); f.summary.removeEventListener('click', stop); f.details.open = false;
    for (const tag of ['button', 'input', 'select', 'textarea', 'label', 'a']) {
      const control = f.document.createElement(tag), child = f.document.createElement('span');
      if (tag === 'a') control.setAttribute('href', '/real-link');
      control.appendChild(child); f.summary.appendChild(control);
      f.click(child); assert.equal(f.details.open, false, `${tag} keeps its own interaction`);
      f.summary.removeChild(control);
    }
    f.click(f.span, { button: 2 }); assert.equal(f.details.open, false);
    f.click(f.span); assert.equal(f.details.open, true);
  } finally { f.close(); }
});

test('programmatic open changes coalesce genuine toggle events and unloading cancels late notifications and clicks', async () => {
  const original = KboneEventTarget.$$process, f = await realDetailsPlatform(), events = [];
  try {
    f.details.addEventListener('toggle', event => events.push([event.oldState, event.newState]));
    f.details.open = true; f.details.open = false; f.details.open = true;
    assert.equal(f.details.open, true); await detailTick(); assert.deepEqual(events, [['closed', 'open']]);
    f.details.open = false; f.details.open = true; f.details.open = false;
    await detailTick(); assert.deepEqual(events[1], ['open', 'closed']);
    f.details.open = true; f.dispose(); await detailTick(); assert.equal(events.length, 2);
    assert.equal(KboneEventTarget.$$process, original);
    assert.equal(Object.hasOwn(f.details, 'open'), false);
    assert.equal(Object.hasOwn(f.details, 'setAttribute'), false);
    assert.equal(f.details.hasAttribute('open'), true);
    f.click(); assert.equal(f.details.hasAttribute('open'), true, 'disposed adapter cannot handle a late click');
  } finally { f.close(); }
});

test('details event dispatch remains isolated between real kbone documents and restores after the final dispose', async () => {
  const original = KboneEventTarget.$$process, first = await realDetailsPlatform(), second = await realDetailsPlatform();
  try {
    first.click(); assert.equal(first.details.open, true); assert.equal(second.details.open, false);
    second.click(); assert.equal(second.details.open, true);
    first.dispose(); assert.notEqual(KboneEventTarget.$$process, original);
    second.click(); assert.equal(second.details.open, false);
    second.dispose(); assert.equal(KboneEventTarget.$$process, original);
  } finally { second.close(); first.close(); }
});

test('structuredClone preserves independent objects, cycles and Map rather than JSON approximation', async () => {
  const e = await platform(), original = { map: new Map([['key', { value: 1 }]]) }; original.self = original;
  const copy = e.window.structuredClone(original);
  assert.notEqual(copy, original); assert.equal(copy.self, copy); assert.equal(copy.map.get('key').value, 1);
  copy.map.get('key').value = 2; assert.equal(original.map.get('key').value, 1); e.dispose();
});

test('modal cancellation, failure and disposal resolve false, never fabricated approval', async () => {
  const e = await platform();
  let done = false;
  const pending = e.window.__dufeshConfirm('Delete?').then(value => { done = true; return value; });
  await tick(); assert.equal(done, false); e.modals[0].success({ confirm: false, cancel: true }); assert.equal(await pending, false);
  const failed = e.window.__dufeshConfirm('Delete?'); e.modals[1].fail({ errMsg: 'private native message' }); assert.equal(await failed, false);
  const cancelled = e.window.__dufeshConfirm('Delete?'); e.dispose(); e.modals[2].success({ confirm: true }); assert.equal(await cancelled, false);
});

test('native secure pool supplies integer typed arrays and RFC4122 version-four UUIDs', async () => {
  const buffers = [], calls = [];
  const e = await platform({ random(options) {
    calls.push(options.length);
    const bytes = new Uint8Array(options.length); bytes.fill(0x5a); buffers.push(bytes);
    options.success({ randomValues: bytes.buffer });
  } });
  assert.deepEqual(calls, [65536]); assert.equal(buffers[0].some(value => value !== 0), false);
  const output = new Uint16Array(4); assert.equal(e.window.crypto.getRandomValues(output), output);
  assert.deepEqual([...new Uint8Array(output.buffer)], Array(8).fill(0x5a));
  assert.match(e.window.crypto.randomUUID(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.throws(() => e.window.crypto.getRandomValues(new Float32Array(1)), TypeError);
  assert.throws(() => e.window.crypto.getRandomValues(new DataView(new ArrayBuffer(4))), TypeError);
  assert.throws(() => e.window.crypto.getRandomValues(new Uint8Array(65537)), { name: 'QuotaExceededError' });
  e.dispose();
});

test('pool refills asynchronously below half and exhaustion never mutates output or uses an unsafe fallback', async () => {
  const calls = [];
  const e = await platform({ random(options) {
    calls.push(options);
    if (calls.length === 1) options.success({ randomValues: new Uint8Array(options.length).fill(7).buffer });
  } });
  const full = new Uint8Array(65536); e.window.crypto.getRandomValues(full);
  assert.equal(full.every(value => value === 7), true); assert.equal(calls.length, 2);
  const untouched = new Uint8Array([9]);
  assert.throws(() => e.window.crypto.getRandomValues(untouched), { name: 'OperationError' });
  assert.deepEqual([...untouched], [9]);
  const incoming = new Uint8Array(calls[1].length).fill(13);
  calls[1].success({ randomValues: incoming.buffer }); await tick();
  assert.equal(incoming.some(value => value !== 0), false);
  assert.equal(e.window.crypto.getRandomValues(new Uint8Array(1))[0], 13);
  e.dispose();
});

test('missing or failed native entropy does not expose fake crypto or prevent public viewport adapters', async () => {
  for (const random of [undefined, options => options.fail({ errMsg: 'private native failure' }), options => options.success({ randomValues: new ArrayBuffer(2) })]) {
    const e = await platform({ random });
    assert.equal(e.window.crypto, undefined); assert.equal(e.window.matchMedia('(max-width: 980px)').matches, true); e.dispose();
  }
});

test('secure pools are isolated per window, and disposal wipes late native refills', async () => {
  const firstCalls = [];
  const first = await platform({ random(options) {
    firstCalls.push(options);
    if (firstCalls.length === 1) options.success({ randomValues: new Uint8Array(options.length).fill(3).buffer });
  } });
  const second = await platform({ random: options => options.success({ randomValues: new Uint8Array(options.length).fill(8).buffer }) });
  assert.notEqual(first.window.crypto, second.window.crypto);
  const oldCrypto = first.window.crypto;
  oldCrypto.getRandomValues(new Uint8Array(65536)); first.dispose();
  const incoming = new Uint8Array(firstCalls[1].length).fill(6);
  firstCalls[1].success({ randomValues: incoming.buffer }); await tick();
  assert.equal(incoming.some(value => value !== 0), false); assert.equal(first.window.crypto, undefined);
  assert.throws(() => oldCrypto.randomUUID(), { name: 'InvalidStateError' });
  assert.equal(second.window.crypto.getRandomValues(new Uint8Array(1))[0], 8); second.dispose();
});

test('silent native randomness times out after ten seconds, public startup continues, and late bytes are wiped', async () => {
  const timers = new Map(), cleared = []; let request, nextId = 0;
  const pending = platform({ random(options) { request = options; }, timers: {
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { cleared.push(id); timers.delete(id); },
  } });
  assert.equal(timers.size, 1); assert.equal(timers.get(1).delay, 10000);
  timers.get(1).callback(); const e = await pending;
  assert.deepEqual(cleared, [1]); assert.equal(e.window.crypto, undefined);
  assert.equal(e.window.matchMedia('(max-width: 980px)').matches, true);
  const incoming = new Uint8Array(request.length).fill(17);
  request.success({ randomValues: incoming.buffer }); await tick();
  assert.equal(incoming.some(value => value !== 0), false); assert.equal(e.window.crypto, undefined); e.dispose();
});

const campusPath = new URL('../app/CampusAlbum.tsx', import.meta.url);
const campusSource = fs.readFileSync(campusPath, 'utf8');
const campusAdapted = compatibility.call({ resourcePath: campusPath.pathname }, campusSource);
const campusAst = ts.createSourceFile('CampusAlbum.tsx', campusSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const campusAdaptedAst = ts.createSourceFile('CampusAlbum.tsx', campusAdapted, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function findNodes(ast, predicate) {
  const results = [];
  function visit(node) { if (predicate(node)) results.push(node); ts.forEachChild(node, visit); }
  visit(ast); return results;
}
function originalValue(name) {
  const node = findNodes(campusAst, value => ts.isVariableDeclaration(value) && value.name.getText(campusAst) === name)[0];
  const code = ts.transpileModule(`const value = (${node.initializer.getText(campusAst)}); value;`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return structuredClone(vm.runInNewContext(code));
}
const originalPhotos = originalValue('photos'), originalJourney = originalValue('journey');

test('campus preview uses original journey order and original full images in the native viewer', async () => {
  const e = await platform();
  const pending = e.window.__dufeshPreviewCampus(originalPhotos, originalJourney);
  assert.equal(e.previewRequests.length, 1);
  const value = e.previewRequests[0], expected = originalJourney.map(index => 'https://dufesh.cn' + originalPhotos[index].src);
  assert.equal(expected.length, 26); assert.deepEqual(value.urls, expected); assert.equal(value.current, expected[0]);
  assert.ok(value.urls.every(url => url.startsWith('https://dufesh.cn/images/')));
  value.success({ errMsg: 'previewImage:ok' }); assert.equal(await pending, true); assert.equal(e.toasts.length, 0); e.dispose();
});

test('native preview cancellation, failure and missing capability never report successful opening', async () => {
  for (const errMsg of ['previewImage:fail cancel', 'previewImage:fail private detail']) {
    const e = await platform(), pending = e.window.__dufeshPreviewCampus(originalPhotos, originalJourney);
    e.previewRequests[0].fail({ errMsg }); assert.equal(await pending, false);
    assert.equal(e.toasts.length, 1); assert.ok(!e.toasts[0].title.includes('private')); e.dispose();
  }
  const missing = await platform({ preview: false });
  assert.equal(await missing.window.__dufeshPreviewCampus(originalPhotos, originalJourney), false);
  assert.equal(missing.toasts.length, 1); missing.dispose();
});

test('native preview rejects foreign image origins and cannot become successful after page disposal', async () => {
  const e = await platform();
  assert.equal(await e.window.__dufeshPreviewCampus([{ src: 'https://foreign.invalid/photo.webp' }], [0]), false);
  assert.equal(e.previewRequests.length, 0);
  const pending = e.window.__dufeshPreviewCampus(originalPhotos, originalJourney), request = e.previewRequests[0];
  e.dispose(); request.success({ errMsg: 'previewImage:ok' }); assert.equal(await pending, false);
});

test('the album build replaces exactly one setOpen(true), retaining the original entry and photos', async () => {
  const isOpenTrue = value => ts.isCallExpression(value) && ts.isIdentifier(value.expression) && value.expression.text === 'setOpen' && value.arguments[0]?.kind === ts.SyntaxKind.TrueKeyword;
  assert.equal(findNodes(campusAst, isOpenTrue).length, 1); assert.equal(findNodes(campusAdaptedAst, isOpenTrue).length, 0);
  const calls = findNodes(campusAdaptedAst, value => ts.isCallExpression(value) && ts.isPropertyAccessExpression(value.expression) && value.expression.name.text === '__dufeshPreviewCampus');
  assert.equal(calls.length, 1); assert.equal(calls[0].arguments[0].getText(campusAdaptedAst), 'photos');
  assert.equal(calls[0].arguments[1].getText(campusAdaptedAst), 'journey');
  assert.equal(fs.readFileSync(campusPath, 'utf8'), campusSource);
  let handler = calls[0].parent;
  while (handler && !ts.isFunctionLike(handler)) handler = handler.parent;
  const printed = ts.createPrinter().printNode(ts.EmitHint.Unspecified, handler, campusAdaptedAst);
  const compiled = ts.transpileModule(`const entry = (${printed}); entry;`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const e = await platform(); let opens = 0;
  const entry = vm.runInNewContext(compiled, { window: e.window, photos: originalPhotos, journey: originalJourney,
    activeRef: { current: 3 }, lastMode: { current: 'index' }, setFailed() {}, setActive() {}, setMode() {}, setOpen() { opens++; },
  });
  entry(); assert.equal(e.previewRequests.length, 1); assert.equal(opens, 0);
  e.previewRequests[0].success({ errMsg: 'previewImage:ok' }); await tick(); assert.equal(opens, 0); e.dispose();
});

test('reduced-motion entry skips only decorative geometry effects without a fake ResizeObserver', async () => {
  const motionPath = new URL('../app/use-campus-motion.ts', import.meta.url), source = fs.readFileSync(motionPath, 'utf8');
  const output = compatibility.call({ resourcePath: motionPath.pathname }, source);
  const before = ts.createSourceFile('motion.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const after = ts.createSourceFile('motion.ts', output, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const named = (ast, name) => findNodes(ast, node => ts.isFunctionDeclaration(node) && node.name?.text === name)[0];
  const printer = ts.createPrinter({ removeComments: true });
  const shape = node => {
    const children = []; ts.forEachChild(node, child => { children.push(shape(child)); });
    return { kind: node.kind, text: typeof node.text === 'string' ? node.text : null, children };
  };
  assert.deepEqual(shape(named(before, 'useCampusMotion')), shape(named(after, 'useCampusMotion')));
  const hook = printer.printNode(ts.EmitHint.Unspecified, named(after, 'useCampusEntry'), after);
  const code = ts.transpileModule(`${hook}; useCampusEntry;`, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;
  const e = await platform(); let effect, intersectionCount = 0, resizeCount = 0;
  const context = { exports: {}, window: e.window,
    useRef: () => ({ current: { querySelectorAll() { throw new Error('Decorative measurement should be skipped.'); } } }),
    useEffect: value => { effect = value; },
    IntersectionObserver: class { constructor() { intersectionCount++; } },
    ResizeObserver: class { constructor() { resizeCount++; } },
  };
  const originalHook = vm.runInNewContext(code, context); originalHook(false);
  assert.equal(effect(), undefined); assert.equal(intersectionCount, 0); assert.equal(resizeCount, 0);
  assert.equal(e.window.ResizeObserver, undefined); assert.equal(fs.readFileSync(motionPath, 'utf8'), source); e.dispose();
});

const websitePath = new URL('../app/DufeHubV2.tsx', import.meta.url);
const websiteSource = fs.readFileSync(websitePath, 'utf8');
const adapted = compatibility.call({ resourcePath: websitePath.pathname }, websiteSource);
const adaptedAst = ts.createSourceFile('DufeHubV2.tsx', adapted, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const confirmationCalls = [];
function scan(node) {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === '__dufeshConfirm') {
    let owner = node.parent; while (owner && !ts.isFunctionLike(owner)) owner = owner.parent;
    confirmationCalls.push({ node, owner });
  }
  ts.forEachChild(node, scan);
}
scan(adaptedAst);
const owners = [...new Set(confirmationCalls.map(value => value.owner))];

test('the original website has seven awaited confirmations in five async event functions', () => {
  assert.equal(confirmationCalls.length, 7); assert.equal(owners.length, 5);
  for (const { node, owner } of confirmationCalls) {
    assert.equal(node.parent.kind, ts.SyntaxKind.AwaitExpression);
    assert.equal(owner.modifiers.some(value => value.kind === ts.SyntaxKind.AsyncKeyword), true);
  }
  assert.doesNotMatch(adapted, /\b(?:window\.)?confirm\(/);
  assert.equal(fs.readFileSync(websitePath, 'utf8'), websiteSource);
  const other = 'const result = window.confirm("keep browser behavior");';
  assert.equal(compatibility.call({ resourcePath: '/repo/app/Other.tsx' }, other), other);
});

function classify(owner) {
  const text = owner.getText(adaptedAst);
  if (owner.name?.text === 'requestClose') return 'close';
  if (owner.name?.text === 'remove') return 'remove';
  if (text.includes('onClearLocal')) return 'clear';
  if (text.includes('entry.kind')) return 'entry';
  return 'calendar';
}
const eventOwners = Object.fromEntries(owners.map(owner => [classify(owner), owner]));
for (const scenario of [
  { owner: 'calendar', kind: 'activity', args: ['activity', 'activity-id'] },
  { owner: 'calendar', kind: 'assignment', args: ['assignment', 'assignment-id'] },
  { owner: 'entry', kind: 'activity', args: [] },
  { owner: 'close', kind: 'activity', args: [] },
  { owner: 'remove', kind: 'activity', args: [] },
  { owner: 'remove', kind: 'assignment', args: [] },
  { owner: 'clear', kind: 'activity', args: [] },
]) {
  test(`actual website ${scenario.owner}/${scenario.kind}: waiting or cancelling cannot delete/close/clear`, async () => {
    for (const accepted of [false, true]) {
      const e = await platform(); let mutations = 0, closed = 0, cleared = 0;
      const activity = { id: 'activity-id', title: 'Original activity', repeat: 'weekly' };
      const assignment = { id: 'assignment-id', title: 'Original assignment' };
      let state = { activities: [activity], assignments: [assignment] };
      const completedRef = { current: false };
      const context = {
        window: e.window, saved: state, activity, assignment, title: 'Original title', repeat: 'weekly',
        request: { kind: scenario.kind, id: scenario.kind === 'activity' ? activity.id : assignment.id },
        entry: { kind: scenario.kind, item: scenario.kind === 'activity' ? activity : assignment },
        dirty: true, completedRef, account: { status: 'authenticated' },
        setSaved(update) { mutations++; state = update(state); }, onClose() { closed++; }, onClearLocal() { cleared++; },
      };
      const printed = ts.createPrinter().printNode(ts.EmitHint.Unspecified, eventOwners[scenario.owner], adaptedAst);
      const code = ts.transpileModule(`const actualEvent = (${printed}); actualEvent;`, {
        compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None },
      }).outputText;
      const handler = vm.runInNewContext(code, context);
      const pending = handler(...scenario.args);
      assert.equal(e.modals.length, 1); assert.equal(mutations + closed + cleared, 0);
      e.modals[0].success({ confirm: accepted, cancel: !accepted }); await pending;
      if (!accepted) {
        assert.equal(mutations + closed + cleared, 0); assert.equal(completedRef.current, false);
        assert.equal(state.activities.length, 1); assert.equal(state.assignments.length, 1);
      } else if (scenario.owner === 'close') {
        assert.equal(closed, 1); assert.equal(completedRef.current, true);
      } else if (scenario.owner === 'clear') assert.equal(cleared, 1);
      else {
        assert.equal(mutations, 1);
        assert.equal(state[scenario.kind === 'activity' ? 'activities' : 'assignments'].length, 0);
        assert.equal(state[scenario.kind === 'activity' ? 'assignments' : 'activities'].length, 1);
      }
      e.dispose();
    }
  });
}

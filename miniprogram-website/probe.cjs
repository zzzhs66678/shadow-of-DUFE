/* eslint-disable @typescript-eslint/no-require-imports -- Executes the generated kbone CommonJS ABI. */
// Executes the actual compiled React bundle against kbone's actual DOM engine.
// wx is an in-memory test double: this does NOT verify WXML, WXSS or a device.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const vm = require('node:vm');
const sharp = require('sharp');
const output = path.resolve(__dirname, '../output/website-miniprogram/2026-11-06');
fs.mkdirSync(output, { recursive: true });
const view = process.argv[2] || 'home';
if (!['home', 'catalog', 'schedule', 'rooms', 'me'].includes(view)) throw new Error('Invalid view');
const records = { environment: 'restricted VM + real kbone DOM + simulated wx; no visual validation', fixtures: 'public JSON and real repository image metadata; Node crypto stands in for native secure randomness', view, errors: [], requests: [], platformCalls: [] };
const storage = new Map();
let accountFixture;
global.wx = {
  getSystemInfoSync: () => ({ screenWidth: 390, screenHeight: 844, windowWidth: 390, windowHeight: 760, pixelRatio: 3, platform: 'devtools', system: 'test', language: 'zh_CN', version: 'test' }),
  getStorageSync: key => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
  pageScrollTo(options) {
    // Only records transport arguments. There is no simulated geometry or
    // invented native scroll position in this logical-DOM probe.
    records.platformCalls.push({ api: 'pageScrollTo', scrollTop: options.scrollTop, duration: options.duration });
    options.success?.({ errMsg: 'pageScrollTo:ok' });
  },
  getRandomValues(options) {
    const bytes = randomBytes(options.length);
    options.success({ randomValues: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  },
  getImageInfo(options) {
    const publicRoot = path.resolve(__dirname, '../public');
    let file;
    try {
      const url = new URL(options.src);
      file = path.resolve(publicRoot, `.${decodeURIComponent(url.pathname)}`);
      if (url.origin !== 'https://dufesh.cn' || !file.startsWith(`${publicRoot}${path.sep}`)) throw new Error();
    } catch { options.fail?.({ errMsg: 'Fixture image unavailable' }); return; }
    sharp(file).metadata().then(metadata => options.success({ width: metadata.width, height: metadata.height, path: options.src }),
      () => options.fail?.({ errMsg: 'Fixture image unavailable' }));
  },
  request(options) {
    const accountTask = accountFixture?.handle(options);
    if (accountTask) return accountTask;
    const url = new URL(options.url);
    records.requests.push({ method: options.method, pathname: url.pathname });
    let aborted = false;
    setTimeout(() => {
      if (aborted) return;
      const file = /^\/data\/[\w-]+\.json$/.test(url.pathname) ? path.resolve(__dirname, '../public', url.pathname.slice(1)) : null;
      options.success({ statusCode: file && fs.existsSync(file) ? 200 : 404, data: file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}', header: { 'content-type': 'application/json' } });
    }, 0);
    return { abort() { aborted = true; options.fail({ errMsg: 'request:fail abort' }); } };
  },
};
const reportError = error => records.errors.push({ name: error?.name || 'Error', message: String(error?.message || error).slice(0, 300), stack: String(error?.stack || '').split('\n').slice(0, 7) });
process.on('uncaughtException', reportError);
process.on('unhandledRejection', reportError);
const originalError = console.error;
console.error = (...args) => { args.forEach(reportError); };
(async () => {
  if (process.argv.includes('--account')) accountFixture = await require('./probe-account.cjs').createAccountFixture(records);
  const mp = require('miniprogram-render');
  const config = require('./dist/config');
  const { window, document, pageId } = mp.createPage('pages/home/index', config);
  window.$$miniprogram.init(`https://dufesh.cn/?view=${view}`);
  let app;
  try {
    // Do not let Node's queueMicrotask, crypto, structuredClone, fetch, or
    // MessageChannel hide APIs absent from the actual mini-program sandbox.
    const pageModule = { exports: {} };
    const context = vm.createContext({ module: pageModule, wx: global.wx, console, setTimeout, clearTimeout, setInterval, clearInterval });
    vm.runInContext(fs.readFileSync(path.resolve(__dirname, 'dist/common/home.js'), 'utf8'), context, { filename: 'common/home.js' });
    pageModule.exports(window, document);
    app = await window.createApp();
  } catch (error) { reportError(error); }
  await new Promise(resolve => setTimeout(resolve, 1500));
  if (accountFixture) {
    try { await accountFixture.exercise(window, document); } catch (error) { reportError(error); }
  }
  if (process.argv.includes('--navigate')) {
    records.navigation = [];
    for (const label of ['课程', '我的课表', '空教室', '我的', '今天']) {
      try {
        const buttons = Array.from(document.querySelectorAll('.mobile-nav button'));
        const button = buttons.find(node => node.textContent.trim() === label);
        if (!button) throw new Error(`Missing actual website navigation: ${label}`);
        button.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 300));
        const selected = Array.from(document.querySelectorAll('.mobile-nav button')).find(node => node.getAttribute('aria-current') === 'page');
        const active = selected?.textContent.trim();
        records.navigation.push({ requested: label, active, href: window.location.href });
        if (active !== label) throw new Error(`The original website did not navigate to ${label}`);
      } catch (error) { reportError(error); }
    }
  }
  const count = node => 1 + [...(node.childNodes || [])].reduce((sum, child) => sum + count(child), 0);
  records.domNodes = count(document.body);
  records.text = String(document.body.textContent || '').slice(0, 1200);
  records.rootChildren = document.getElementById('app')?.childNodes?.length || 0;
  records.selectorConditions = window.__dufeshSelectorRules?.length || 0;
  records.support = { matchMedia: typeof window.matchMedia, IntersectionObserver: typeof window.IntersectionObserver, ResizeObserver: typeof window.ResizeObserver, confirm: typeof window.confirm };
  records.support.htmlButton = document.createElement('button').tagName;
  if (records.support.htmlButton !== 'BUTTON') reportError(new Error('Ordinary HTML buttons must retain their website tag and CSS selectors.'));
  try { app?.unmount(); } catch (error) { reportError(error); }
  mp.destroyPage(pageId);
  fs.writeFileSync(path.join(output, `dom-probe-${view}${accountFixture ? '-account' : records.navigation ? '-navigation' : ''}.json`), JSON.stringify(records, null, 2));
  console.error = originalError;
  console.log(JSON.stringify(records, null, 2));
  process.exit(records.errors.length || !records.rootChildren ? 1 : 0);
})().catch(error => { originalError(error); process.exit(1); });

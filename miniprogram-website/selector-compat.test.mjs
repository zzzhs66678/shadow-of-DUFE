import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { transformCss, SelectorCompatPlugin } = require('./selector-compat.cjs');
const { installSelectorCompat } = require('./selector-runtime.cjs');
const mp = require('miniprogram-render');
const cssSelect = require('css-select');

function fixture() {
  globalThis.wx = { getSystemInfoSync: () => ({ screenWidth: 390, screenHeight: 844, windowWidth: 390, windowHeight: 760 }),
    getStorageSync() {}, setStorageSync() {}, removeStorageSync() {} };
  const page = mp.createPage('selectors', { origin: 'https://dufesh.cn', entry: '/', router: {}, optimization: {}, runtime: { cookieStore: 'globalmemory' } });
  page.window.$$miniprogram.init('https://dufesh.cn/');
  return { ...page, close: () => mp.destroyPage(page.pageId) };
}
const has = (node, name) => String(node.className).split(/\s+/u).includes(name);
const ruleFor = (manifest, selector) => manifest.find(rule => rule.selector === selector);

test('AST conversion preserves hashed classes, attribute values and media/declaration order', () => {
  const source = '.hashedA > input[type="button"][aria-pressed="true"]:not([hidden]) { color:red; color:blue!important } @media(max-width:640px){.hashedB:is(.x,.y){display:grid}}';
  const result = transformCss(source);
  assert.match(result.css, /\.hashedA > input\.wxcompat_/u);
  assert.match(result.css, /color:red; color:blue!important/u);
  assert.match(result.css, /@media\(max-width:640px\)/u);
  assert.equal(result.manifest.length, 4);
  assert.ok(ruleFor(result.manifest, '[type="button"]'));
  assert.ok(ruleFor(result.manifest, ':not([hidden])'));
  assert.ok(!result.css.includes('[type='));
  assert.deepEqual(transformCss(source).manifest, result.manifest);
});

test('unknown browser pseudos drop only their selector branch and report specificity gaps', () => {
  const result = transformCss('.x::-webkit-scrollbar,.keep{color:red}.a:where(.x){display:block}@keyframes a{0%{opacity:0}100%{opacity:1}}');
  assert.match(result.css, /\.keep\{color:red\}/u);
  assert.match(result.css, /0%\{opacity:0\}/u);
  assert.equal(result.report.droppedSelectors.length, 1);
  assert.ok(result.report.semanticDifferences.some(row => row.kind === 'specificity'));
});

test('real kbone attributes, function predicates and disabled state use css-select matching', () => {
  const f = fixture();
  const result = transformCss('.scope > button[aria-pressed="true"]:not([hidden]):disabled{color:red}.scope:has(.wanted){display:grid}');
  const parent = f.document.createElement('section'), button = f.document.createElement('button');
  parent.className = 'scope'; button.className = 'wanted original'; parent.appendChild(button); f.document.body.appendChild(parent);
  const controller = installSelectorCompat(f.window, f.document, result.manifest);
  try {
    const pressed = ruleFor(result.manifest, '[aria-pressed="true"]').name;
    const disabled = ruleFor(result.manifest, ':disabled').name;
    const notHidden = ruleFor(result.manifest, ':not([hidden])').name;
    const hasWanted = ruleFor(result.manifest, ':has(.wanted)').name;
    assert.equal(has(button, pressed), false);
    assert.equal(has(parent, hasWanted), true);
    button.setAttribute('aria-pressed', 'true'); button.setAttribute('disabled', true);
    controller.flush();
    assert.equal(has(button, pressed), true); assert.equal(has(button, disabled), true); assert.equal(has(button, notHidden), true);
    button.setAttribute('hidden', true); button.setAttribute('disabled', false); controller.flush();
    assert.equal(has(button, disabled), false); assert.equal(has(button, notHidden), false);
    button.removeAttribute('hidden'); parent.removeChild(button); controller.flush();
    assert.equal(has(parent, hasWanted), false);
  } finally { controller.dispose(); f.close(); }
});

test('general siblings and nth predicates follow real logical child mutations', () => {
  const f = fixture(), result = transformCss('.lead ~ .item:not([hidden]){color:red}.item:nth-child(3){order:3}');
  assert.ok(!result.css.includes('~'));
  const parent = f.document.createElement('div');
  const lead = f.document.createElement('i'), first = f.document.createElement('p'), second = f.document.createElement('p');
  lead.className = 'lead'; first.className = second.className = 'item';
  parent.appendChild(lead); parent.appendChild(first); parent.appendChild(second); f.document.body.appendChild(parent);
  const controller = installSelectorCompat(f.window, f.document, result.manifest);
  try {
    const sibling = result.manifest.find(rule => rule.selector.includes('~')).name;
    const third = ruleFor(result.manifest, ':nth-child(3)').name;
    assert.equal(has(first, sibling), true); assert.equal(has(second, third), true);
    parent.removeChild(lead); controller.flush();
    assert.equal(has(first, sibling), false); assert.equal(has(second, third), false);
  } finally { controller.dispose(); f.close(); }
});

test('html/root conditions mirror the body and direct root dataset mutations batch automatically', async () => {
  const f = fixture(), result = transformCss(':root[data-term="spring"] .card{color:red}html[data-theme="dark"]{--ink:white}');
  const themeName = result.manifest.find(rule => rule.selector.includes('data-term')).name;
  assert.ok(result.css.includes(`.${themeName}.${themeName} .card`));
  const controller = installSelectorCompat(f.window, f.document, result.manifest);
  try {
    const spring = result.manifest.find(rule => rule.selector.includes('data-term')).name;
    assert.equal(has(f.document.body, spring), false);
    f.document.documentElement.dataset.term = 'spring';
    await Promise.resolve(); await Promise.resolve();
    assert.equal(has(f.document.body, spring), true);
    delete f.document.documentElement.dataset.term; await Promise.resolve();
    assert.equal(has(f.document.body, spring), false);
  } finally { controller.dispose(); f.close(); }
});

test('automatic batching survives class replacement and dispose removes only owned aliases', async () => {
  const f = fixture(), result = transformCss('[data-visible="yes"]{display:block}');
  const node = f.document.createElement('div'); node.className = 'website wxcompat_unowned'; f.document.body.appendChild(node);
  const controller = installSelectorCompat(f.window, f.document, result.manifest);
  node.setAttribute('data-visible', 'yes'); await Promise.resolve();
  assert.equal(has(node, result.manifest[0].name), true);
  node.className = 'changed wxcompat_unowned'; await Promise.resolve();
  assert.equal(has(node, result.manifest[0].name), true);
  assert.equal(controller.flush().changed, 0);
  controller.dispose();
  assert.equal(node.className, 'changed wxcompat_unowned');
  node.setAttribute('data-visible', 'no'); await Promise.resolve();
  assert.equal(node.className, 'changed wxcompat_unowned');
  f.close();
});

test('emit wrapper installs the manifest before the real page bundle runs', () => {
  let emit;
  const plugin = new SelectorCompatPlugin({ scriptAssets: ['home.js'] });
  plugin.apply({ hooks: { emit: { tap(_name, callback) { emit = callback; } } } });
  const source = text => ({ source: () => text });
  const compilation = { assets: { 'home.js': source('module.exports=function(window){window.seen=window.__dufeshSelectorRules.length};'), 'home.wxss': source('[hidden]{display:none}') } };
  emit(compilation);
  const sandbox = { module: { exports: null } };
  vm.runInNewContext(String(compilation.assets['home.js'].source()), sandbox);
  const window = {};
  sandbox.module.exports(window, {});
  assert.equal(window.seen, 1);
  assert.ok(compilation.assets['selector-compat-report.json']);
  assert.match(String(compilation.assets['home.wxss'].source()), /\.wxcompat_/u);
});

test('SVG proxies retain tag conditions and inherit original fill and stroke tokens', () => {
  const f = fixture(), result = transformCss('.brand svg{fill:var(--accent);stroke:currentColor}.brand:has(svg){display:block}svg:is(.icon){opacity:1}');
  assert.match(result.css, /\.brand \.h5-svg/u);
  assert.match(result.css, /--dufesh-svg-fill:var\(--accent\)/u);
  assert.match(result.css, /--dufesh-svg-stroke:currentColor/u);
  const parent = f.document.createElement('div'), svg = f.document.createElement('div');
  parent.className = 'brand'; svg.className = 'h5-svg icon'; svg.setAttribute('data-dufesh-tag', 'svg');
  parent.appendChild(svg); f.document.body.appendChild(parent);
  const controller = installSelectorCompat(f.window, f.document, result.manifest);
  try {
    assert.equal(has(parent, ruleFor(result.manifest, ':has(svg)').name), true);
    assert.equal(has(svg, ruleFor(result.manifest, ':is(.icon)').name), true);
  } finally { controller.dispose(); f.close(); }
});

test('real kbone focus/pointer dispatch drives state classes without timers or fake geometry', async () => {
  const f = fixture(), result = transformCss(':focus-within{outline:0}:focus-visible{color:red}:active{opacity:.5}');
  const parent = f.document.createElement('div'), input = f.document.createElement('input');
  parent.appendChild(input); f.document.body.appendChild(parent);
  const controller = installSelectorCompat(f.window, f.document, result.manifest);
  const dispatch = type => input.dispatchEvent(new f.window.CustomEvent(type, { bubbles: true }));
  try {
    dispatch('keydown'); dispatch('focus'); await Promise.resolve();
    assert.equal(has(parent, ruleFor(result.manifest, ':focus-within').name), true);
    assert.equal(has(input, ruleFor(result.manifest, ':focus-visible').name), true);
    dispatch('touchstart'); await Promise.resolve();
    assert.equal(has(input, ruleFor(result.manifest, ':active').name), true);
    assert.equal(has(input, ruleFor(result.manifest, ':focus-visible').name), false);
    dispatch('touchend'); dispatch('blur'); await Promise.resolve();
    assert.equal(has(input, ruleFor(result.manifest, ':active').name), false);
    assert.equal(has(parent, ruleFor(result.manifest, ':focus-within').name), false);
  } finally { controller.dispose(); f.close(); }
});

test('owned aliases do not change the original class attribute match on later flushes', () => {
  const f = fixture(), result = transformCss('[class="website"]{display:block}');
  const node = f.document.createElement('div'); node.className = 'website'; f.document.body.appendChild(node);
  const controller = installSelectorCompat(f.window, f.document, result.manifest);
  try {
    assert.equal(has(node, result.manifest[0].name), true);
    assert.equal(controller.flush().changed, 0);
    assert.equal(has(node, result.manifest[0].name), true);
  } finally { controller.dispose(); f.close(); }
});

test('multiple universals preserve adjacent-sibling matches on actual kbone nodes without tag-list expansion', () => {
  const f = fixture(), result = transformCss('.row > * + *{margin-left:8px}');
  assert.ok(!result.css.includes('*'));
  assert.equal(result.manifest.length, 1);
  assert.equal(result.manifest[0].selector, '*');
  assert.ok(result.report.semanticDifferences.some(row => row.detail.includes('Universal')));
  const parent = f.document.createElement('section'); parent.className = 'row';
  const elements = ['i', 'div', 'p'].map(tag => f.document.createElement(tag));
  elements.forEach(node => parent.appendChild(node)); f.document.body.appendChild(parent);
  const controller = installSelectorCompat(f.window, f.document, result.manifest);
  // Use css-select itself to compare original and emitted selector semantics
  // against the actual DOM, including the aliases a renderer would receive.
  const adapter = {
    isTag: node => node.nodeType === 1,
    getChildren: node => Array.from(node.childNodes || []),
    getName: node => node.tagName.toLowerCase(),
    getParent: node => node.parentNode,
    getSiblings: node => Array.from(node.parentNode?.childNodes || [node]),
    getAttributeValue: (node, name) => name === 'class' ? node.className : node.getAttribute(name),
    hasAttrib: (node, name) => node.hasAttribute(name),
    getText: node => node.textContent || '',
    removeSubsets: nodes => nodes,
  };
  try {
    const emitted = result.css.slice(0, result.css.indexOf('{')).trim();
    assert.deepEqual(elements.map(node => cssSelect.is(node, '.row > * + *', { adapter })), [false, true, true]);
    assert.deepEqual(elements.map(node => cssSelect.is(node, emitted, { adapter })), [false, true, true]);
    assert.ok(elements.every(node => has(node, result.manifest[0].name)));
  } finally { controller.dispose(); f.close(); }
});

test('the actual wall entry ID selector becomes a dominant alias and follows real id changes', async () => {
  const source = '.vX5puer3NiT_Igf3zp7j.me-page > #wall-personal-entry{display:block}.a.b.c.d.e.f{display:none}';
  const result = transformCss(source);
  const entry = ruleFor(result.manifest, '#wall-personal-entry');
  assert.ok(entry);
  assert.ok(!result.css.split('{')[0].includes('#'));
  assert.ok(result.css.startsWith('.vX5puer3NiT_Igf3zp7j.me-page > '));
  assert.equal(result.report.idClassWeight, 7);
  assert.equal(result.css.split('{')[0].split(`.${entry.name}`).length - 1, 7);
  assert.ok(result.report.semanticDifferences.some(row => row.detail.includes('not general CSS ID specificity')));
  const f = fixture(), parent = f.document.createElement('section'), node = f.document.createElement('a');
  parent.className = 'vX5puer3NiT_Igf3zp7j me-page';
  parent.appendChild(node); f.document.body.appendChild(parent);
  const controller = installSelectorCompat(f.window, f.document, result.manifest);
  try {
    assert.equal(has(node, entry.name), false);
    node.id = 'wall-personal-entry'; await Promise.resolve();
    assert.equal(has(node, entry.name), true);
    assert.equal(String(node.className).split(/\s+/u).filter(name => name === entry.name).length, 1);
    node.id = 'different-entry'; await Promise.resolve();
    assert.equal(has(node, entry.name), false);
  } finally { controller.dispose(); f.close(); }
});

test('private source groups reproduce the website globals-before-modules cascade and never leak to WXSS', () => {
  const source = `@dufesh-source "app/home.module.css"{.focus-head>.button{display:none}}
    @dufesh-source "app/red-access-system.css"{.focus-head>.button{display:grid}}
    @dufesh-source "app/globals.css"{.focus-head>.button{display:flex}}
    @dufesh-source "app/product-system.css"{.focus-head>.button{display:block}}
    @dufesh-source "app/last.module.css"{@media(max-width:760px){.tail{color:red}}}`;
  const result = transformCss(source);
  assert.deepEqual(result.report.sourceOrder, ['app/globals.css', 'app/product-system.css', 'app/red-access-system.css', 'app/home.module.css', 'app/last.module.css']);
  assert.ok(result.css.indexOf('display:flex') < result.css.indexOf('display:block'));
  assert.ok(result.css.indexOf('display:block') < result.css.indexOf('display:grid'));
  assert.ok(result.css.indexOf('display:grid') < result.css.indexOf('display:none'));
  assert.ok(!result.css.includes('@dufesh-source'));
  assert.match(result.css, /@media\(max-width:760px\)\{\.tail\{color:red\}\}/u);
  const nested = transformCss('@dufesh-source "app/globals.css"{@media(max-width:760px){@dufesh-source "app/nested.css"{.nested{display:none}}}}');
  assert.ok(!nested.css.includes('@dufesh-source'));
  assert.match(nested.css, /@media\(max-width:760px\)\{\.nested\{display:none\}\}/u);
});

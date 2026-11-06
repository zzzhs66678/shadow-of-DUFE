import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const React = require('react');
const originalRuntime = require('react/jsx-runtime');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
const sharp = require('sharp');
const { SvgImage, buildSvgModel, serializeSvg, resolvePaint, UnsupportedSvgError } = require('./svg-image.cjs');
const runtime = require('./jsx-runtime.cjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const astCache = new Map();
async function sourceFile(relative) {
  if (!astCache.has(relative)) {
    const source = await fs.readFile(path.join(root, relative), 'utf8');
    astCache.set(relative, ts.createSourceFile(relative, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  }
  return astCache.get(relative);
}

// Compile only the trusted local artwork declaration. This deliberately tests
// the real website source rather than a hand-copied icon set that could drift.
function evaluate(source) {
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
  } });
  const exports = {};
  new Function('require', 'exports', outputText)(require, exports);
  return exports.default;
}

async function sourceFunction(relative, name) {
  const ast = await sourceFile(relative);
  const node = ast.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  assert.ok(node, `original ${name} still exists`);
  return evaluate(`${node.getText(ast)}\nexport default ${name};`);
}

async function sourceSvg(relative, index) {
  const ast = await sourceFile(relative);
  const roots = [];
  const visit = node => {
    if ((ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'svg') || (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'svg')) roots.push(node);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  assert.ok(roots[index], `original SVG ${relative} #${index} still exists`);
  return evaluate(`export default (${roots[index].getText(ast)});`);
}

function findSvg(element) {
  if (!React.isValidElement(element)) return null;
  if (element.type === 'svg') return element;
  for (const child of React.Children.toArray(element.props.children)) {
    const result = findSvg(child);
    if (result) return result;
  }
  return null;
}

const fixturePromise = (async () => {
  const [UiIcon, GalleryIcon, StudyDoodle, Wordmark, MomoMark] = await Promise.all([
    sourceFunction('app/DufeHubV2.tsx', 'UiIcon'),
    sourceFunction('app/CampusAlbum.tsx', 'GalleryIcon'),
    sourceFunction('app/competitions/StudyDoodle.tsx', 'StudyDoodle'),
    sourceFunction('app/DufeHubV2.tsx', 'Wordmark'),
    sourceFunction('app/community/MomoMark.tsx', 'MomoMark'),
  ]);
  const cases = [
    ...['home', 'schedule', 'rooms', 'catalog', 'search', 'user'].map(name => ({ name: `nav-${name}`, element: UiIcon({ name }) })),
    ...['close', 'grid', 'back', 'expand'].map(kind => ({ name: `gallery-${kind}`, element: GalleryIcon({ kind }) })),
    ...['数学', '英语', '创意设计'].map(kind => ({ name: `doodle-${kind}`, element: StudyDoodle({ kind, className: 'source-doodle-class' }) })),
    { name: 'wordmark', element: findSvg(Wordmark()) },
    { name: 'momo', element: MomoMark({ className: 'source-momo-class' }) },
    { name: 'summary-chevron', element: await sourceSvg('app/DufeHubV2.tsx', 2) },
    { name: 'wall-entry', element: await sourceSvg('app/community/WallEntry.tsx', 0) },
  ];
  assert.equal(cases.length, 17);
  cases.forEach(fixture => assert.equal(fixture.element?.type, 'svg', fixture.name));
  return cases;
})();

function svg(props = {}, children = originalRuntime.jsx('path', { d: 'M1 1h8v8H1Z' })) {
  return { viewBox: '0 0 10 10', fill: 'none', stroke: 'currentColor', ...props, children };
}

test('automatic JSX runtime proxies the React ABI and intercepts only svg', () => {
  const children = originalRuntime.jsx('path', { d: 'M0 0h1v1Z' });
  assert.equal(runtime.Fragment, originalRuntime.Fragment);
  const ordinary = runtime.jsx('button', { children: 'x', disabled: true }, 'button-key');
  assert.equal(ordinary.type, 'button');
  assert.equal(ordinary.key, 'button-key');
  assert.equal(ordinary.props.disabled, true);
  const adapted = runtime.jsxs('svg', svg({}, children), 'art-key');
  assert.equal(adapted.type, SvgImage);
  assert.equal(adapted.key, 'art-key');
  assert.equal(adapted.props.svgProps.children, children);
  assert.doesNotThrow(() => renderToStaticMarkup(adapted));
});

test('all 17 actual website variants produce alpha-mask assets and keep paint semantics', async () => {
  for (const fixture of await fixturePromise) {
    const model = buildSvgModel(fixture.element.props);
    assert.ok(model.layers.length > 0, fixture.name);
    for (const layer of model.layers) {
      assert.match(layer.url, /^url\("data:image\/svg\+xml,%3Csvg/);
      assert.doesNotMatch(layer.svg, /currentColor|var\(|(?:href|src)=|<svg[^>]*>.*<svg/s);
      const raw = await sharp(Buffer.from(layer.svg)).resize(96, 96).ensureAlpha().raw().toBuffer();
      assert.ok(raw.some((value, index) => index % 4 === 3 && value > 0), `${fixture.name}: visible ${layer.paint}`);
    }
    if (!fixture.name.startsWith('doodle') && fixture.name !== 'wordmark') {
      assert.equal(model.layers.length, 1, fixture.name);
      assert.equal(model.layers[0].paint, 'currentColor', fixture.name);
    }
    assert.doesNotThrow(() => renderToStaticMarkup(React.createElement(SvgImage, { svgProps: fixture.element.props })));
  }
});

test('doodle colours and SVG paint order survive separate masks without flattening to black', async () => {
  for (const fixture of (await fixturePromise).filter(f => f.name.startsWith('doodle'))) {
    const model = buildSvgModel(fixture.element.props);
    const paints = new Set(model.layers.map(layer => resolvePaint(layer.paint, {})));
    for (const colour of ['#e8c66a', '#f3f0e8', '#211f1b']) assert.ok(paints.has(colour));
    if (fixture.name !== 'doodle-英语') assert.ok(paints.has('#a62126'));
    const serialized = serializeSvg(fixture.element.props);
    const direct = await sharp(Buffer.from(serialized)).resize(192, 192).ensureAlpha().raw().toBuffer();
    const composed = await compositeMasks(model, 192);
    // Sharp rasterizes each mask independently. Antialiasing at intersections may
    // differ by rounding, while opaque interior paint and geometry must agree.
    let opaqueCount = 0;
    let mismatched = 0;
    for (let p = 0; p < direct.length; p += 4) {
      if (direct[p + 3] !== 255 || composed[p + 3] !== 255) continue;
      opaqueCount++;
      if (Math.max(...[0, 1, 2].map(c => Math.abs(direct[p + c] - composed[p + c]))) > 6) mismatched++;
    }
    assert.ok(opaqueCount > 6000, fixture.name);
    assert.ok(mismatched / opaqueCount < 0.006, `${fixture.name}: ${mismatched}/${opaqueCount} pixel mismatch`);
  }
});

test('Wordmark preserves paper lines and inherited red/deep-red fill theme', async () => {
  const props = (await fixturePromise).find(f => f.name === 'wordmark').element.props;
  const model = buildSvgModel(props);
  assert.deepEqual(model.layers.map(layer => layer.paint), [
    'var(--dufesh-svg-fill, var(--accent, #a52325))', 'var(--paper, #f4f1e9)',
  ]);
  assert.match(serializeSvg(props), /fill="#a52325"/);
  assert.match(serializeSvg(props), /stroke="#f4f1e9"/);
  const footer = serializeSvg(props, { variables: { '--dufesh-svg-fill': 'var(--accent-deep)' } });
  assert.match(footer, /fill="#751719"/);
  assert.doesNotMatch(footer, /fill="#a52325"/);
});

test('root metadata, original CSS classes, viewBox ratio and source numeric dimensions survive', async () => {
  const cases = await fixturePromise;
  const momo = SvgImage({ svgProps: cases.find(f => f.name === 'momo').element.props });
  assert.equal(momo.type, 'span');
  assert.match(momo.props.className, /^source-momo-class h5-svg dufesh-svg$/);
  assert.equal(momo.props['data-dufesh-tag'], 'svg');
  assert.equal(momo.props['aria-label'], 'momo 小猫标志');
  assert.equal(momo.props.style.width, 18);
  assert.equal(momo.props.style.height, 18);
  const nav = SvgImage({ svgProps: cases[0].element.props });
  assert.equal(nav.props.style.width, undefined);
  assert.equal(nav.props.style.height, undefined);
  const viewport = nav.props.children;
  assert.equal(viewport.props.style.position, 'relative');
  assert.equal(viewport.props.children[0].props.style.paddingTop, '100%');
  assert.ok(viewport.props.children.slice(1).every(layer => layer.props.style.backgroundColor === 'currentColor'));
  const ratio = SvgImage({ svgProps: svg({ viewBox: '0 0 40 20', style: { color: '#a52325', padding: 6 } }) });
  assert.equal(ratio.props.children.props.children[0].props.style.paddingTop, '50%');
  assert.equal(ratio.props.style.padding, 6);
});

test('kbone retains the mask asset and live paint when its extraStyleList is configured', () => {
  const Style = require('./node_modules/miniprogram-render/src/node/style.js');
  const cache = require('./node_modules/miniprogram-render/src/util/cache.js');
  cache.setConfig({ optimization: { styleValueReduce: 0 } });
  const properties = ['maskImage', 'maskSize', 'maskPosition', 'maskRepeat', 'WebkitMaskImage', 'WebkitMaskSize', 'WebkitMaskPosition', 'WebkitMaskRepeat'];
  Style.$$initStyleList(properties);
  const rendered = SvgImage({ svgProps: svg() });
  const layerStyle = rendered.props.children.props.children[1].props.style;
  const style = new Style();
  for (const property of [...properties, 'backgroundColor']) style[property] = layerStyle[property];
  assert.equal(style.getPropertyValue('mask-image'), layerStyle.maskImage);
  assert.equal(style.WebkitMaskImage, layerStyle.WebkitMaskImage);
  assert.ok(style.cssText.includes(`mask-image:${layerStyle.maskImage};`));
  assert.ok(style.cssText.includes(`-webkit-mask-image:${layerStyle.WebkitMaskImage};`));
  assert.ok(style.cssText.includes('background-color:currentColor;'));
});

test('Fragments, local groups and escaped title text are accepted; no executable markup is emitted', () => {
  const props = svg({}, originalRuntime.jsxs(originalRuntime.Fragment, { children: [
    originalRuntime.jsx('title', { children: 'A <book> & "paper"' }),
    originalRuntime.jsx('g', { transform: 'translate(1 2)', children: originalRuntime.jsx('rect', { x: 0, y: 0, width: 4, height: 4, fill: '#a52325' }) }),
  ] }));
  const serialized = serializeSvg(props);
  assert.match(serialized, /<title>A &lt;book&gt; &amp; &quot;paper&quot;<\/title>/);
  assert.match(serialized, /transform="translate\(1 2\)"/);
  assert.doesNotMatch(serialized, /<book>/);
});

test('unsafe and unsupported SVG cannot cross the source boundary', () => {
  const bad = [
    svg({ onLoad() {} }),
    svg({ onload: 'alert(1)' }),
    svg({ dangerouslySetInnerHTML: { __html: '<path/>' } }),
    svg({}, originalRuntime.jsx('foreignObject', { children: originalRuntime.jsx('div', { children: 'x' }) })),
    svg({}, originalRuntime.jsx('use', { href: 'https://example.org/a.svg#x' })),
    svg({}, originalRuntime.jsx('path', { d: 'M0 0', 'xlink:href': '#x' })),
    svg({}, originalRuntime.jsx('path', { d: 'M0 0', onClick() {} })),
    svg({}, originalRuntime.jsx('path', { d: 'M0 0', fill: 'url(https://example.org/paint.svg)' })),
    svg({}, originalRuntime.jsx('path', { d: 'M0 0', fill: 'var(--paint, url(javascript:evil))' })),
    svg({}, originalRuntime.jsx('path', { d: 'M0 0"/><script>alert(1)</script>' })),
    svg({}, originalRuntime.jsx('svg', { viewBox: '0 0 1 1' })),
    svg({}, originalRuntime.jsx(() => originalRuntime.jsx('path', { d: 'M0 0' }), {})),
    svg({}, originalRuntime.jsx('path', { d: 'M0 0', className: 'unknown-theme' })),
    svg({}, originalRuntime.jsx('g', { opacity: 0.5, children: originalRuntime.jsx('path', { d: 'M0 0' }) })),
    svg({ style: { backgroundImage: 'url(https://example.org/external.svg)' } }),
    svg({ viewBox: '0 0 0 10' }),
  ];
  for (const props of bad) assert.throws(() => buildSvgModel(props), UnsupportedSvgError);
  assert.throws(() => serializeSvg(svg({ stroke: 'var(--dufesh-svg-stroke)' }), { variables: { '--dufesh-svg-stroke': 'var(--dufesh-svg-stroke)' } }), /cyclic/);
});

async function compositeMasks(model, size, options = {}) {
  const composites = [];
  for (const layer of model.layers) {
    const colour = resolvePaint(layer.paint, options);
    const mask = await sharp(Buffer.from(layer.svg)).resize(size, size).ensureAlpha().raw().toBuffer();
    const rgb = await sharp({ create: { width: 1, height: 1, channels: 4, background: colour } }).raw().toBuffer();
    for (let p = 0; p < mask.length; p += 4) [mask[p], mask[p + 1], mask[p + 2]] = rgb;
    composites.push({ input: mask, raw: { width: size, height: size, channels: 4 } });
  }
  return sharp({ create: { width: size, height: size, channels: 4, background: '#00000000' } }).composite(composites).raw().toBuffer();
}

test('optional source-artwork preview emits the exact 17 adapted variants', async t => {
  const previewDir = process.env.DUFESH_SVG_PREVIEW_DIR;
  if (!previewDir) { t.skip('Set DUFESH_SVG_PREVIEW_DIR to emit the Sharp preview artifacts'); return; }
  const cases = await fixturePromise;
  await fs.mkdir(previewDir, { recursive: true });
  const tiles = [];
  for (let index = 0; index < cases.length; index++) {
    const fixture = cases[index];
    const model = buildSvgModel(fixture.element.props);
    const raw = await compositeMasks(model, 96, { color: '#a52325' });
    const png = await sharp(raw, { raw: { width: 96, height: 96, channels: 4 } }).png().toBuffer();
    const filename = `${String(index + 1).padStart(2, '0')}-${fixture.name}.png`;
    await fs.writeFile(path.join(previewDir, filename), png);
    tiles.push({ input: png, left: (index % 6) * 120 + 12, top: Math.floor(index / 6) * 120 + 12 });
  }
  await sharp({ create: { width: 720, height: 360, channels: 4, background: '#e7e1d6' } }).composite(tiles).png().toFile(path.join(previewDir, 'svg-17-variants.png'));
  await fs.writeFile(path.join(previewDir, 'manifest.json'), JSON.stringify({
    renderer: 'Sharp alpha-mask composite; not WeChat simulator or device evidence',
    variants: cases.map(f => ({ name: f.name, paints: buildSvgModel(f.element.props).layers.map(layer => layer.paint) })),
  }, null, 2));
});

test('optional Chrome check preserves intrinsic ratio, icon padding and live theme colours', async t => {
  if (!process.env.DUFESH_SVG_BROWSER_LAYOUT) { t.skip('Set DUFESH_SVG_BROWSER_LAYOUT=1 for the Chrome layout check'); return; }
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 420, height: 260 }, deviceScaleFactor: 2 });
  const cases = await fixturePromise;
  const adapted = (name, overrides = {}) => renderToStaticMarkup(React.createElement(SvgImage, {
    svgProps: { ...cases.find(f => f.name === name).element.props, ...overrides },
  }));
  await page.setContent(`<!doctype html><style>
    * { box-sizing: border-box; } body { color:#1d1b18; background:#f4f1e9; }
    .width-only { width:38px; } .ui-icon { display:block; width:19px; height:19px; }
    .active .ui-icon { width:28px; height:28px; padding:6px; background:#a52325; color:white; }
    .wordmark .h5-svg { width:72px; height:72px; --dufesh-svg-fill:var(--accent); }
    footer .wordmark .h5-svg { --dufesh-svg-fill:var(--accent-deep); }
    :root { --accent:#a52325; --accent-deep:#751719; --paper:#f4f1e9; }
    section { display:inline-block; margin:8px; }
  </style><section id="ratio">${adapted('doodle-数学', { className: 'width-only' })}</section>
  <section id="active" class="active">${adapted('nav-home')}</section>
  <section id="momo">${adapted('momo')}</section>
  <footer><section class="wordmark" id="footer">${adapted('wordmark')}</section></footer>`);
  const measurements = await page.evaluate(() => {
    const metrics = id => {
      const root = document.querySelector(`#${id} .dufesh-svg`);
      const viewport = root.querySelector('.dufesh-svg-viewport');
      const rootBox = root.getBoundingClientRect();
      const viewportBox = viewport.getBoundingClientRect();
      const paints = [...root.querySelectorAll('.dufesh-svg-paint')].map(p => ({
        colour: getComputedStyle(p).backgroundColor, mask: getComputedStyle(p).maskImage,
      }));
      return { width: rootBox.width, height: rootBox.height, viewportWidth: viewportBox.width, viewportHeight: viewportBox.height, paints };
    };
    return { ratio: metrics('ratio'), active: metrics('active'), momo: metrics('momo'), footer: metrics('footer') };
  });
  assert.equal(measurements.ratio.width, 38);
  assert.equal(measurements.ratio.height, 38);
  assert.equal(measurements.active.width, 28);
  assert.equal(measurements.active.height, 28);
  assert.equal(measurements.active.viewportWidth, 16);
  assert.equal(measurements.active.viewportHeight, 16);
  assert.equal(measurements.active.paints[0].colour, 'rgb(255, 255, 255)');
  assert.equal(measurements.momo.width, 18);
  assert.equal(measurements.momo.height, 18);
  assert.equal(measurements.footer.paints[0].colour, 'rgb(117, 23, 25)');
  assert.equal(measurements.footer.paints[1].colour, 'rgb(244, 241, 233)');
  for (const result of Object.values(measurements)) for (const layer of result.paints) assert.match(layer.mask, /^url\("data:image\/svg\+xml,/);
  if (process.env.DUFESH_SVG_PREVIEW_DIR) {
    await page.screenshot({ path: path.join(process.env.DUFESH_SVG_PREVIEW_DIR, 'svg-layout-chrome.png') });
    await fs.writeFile(path.join(process.env.DUFESH_SVG_PREVIEW_DIR, 'chrome-layout.json'), JSON.stringify({ renderer: 'Chrome; not WeChat simulator or device evidence', measurements }, null, 2));
  }
});

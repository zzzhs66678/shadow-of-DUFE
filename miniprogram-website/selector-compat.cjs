'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- Webpack and kbone consume these CommonJS entry points. */

const { createHash } = require('node:crypto');
const postcss = require('postcss');
const selectorParser = require('postcss-selector-parser');
const { RawSource } = require('webpack-sources');

const PREFIX = 'wxcompat_';
const BRIDGED = new Set([':is', ':where', ':not', ':has', ':root', ':host', ':disabled', ':enabled', ':checked',
  ':first-child', ':last-child', ':only-child', ':first-of-type', ':last-of-type', ':only-of-type',
  ':nth-child', ':nth-last-child', ':nth-of-type', ':nth-last-of-type', ':empty',
  ':hover', ':active', ':focus', ':focus-visible', ':focus-within']);
const KEPT = new Set(['::before', '::after', '::placeholder']);
function hash(value) { return createHash('sha256').update(value).digest('hex').slice(0, 16); }
function canonical(selector) { return selectorParser().processSync(selector, { lossless: false }).trim(); }
function keyframeRule(rule) { return rule.parent?.type === 'atrule' && /keyframes$/iu.test(rule.parent.name); }
function restoreSourceOrder(root) {
  const priority = new Map([['app/globals.css', 0], ['app/product-system.css', 1], ['app/red-access-system.css', 2]]);
  const sourceName = rule => {
    let name;
    try { name = JSON.parse(rule.params); } catch { throw new Error('Invalid private CSS source marker.'); }
    if (typeof name !== 'string' || !name) throw new Error('Invalid private CSS source name.');
    return name.replaceAll('\\', '/').replace(/^\.\//u, '');
  };
  const groups = root.nodes.map((node, index) => {
    const marked = node.type === 'atrule' && node.name === 'dufesh-source';
    const source = marked ? sourceName(node) : null;
    return { source, index, rank: priority.get(source) ?? 3, nodes: marked ? [...node.nodes || []] : [node] };
  });
  if (!groups.some(group => group.source)) return [];
  groups.sort((a, b) => a.rank - b.rank || a.index - b.index);
  root.removeAll();
  const order = [];
  for (const group of groups) {
    if (group.source) order.push(group.source);
    root.append(group.nodes);
  }
  // Private markers must never leak to WXSS, including any marker enclosed by
  // an existing media/supports context. Keep that context in place.
  root.walkAtRules('dufesh-source', rule => {
    sourceName(rule);
    rule.replaceWith(rule.nodes || []);
  });
  return order;
}

// Input is the extracted, already-hashed CSS. This intentionally does not
// reimplement selector matching or rewrite the site's declarations/layout.
function transformCss(source, options = {}) {
  const root = postcss.parse(source);
  const sourceOrder = restoreSourceOrder(root);
  const manifest = [];
  const known = new Map();
  const report = { rules: 0, selectors: 0, transformedSelectors: 0, conditions: 0,
    sourceOrder, droppedSelectors: [], semanticDifferences: [], mediaQueries: 0, supportsBlocks: 0 };
  const parsedRules = new WeakMap();
  let maximumAtoms = 0;
  root.walkRules(rule => {
    if (keyframeRule(rule)) return;
    const parsed = selectorParser().astSync(rule.selector);
    parsedRules.set(rule, parsed);
    for (const selector of parsed.nodes) {
      let atoms = 0;
      selector.walk(node => { if (!['selector', 'root', 'combinator', 'comment'].includes(node.type)) atoms++; });
      maximumAtoms = Math.max(maximumAtoms, atoms);
    }
  });
  const idClassWeight = maximumAtoms + 1;
  report.maximumSelectorAtoms = maximumAtoms;
  report.idClassWeight = idClassWeight;
  const notices = new Set();
  function notice(kind, detail) {
    const key = `${kind}:${detail}`;
    if (!notices.has(key)) { notices.add(key); report.semanticDifferences.push({ kind, detail }); }
  }
  function alias(selector, rootMirror = false) {
    const normalized = canonical(selector.replace(/:host\b/gu, ':root'));
    const name = `${PREFIX}${hash(normalized)}`;
    const existing = known.get(name);
    if (existing && existing.selector !== normalized) throw new Error('Selector compatibility hash collision');
    if (existing) existing.rootMirror ||= rootMirror;
    else { const entry = { name, selector: normalized, rootMirror }; known.set(name, entry); manifest.push(entry); }
    return selectorParser.className({ value: name });
  }
  root.walkAtRules(rule => {
    if (rule.name === 'media') report.mediaQueries++;
    if (rule.name === 'supports') { report.supportsBlocks++; notice('supports-unverified', rule.params); }
  });
  root.walkRules(rule => {
    if (keyframeRule(rule)) return;
    report.rules++;
    const parsed = parsedRules.get(rule);
    let hasSvg = false;
    parsed.walkTags(node => { if (node.value.toLowerCase() === 'svg') hasSvg = true; });
    if (hasSvg) {
      for (const declaration of [...rule.nodes]) {
        if (declaration.type === 'decl' && ['fill', 'stroke'].includes(declaration.prop)) {
          declaration.cloneAfter({ prop: `--dufesh-svg-${declaration.prop}` });
        }
      }
    }
    const output = [];
    for (const selector of [...parsed.nodes]) {
      report.selectors++;
      const before = selector.toString();
      let unknown = null;
      selector.walkPseudos(node => { if (!BRIDGED.has(node.value) && !KEPT.has(node.value)) unknown ||= node.value; });
      if (unknown) { report.droppedSelectors.push({ selector: before, reason: `Unsupported browser pseudo ${unknown}` }); continue; }
      let hasGeneralSibling = false;
      selector.walkCombinators(node => { if (node.value.trim() === '~') hasGeneralSibling = true; });
      if (hasGeneralSibling) {
        const pseudoElements = [];
        selector.walkPseudos(node => { if (KEPT.has(node.value)) pseudoElements.push(node); });
        if (pseudoElements.some(node => node.parent !== selector)) {
          report.droppedSelectors.push({ selector: before, reason: 'Nested pseudo-element in general-sibling selector' }); continue;
        }
        const trailing = pseudoElements.map(node => node.toString()).join('');
        pseudoElements.forEach(node => node.remove());
        const bridge = alias(selector.toString(), /:root\b|\bhtml\b/u.test(selector.toString()));
        output.push(`${bridge}${trailing}`);
        report.transformedSelectors++;
        notice('specificity', 'A general-sibling selector becomes one runtime-matched class; original cascade specificity can differ.');
        continue;
      }
      // The logical html node has no rendered host in kbone. Match its entire
      // compound on html, then mirror only this bridge class onto the body host.
      const compounds = [];
      let compound = [];
      for (const node of [...selector.nodes]) {
        if (node.type === 'combinator') { compounds.push(compound); compound = []; }
        else compound.push(node);
      }
      compounds.push(compound);
      for (const nodes of compounds) {
        if (!nodes.some(node => node.type === 'tag' && node.value.toLowerCase() === 'html' ||
            node.type === 'pseudo' && [':root', ':host'].includes(node.value))) continue;
        const hostNodes = nodes.filter(node => !(node.type === 'pseudo' && node.value.startsWith('::')));
        if (!hostNodes.length) continue;
        const bridge = alias(hostNodes.map(node => node.toString()).join(''), true);
        // Preserve the class-level weight of the site's actual root/theme
        // compounds, so spring tokens still beat later plain-root defaults.
        // Tag/id and functional maximum/zero specificity remain reported gaps.
        const classWeight = Math.max(1, hostNodes.reduce((weight, node) => weight + (node.type === 'id' ? idClassWeight :
          node.type === 'class' || node.type === 'attribute' || node.type === 'pseudo' && [':root', ':host'].includes(node.value) ? 1 : 0), 0));
        hostNodes[0].replaceWith(bridge);
        hostNodes.slice(1).forEach(node => node.remove());
        for (let index = 1; index < classWeight; index++) selector.insertAfter(bridge, bridge.clone());
        notice('root-host', 'Logical html/root conditions are mirrored to the rendered body host; page-level styling requires separate verification.');
      }
      // A replaced functional pseudo is one atomic condition. Do not lower its
      // children separately: css-select evaluates their actual original meaning.
      function lower(container) {
        for (const node of [...container.nodes]) {
          if (node.type === 'id' || node.type === 'universal' || node.type === 'attribute' || node.type === 'pseudo' && BRIDGED.has(node.value)) {
            if (node.type === 'universal') notice('specificity', 'Universal selectors become one runtime-matched class; zero specificity is increased to class specificity.');
            if (node.type === 'id') notice('specificity', `ID atoms use ${idClassWeight} repetitions of one runtime class, exceeding the maximum ${maximumAtoms} atoms in this CSS asset. This preserves dominance over ordinary class-only branches here, not general CSS ID specificity.`);
            if (node.type === 'pseudo' && [':is', ':where', ':not', ':has'].includes(node.value)) {
              notice('specificity', `${node.value} becomes one class; zero/max-argument specificity is not preserved exactly.`);
            }
            if (node.type === 'pseudo' && [':hover', ':active', ':focus-visible', ':focus-within'].includes(node.value)) {
              notice('interaction-state', `${node.value} follows actual focus/pointer events; keyboard modality is an approximation.`);
            }
            const weight = node.type === 'id' ? idClassWeight : 1;
            const bridge = alias(node.toString());
            node.replaceWith(bridge);
            for (let index = 1; index < weight; index++) container.insertAfter(bridge, bridge.clone());
          }
        }
      }
      lower(selector);
      selector.walkTags(node => { if (node.value.toLowerCase() === 'svg') node.replaceWith(selectorParser.className({ value: 'h5-svg' })); });
      const after = selector.toString();
      if (after !== before) report.transformedSelectors++;
      output.push(after);
    }
    if (output.length) rule.selector = output.join(',\n');
    else rule.remove();
  });
  report.conditions = manifest.length;
  if (options.onReport) options.onReport(report);
  return { css: root.toString(), manifest, report };
}

class SelectorCompatPlugin {
  constructor(options = {}) { this.options = options; }
  apply(compiler) {
    compiler.hooks.emit.tap('SelectorCompatPlugin', compilation => {
      const entries = new Map(), reports = [];
      for (const [filename, asset] of Object.entries(compilation.assets)) {
        if (!/\.(?:css|wxss)$/iu.test(filename)) continue;
        const result = transformCss(String(asset.source()));
        compilation.assets[filename] = new RawSource(result.css);
        for (const entry of result.manifest) {
          const existing = entries.get(entry.name);
          if (existing) existing.rootMirror ||= entry.rootMirror;
          else entries.set(entry.name, entry);
        }
        reports.push({ asset: filename, ...result.report });
      }
      const manifest = [...entries.values()];
      const payload = JSON.stringify(manifest).replace(/</gu, '\\u003c');
      for (const filename of this.options.scriptAssets || ['home.js']) {
        const asset = compilation.assets[filename];
        if (!asset) throw new Error(`Missing selector bootstrap asset: ${filename}`);
        // MpPlugin has already wrapped chunks during compilation, but has not
        // yet regex-rewritten the CSS in its emit hook. Keep this plugin first.
        compilation.assets[filename] = new RawSource(`${asset.source()}\n;{const previous=module.exports;module.exports=function(window,document){window.__dufeshSelectorRules=${payload};return previous.apply(this,arguments);};}\n`);
      }
      compilation.assets[this.options.reportAsset || 'selector-compat-report.json'] = new RawSource(JSON.stringify({ manifest, reports }, null, 2));
    });
  }
}

module.exports = { SelectorCompatPlugin, transformCss };

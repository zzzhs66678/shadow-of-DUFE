'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- This runtime is imported by the CommonJS kbone page bundle. */

const { compile } = require('css-select');
const installs = new WeakMap();
const children = node => Array.from(node?.childNodes || []);
const isTag = node => node?.nodeType === 1;
function allElements(root) {
  const result = [];
  const walk = node => { if (isTag(node)) result.push(node); for (const child of children(node)) walk(child); };
  if (root) walk(root);
  return result;
}
function under(node, ancestor) { for (let current = node; current; current = current.parentNode) if (current === ancestor) return true; return false; }

function installSelectorCompat(window, document, manifest = []) {
  installs.get(document)?.dispose();
  if (!Array.isArray(manifest) || !document?.documentElement || typeof window.$$addAspect !== 'function') {
    throw new TypeError('Selector compatibility requires a real kbone document and manifest.');
  }
  const names = new Set();
  for (const entry of manifest) {
    if (!/^wxcompat_[0-9a-f]{16}$/u.test(entry?.name || '') || typeof entry.selector !== 'string') throw new TypeError('Invalid selector compatibility condition.');
    names.add(entry.name);
  }
  let active = true, flushing = false, queued = false, focused = null, keyboard = false;
  const hovered = new Set(), pressed = new Set(), aspects = [], events = [];
  const root = document.documentElement;
  let previous = new Set();
  const attribute = (node, name) => {
    if (name === 'class') {
      const value = String(node.className || '').split(/\s+/u).filter(name => name && !names.has(name)).join(' ');
      return value || undefined;
    }
    const value = node.getAttribute?.(name);
    if (value === undefined || value === null || value === false) return undefined;
    return value === true ? '' : String(value);
  };
  const adapter = {
    isTag, getChildren: children, getParent: node => node?.parentNode || null,
    getName: node => String(node.getAttribute?.('data-dufesh-tag') || node.tagName || '').toLowerCase(), getAttributeValue: attribute,
    hasAttrib: (node, name) => attribute(node, name) !== undefined,
    getSiblings: node => node.parentNode ? children(node.parentNode) : [node],
    getText: node => node.nodeType === 3 ? String(node.textContent ?? node.nodeValue ?? '') : children(node).map(child => adapter.getText(child)).join(''),
    removeSubsets: nodes => nodes.filter((node, index) => nodes.indexOf(node) === index && !nodes.some(other => other !== node && under(node.parentNode, other))),
    isHovered: node => hovered.has(node), isActive: node => pressed.has(node),
  };
  const focus = () => focused || (isTag(document.activeElement) ? document.activeElement : null);
  const options = { adapter, cacheResults: false, pseudos: {
    root: node => node === root,
    focus: node => node === focus(),
    'focus-visible': node => keyboard && node === focus(),
    'focus-within': node => Boolean(focus() && under(focus(), node)),
  } };
  const rules = manifest.map(entry => ({ ...entry, matches: compile(entry.selector, options) }));
  const baseClasses = node => String(node.className || '').split(/\s+/u).filter(name => name && !names.has(name));
  const strip = node => {
    const value = baseClasses(node).join(' ');
    if (String(node.className || '') !== value) node.className = value;
  };
  function flush() {
    if (!active || flushing) return { nodes: 0, changed: 0 };
    queued = false; flushing = true;
    const nodes = allElements(root), current = new Set(nodes);
    let changed = 0;
    try {
      for (const node of previous) if (!current.has(node)) strip(node);
      for (const node of [...hovered]) if (!current.has(node)) hovered.delete(node);
      for (const node of [...pressed]) if (!current.has(node)) pressed.delete(node);
      if (focused && !current.has(focused)) focused = null;
      const rootMatches = new Set(rules.filter(rule => rule.rootMirror && rule.matches(root)).map(rule => rule.name));
      // Compute every match before changing classes. Synthetic aliases are not
      // allowed to alter another condition's view of the original DOM this pass.
      const updates = nodes.map(node => {
        const applicable = rules.filter(rule => rule.matches(node) || node === document.body && rootMatches.has(rule.name)).map(rule => rule.name);
        return [node, [...baseClasses(node), ...applicable].join(' ')];
      });
      for (const [node, next] of updates) if (String(node.className || '') !== next) { node.className = next; changed++; }
      previous = current;
    } finally { flushing = false; }
    return { nodes: nodes.length, changed };
  }
  function schedule() {
    if (!active || flushing || queued) return;
    queued = true;
    Promise.resolve().then(() => { if (queued && active) flush(); });
  }
  function aspect(descriptor) {
    const callback = function() { const node = this.$_element || this; if (node.ownerDocument === document) schedule(); };
    window.$$addAspect(descriptor, callback); aspects.push([descriptor, callback]);
  }
  // Public kbone aspects cover attribute APIs, including booleans and changes
  // on detached nodes. The actual tree event covers class/property and subtrees.
  aspect('element.setAttribute.after'); aspect('element.removeAttribute.after');
  aspect('element.attribute.set.after'); aspect('element.attribute.remove.after');
  aspect('textNode.$_triggerParentUpdate.after');
  function listen(target, name, callback, capture = true) { target.addEventListener(name, callback, capture); events.push([target, name, callback, capture]); }
  listen(window, '$$domTreeUpdate', schedule, false);
  listen(root, '$$domNodeUpdate', schedule, false);
  const chain = (set, node) => { set.clear(); for (let current = node; isTag(current); current = current.parentNode) set.add(current); };
  listen(root, 'focus', event => { focused = event.target; schedule(); });
  listen(root, 'focusin', event => { focused = event.target; schedule(); });
  listen(root, 'blur', event => { if (focused === event.target) focused = null; schedule(); });
  listen(root, 'focusout', event => { if (focused === event.target) focused = null; schedule(); });
  listen(root, 'keydown', () => { keyboard = true; schedule(); });
  listen(root, 'mouseover', event => { chain(hovered, event.target); schedule(); });
  listen(root, 'mouseout', () => { hovered.clear(); schedule(); });
  listen(root, 'touchstart', event => { keyboard = false; chain(pressed, event.target); schedule(); });
  listen(root, 'touchend', () => { pressed.clear(); schedule(); });
  listen(root, 'touchcancel', () => { pressed.clear(); schedule(); });
  // The website updates documentElement.dataset.term directly, which kbone
  // stores in a plain object without a mutation event. Proxy just this document's
  // logical root; do not change global DOM prototypes or invent geometry.
  const originalDatasetDescriptor = Object.getOwnPropertyDescriptor(root, 'dataset');
  const dataset = root.dataset;
  const datasetProxy = new Proxy(dataset, {
    set(target, key, value) { const changed = target[key] !== value; target[key] = value; if (changed) schedule(); return true; },
    deleteProperty(target, key) { const exists = Object.hasOwn(target, key); delete target[key]; if (exists) schedule(); return true; },
  });
  Object.defineProperty(root, 'dataset', { configurable: true, get: () => datasetProxy });
  const controller = {
    flush,
    dispose() {
      if (!active) return;
      active = false; queued = false; flushing = true;
      for (const [target, name, callback, capture] of events) target.removeEventListener(name, callback, capture);
      for (const [descriptor, callback] of aspects) window.$$removeAspect(descriptor, callback);
      for (const node of new Set([...previous, ...allElements(root)])) strip(node);
      if (originalDatasetDescriptor) Object.defineProperty(root, 'dataset', originalDatasetDescriptor);
      else delete root.dataset;
      previous.clear(); hovered.clear(); pressed.clear();
      if (installs.get(document) === controller) installs.delete(document);
    },
  };
  installs.set(document, controller);
  flush();
  return controller;
}

module.exports = { installSelectorCompat };

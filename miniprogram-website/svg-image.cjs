/* eslint-disable @typescript-eslint/no-require-imports -- Shared CommonJS adapter for webpack and the mini-program runtime. */
'use strict';

const React = require('react');
const { jsx, jsxs } = require('react/jsx-runtime');

/*
 * Original local SVG JSX -> alpha-mask assets. A mask per consecutive paint
 * operation preserves both SVG painter order and live CSS colours. In particular,
 * currentColor follows selected navigation buttons, while the doodle keeps its
 * separate paper, yellow, red and ink paints. Masking an inner viewport also keeps
 * the original SVG element's background, border and padding outside the artwork.
 *
 * This is deliberately a small local-artwork adapter, not a general SVG renderer.
 * There are no URLs, scripts, external resources, SVG stylesheets, gradients,
 * nested SVGs, filters or arbitrary components. New unsupported artwork fails
 * explicitly instead of silently losing shape/colour. Real WeChat mask rendering
 * still needs the platform acceptance check; the tests use Sharp and React DOM.
 */

const SHAPES = new Set(['path', 'circle', 'rect', 'ellipse', 'line', 'polyline', 'polygon']);
const GEOMETRY = new Set(['d', 'cx', 'cy', 'r', 'x', 'y', 'width', 'height', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'points']);
const PRESENTATION = new Set(['fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'strokeMiterlimit', 'strokeDasharray', 'strokeDashoffset', 'fillRule', 'clipRule', 'fillOpacity', 'strokeOpacity']);
const METADATA = new Set(['className', 'id', 'role', 'aria-hidden', 'aria-label', 'focusable']);
const ROOT_ONLY = new Set(['viewBox', 'preserveAspectRatio', 'style', 'ref']);
const XML_NAMES = { className: 'class', strokeWidth: 'stroke-width', strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin', strokeMiterlimit: 'stroke-miterlimit', strokeDasharray: 'stroke-dasharray', strokeDashoffset: 'stroke-dashoffset', fillRule: 'fill-rule', clipRule: 'clip-rule', fillOpacity: 'fill-opacity', strokeOpacity: 'stroke-opacity' };
const DEFAULT_VARIABLES = Object.freeze({
  '--dufe-paper': '#f4f1e9', '--dufe-ink': '#1d1b18', '--dufe-red': '#a52325', '--dufe-red-deep': '#751719',
  '--paper': '#f4f1e9', '--accent': '#a52325', '--accent-deep': '#751719',
  '--competition-paper': '#f3f0e8', '--competition-ink': '#211f1b', '--competition-red': '#a62126', '--competition-yellow': '#e8c66a',
});
const MAX_NODES = 128;
const MAX_ATTRIBUTE = 8192;

class UnsupportedSvgError extends Error {
  constructor(reason) { super(`Unsupported local SVG: ${reason}`); this.name = 'UnsupportedSvgError'; }
}
const reject = reason => { throw new UnsupportedSvgError(reason); };
const escapeXml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

function primitive(value, name) {
  if (typeof value !== 'string' && typeof value !== 'number') reject(`${name} must be a string or number`);
  if (typeof value === 'number' && !Number.isFinite(value)) reject(`${name} must be finite`);
  const text = String(value);
  if (text.length > MAX_ATTRIBUTE || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) reject(`invalid ${name}`);
  return text;
}

function paint(value, depth = 0) {
  const text = primitive(value, 'paint').trim();
  if (depth > 8) reject('paint variables are too deeply nested');
  // Opaque website paint vocabulary only. Alpha belongs in fill/strokeOpacity.
  if (/^(none|currentColor|transparent|black|white)$/i.test(text) || /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(text)) return text;
  const variable = /^var\(\s*(--[a-z][a-z\d-]*)(?:\s*,\s*(.+))?\s*\)$/i.exec(text);
  if (variable) {
    if (variable[2]) paint(variable[2].trim(), depth + 1);
    return text;
  }
  reject(`unsupported paint ${text.slice(0, 80)}`);
}

function numberList(value, name) {
  const text = primitive(value, name).trim();
  if (!text || !/^[\d\s.,eE+\-]+$/.test(text) || text.split(/[\s,]+/).some(n => !Number.isFinite(Number(n)))) reject(`invalid ${name}`);
  return text;
}

function checkedAttribute(name, value) {
  if (name === 'fill' || name === 'stroke') return paint(value);
  if (name === 'd') {
    const text = primitive(value, name);
    if (!/^[MmZzLlHhVvCcSsQqTtAa\d\s.,eE+\-]*$/.test(text)) reject('invalid path data');
    return text;
  }
  if (name === 'transform') {
    const text = primitive(value, name);
    if (!/^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([\d\s.,eE+\-]+\)\s*)+$/.test(text)) reject('invalid transform');
    return text;
  }
  if (name === 'strokeLinecap' && !['butt', 'round', 'square'].includes(value)) reject('invalid strokeLinecap');
  if (name === 'strokeLinejoin' && !['miter', 'round', 'bevel'].includes(value)) reject('invalid strokeLinejoin');
  if ((name === 'fillRule' || name === 'clipRule') && !['nonzero', 'evenodd'].includes(value)) reject(`invalid ${name}`);
  if (['strokeLinecap', 'strokeLinejoin', 'fillRule', 'clipRule'].includes(name)) return value;
  if (name === 'strokeDasharray' && value === 'none') return value;
  if (GEOMETRY.has(name) || PRESENTATION.has(name) || name === 'opacity') return numberList(value, name);
  return primitive(value, name);
}

function validateProps(props, root = false) {
  const clean = {};
  for (const [name, value] of Object.entries(props || {})) {
    if (value == null || name === 'children' || name === 'key') continue;
    if (/^on/i.test(name) || /href|src|innerHTML/i.test(name)) reject(`unsafe ${name}`);
    if (!(GEOMETRY.has(name) || PRESENTATION.has(name) || METADATA.has(name) || name === 'transform' || name === 'opacity' || (root && ROOT_ONLY.has(name)))) reject(`unknown attribute ${name}`);
    if (name === 'style' || name === 'ref') {
      if (name === 'ref') continue; // React's root ref is forwarded, never serialized.
      if (!root || typeof value !== 'object' || Array.isArray(value)) reject('invalid root style');
      for (const [property, styleValue] of Object.entries(value)) {
        if (/url\s*\(|expression\s*\(|javascript:|[<>]/i.test(String(styleValue))) reject(`unsafe style ${property}`);
      }
      continue;
    }
    if (typeof value === 'boolean' && (name === 'aria-hidden' || name === 'focusable')) clean[name] = String(value);
    else clean[name] = checkedAttribute(name, value);
  }
  return clean;
}

function xmlAttributes(attributes) {
  return Object.entries(attributes).map(([name, value]) => ` ${XML_NAMES[name] || name}="${escapeXml(value)}"`).join('');
}

function resolvePaint(value, options, trail = []) {
  if (value === 'currentColor') return paint(options.color || DEFAULT_VARIABLES['--dufe-ink']);
  const variable = /^var\(\s*(--[a-z][a-z\d-]*)(?:\s*,\s*(.+))?\s*\)$/i.exec(value);
  if (!variable) return value;
  if (trail.includes(variable[1])) reject('cyclic preview colour variable');
  const next = options.variables?.[variable[1]] ?? DEFAULT_VARIABLES[variable[1]] ?? variable[2];
  if (next == null) reject(`unresolved preview variable ${variable[1]}`);
  return resolvePaint(paint(next), options, [...trail, variable[1]]);
}

function parseArtwork(svgProps) {
  const root = validateProps(svgProps, true);
  const viewBox = numberList(root.viewBox || '0 0 24 24', 'viewBox');
  const box = viewBox.split(/[\s,]+/).map(Number);
  if (box.length !== 4 || box[2] <= 0 || box[3] <= 0) reject('viewBox must have positive width and height');
  if (root.preserveAspectRatio && !/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?)$/.test(root.preserveAspectRatio)) reject('unsupported preserveAspectRatio');
  let count = 0;
  let title = '';
  let wordmark = false;
  const shapes = [];
  function visit(children, inherited, transforms, parent = 'svg') {
    React.Children.forEach(children, child => {
      if (child == null || typeof child === 'boolean') return;
      if (typeof child === 'string' || typeof child === 'number') {
        if (String(child).trim()) reject('text is only allowed inside title');
        return;
      }
      if (!React.isValidElement(child)) reject('invalid child');
      if (++count > MAX_NODES) reject('too many artwork nodes');
      if (child.type === React.Fragment) { visit(child.props.children, inherited, transforms, parent); return; }
      const tag = child.type;
      if (typeof tag !== 'string' || (!SHAPES.has(tag) && tag !== 'g' && tag !== 'title')) reject(`element ${String(tag)}`);
      const own = validateProps(child.props);
      if (tag === 'title') {
        if (parent !== 'svg') reject('title must be a root child');
        const bits = React.Children.toArray(child.props.children);
        if (bits.some(bit => typeof bit !== 'string' && typeof bit !== 'number')) reject('title must be plain text');
        title += bits.map(bit => primitive(bit, 'title')).join('');
        return;
      }
      if (own.className) {
        if (own.className !== 'mark-line' || tag !== 'path') reject(`unsupported internal class ${own.className}`);
        wordmark = true;
        own.fill = 'none'; own.stroke = 'var(--paper, #f4f1e9)'; own.strokeLinecap = 'round'; own.strokeWidth = '2';
      }
      const next = { ...inherited };
      for (const name of PRESENTATION) if (own[name] != null) next[name] = own[name];
      const nextTransforms = own.transform ? [...transforms, own.transform] : transforms;
      if (tag === 'g') {
        if (own.opacity != null && Number(own.opacity) !== 1) reject('group opacity needs a compositing renderer');
        visit(child.props.children, next, nextTransforms, tag);
        return;
      }
      if (React.Children.count(child.props.children)) reject('shape elements must be empty');
      const attributes = { ...next };
      for (const name of GEOMETRY) if (own[name] != null) attributes[name] = own[name];
      if (nextTransforms.length) attributes.transform = nextTransforms.join(' ');
      if (own.opacity != null) attributes.opacity = own.opacity;
      shapes.push({ tag, attributes });
    });
  }
  const inherited = { fill: root.fill || 'var(--dufesh-svg-fill, #000)', stroke: root.stroke || 'var(--dufesh-svg-stroke, none)' };
  for (const name of PRESENTATION) if (root[name] != null) inherited[name] = root[name];
  visit(svgProps.children, inherited, root.transform ? [root.transform] : []);
  if (!shapes.length) reject('artwork has no shapes');
  // The original book mark's inherited fill comes from .wordmark svg, including
  // the deeper footer red. CSS compatibility mirrors that rule into this token.
  if (wordmark && !root.fill) for (const shape of shapes) {
    if (shape.attributes.fill === 'var(--dufesh-svg-fill, #000)') shape.attributes.fill = 'var(--dufesh-svg-fill, var(--accent, #a52325))';
  }
  return { root, viewBox, box, title, shapes };
}

function svgDocument(artwork, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${escapeXml(artwork.viewBox)}"${artwork.root.preserveAspectRatio ? ` preserveAspectRatio="${escapeXml(artwork.root.preserveAspectRatio)}"` : ''}>${body}</svg>`;
}

function serializeSvg(svgProps, options = {}) {
  const artwork = parseArtwork(svgProps);
  const body = artwork.shapes.map(({ tag, attributes }) => {
    const resolved = { ...attributes, fill: resolvePaint(attributes.fill, options), stroke: resolvePaint(attributes.stroke, options) };
    return `<${tag}${xmlAttributes(resolved)}/>`;
  }).join('');
  return svgDocument(artwork, artwork.title ? `<title>${escapeXml(artwork.title)}</title>${body}` : body);
}

function buildSvgModel(svgProps) {
  const artwork = parseArtwork(svgProps);
  const layers = [];
  for (const { tag, attributes } of artwork.shapes) {
    for (const kind of ['fill', 'stroke']) {
      const colour = attributes[kind];
      // A default inherited stroke fallback is none. Keeping a hidden mask layer
      // for it would paint black because background-color cannot be "none".
      if (colour === 'none' || colour === 'transparent' || colour === 'var(--dufesh-svg-stroke, none)') continue;
      const maskAttributes = { ...attributes, fill: kind === 'fill' ? '#fff' : 'none', stroke: kind === 'stroke' ? '#fff' : 'none' };
      const element = `<${tag}${xmlAttributes(maskAttributes)}/>`;
      const previous = layers[layers.length - 1];
      if (previous?.paint === colour) previous.body += element;
      else layers.push({ paint: colour, body: element });
    }
  }
  for (const layer of layers) {
    layer.svg = svgDocument(artwork, layer.body);
    layer.url = `url("data:image/svg+xml,${encodeURIComponent(layer.svg)}")`;
    delete layer.body;
  }
  return { viewBox: artwork.viewBox, aspectRatio: artwork.box[3] / artwork.box[2], title: artwork.title, layers };
}

function SvgImage({ svgProps }) {
  const model = buildSvgModel(svgProps);
  const outer = {};
  for (const name of ['id', 'role', 'aria-hidden', 'aria-label', 'ref']) if (svgProps[name] != null) outer[name] = svgProps[name];
  if (!outer['aria-label'] && model.title && !outer['aria-hidden']) outer['aria-label'] = model.title;
  outer.className = [svgProps.className, 'h5-svg', 'dufesh-svg'].filter(Boolean).join(' ');
  outer['data-dufesh-tag'] = 'svg';
  outer['data-dufesh-svg-layers'] = String(model.layers.length);
  // Width/height from source remain presentation hints. Never invent an inline
  // default width: UiIcon, Wordmark and StudyDoodle are sized by the website CSS.
  outer.style = { display: 'inline-block', verticalAlign: 'middle' };
  const cssDimension = value => /^\d+(?:\.\d+)?$/.test(String(value)) ? Number(value) : value;
  if (svgProps.width != null) outer.style.width = cssDimension(svgProps.width);
  if (svgProps.height != null) outer.style.height = cssDimension(svgProps.height);
  if (svgProps.opacity != null) outer.style.opacity = svgProps.opacity;
  Object.assign(outer.style, svgProps.style || {});
  const layerNodes = model.layers.map((layer, index) => jsx('span', {
    'aria-hidden': 'true',
    className: 'dufesh-svg-paint',
    style: {
      display: 'block', position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
      width: '100%', height: '100%', pointerEvents: 'none', backgroundColor: layer.paint,
      maskImage: layer.url, maskSize: '100% 100%', maskRepeat: 'no-repeat', maskPosition: 'center',
      WebkitMaskImage: layer.url, WebkitMaskSize: '100% 100%', WebkitMaskRepeat: 'no-repeat', WebkitMaskPosition: 'center',
    },
  }, index));
  outer.children = jsxs('span', {
    'aria-hidden': 'true', className: 'dufesh-svg-viewport',
    style: { display: 'block', position: 'relative', width: '100%', height: '100%', pointerEvents: 'none' },
    children: [jsx('span', { style: { display: 'block', height: 0, paddingTop: `${model.aspectRatio * 100}%`, pointerEvents: 'none' } }), ...layerNodes],
  });
  return jsx('span', outer);
}

module.exports = { SvgImage, buildSvgModel, serializeSvg, resolvePaint, DEFAULT_VARIABLES, UnsupportedSvgError };

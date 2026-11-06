/* eslint-disable @typescript-eslint/no-require-imports -- React's automatic JSX ABI is consumed by the CommonJS mini-program bundle. */
'use strict';

// Keep React's automatic JSX ABI intact. Only the unsupported SVG host boundary
// changes; paths and fragments are still ordinary React elements until that point.
const runtime = require('react/jsx-runtime');
const { SvgImage } = require('./svg-image.cjs');

exports.Fragment = runtime.Fragment;
exports.jsx = (type, props, key) => runtime.jsx(type === 'svg' ? SvgImage : type,
  type === 'svg' ? { svgProps: props } : props, key);
exports.jsxs = (type, props, key) => runtime.jsxs(type === 'svg' ? SvgImage : type,
  type === 'svg' ? { svgProps: props } : props, key);

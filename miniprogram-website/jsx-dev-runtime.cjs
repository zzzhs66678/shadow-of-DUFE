/* eslint-disable @typescript-eslint/no-require-imports -- React's development JSX ABI is consumed by the CommonJS mini-program bundle. */
'use strict';

const runtime = require('react/jsx-dev-runtime');
const { SvgImage } = require('./svg-image.cjs');

exports.Fragment = runtime.Fragment;
exports.jsxDEV = (type, props, key, isStaticChildren, source, self) => runtime.jsxDEV(
  type === 'svg' ? SvgImage : type,
  type === 'svg' ? { svgProps: props } : props,
  key, isStaticChildren, source, self,
);

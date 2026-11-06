/* eslint-disable @typescript-eslint/no-require-imports -- Webpack and kbone use a CommonJS build configuration. */
const path = require('node:path');
const webpack = require('webpack');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const MpPlugin = require('mp-webpack-plugin');
const postcss = require('postcss');
const { SelectorCompatPlugin } = require('./selector-compat.cjs');
const root = path.resolve(__dirname, '..');
const cssLoaders = [
  MiniCssExtractPlugin.loader,
  { loader: 'css-loader', options: { url: false, modules: { auto: /\.module\.css$/, namedExport: false } } },
  {
    loader: 'postcss-loader',
    options: {
      postcssOptions: {
        config: false,
        plugins: [
          require('@tailwindcss/postcss')({ base: root }),
          require('postcss-nesting')(),
          {
            postcssPlugin: 'wxss-layer-compatibility',
            OnceExit(css, { result }) {
              // WXSS has no cascade layers. This is a known visual parity gap.
              css.walkAtRules('layer', rule => rule.nodes ? rule.replaceWith(rule.nodes) : rule.remove());
              css.walkAtRules('property', rule => rule.remove());
              // MiniCssExtract can put lazy component CSS before entry CSS.
              // Keep each source grouped so the emit adapter restores the
              // website's globals-before-components cascade before unwrapping.
              const source = path.relative(root, result.opts.from).replaceAll('\\', '/');
              const group = postcss.atRule({ name: 'dufesh-source', params: JSON.stringify(source) });
              group.append(css.nodes);
              css.removeAll().append(group);
            },
          },
        ],
      },
    },
  },
  path.resolve(__dirname, 'css-source-loader.cjs'),
];

module.exports = {
  mode: 'production',
  context: __dirname,
  entry: { home: './entry.jsx' },
  target: 'web',
  devtool: false,
  output: {
    path: path.resolve(__dirname, 'dist/common'),
    filename: '[name].js',
    library: 'createApp',
    libraryExport: 'default',
    libraryTarget: 'window',
    globalObject: 'window',
  },
  resolve: {
    extensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs'],
    modules: [path.resolve(__dirname, 'node_modules'), path.resolve(root, 'node_modules')],
    alias: {
      'next/link$': path.resolve(__dirname, 'link.jsx'),
      'abort-controller$': require.resolve('abort-controller/dist/abort-controller.js'),
      'dufesh-mini-jsx/jsx-runtime$': path.resolve(__dirname, 'jsx-runtime.cjs'),
      'dufesh-native-auth-panel$': path.resolve(__dirname, 'native-auth-panel.jsx'),
    },
  },
  resolveLoader: { modules: [path.resolve(__dirname, 'node_modules')] },
  optimization: { runtimeChunk: false, splitChunks: false },
  module: {
    parser: { javascript: { dynamicImportMode: 'eager' } },
    rules: [
      {
        test: /\.[cm]?[jt]sx?$/, exclude: /node_modules/,
        use: [
          { loader: 'esbuild-loader', options: { target: 'es2020', jsx: 'automatic', jsxImportSource: 'dufesh-mini-jsx' } },
          path.resolve(__dirname, 'source-compat-loader.cjs'),
        ],
      },
      { test: /\.css$/, use: cssLoaders },
    ],
  },
  plugins: [
    new webpack.DefinePlugin({ 'process.env.NEXT_PUBLIC_XIAOYING_URL': JSON.stringify('') }),
    new MiniCssExtractPlugin({ filename: '[name].wxss' }),
    // Run before MpPlugin rewrites HTML tags in CSS, including attribute values.
    new SelectorCompatPlugin({ scriptAssets: ['home.js'] }),
    new MpPlugin({
      origin: 'https://dufesh.cn',
      entry: '/',
      router: { home: ['/', '/index'] },
      redirect: { notFound: 'none', accessDenied: 'none' },
      projectConfig: {
        appid: 'wx1cb3e08b6adc0fcd',
        projectname: '冬菜之影网站迁移验证',
        description: '直接编译正式网站React与CSS的隔离兼容性原型，未上传',
        libVersion: '3.8.12',
        setting: { urlCheck: true, es6: true, enhance: true, minified: true, uploadWithSourceMap: false },
      },
      app: { navigationBarTitleText: '冬菜之影', navigationBarBackgroundColor: '#f4f4ef', navigationBarTextStyle: 'black' },
      pages: { home: { rem: true, windowScroll: true } },
      generate: {
        renderVersion: '2.2.29', elementVersion: '2.2.23',
        globalVars: ['fetch', 'URL', 'URLSearchParams', 'AbortController', 'AbortSignal', 'IntersectionObserver', 'structuredClone', 'crypto', 'queueMicrotask', 'matchMedia'].map(name => [name]),
      },
      runtime: {
        cookieStore: 'globalmemory',
        extraStyleList: ['aspectRatio', 'gridTemplateColumns', 'maskImage', 'maskSize', 'maskPosition', 'maskRepeat', 'WebkitMaskImage', 'WebkitMaskSize', 'WebkitMaskPosition', 'WebkitMaskRepeat'],
      },
    }),
  ],
  performance: { hints: false },
  stats: { all: false, errors: true, warnings: true, timings: true, assets: true },
};

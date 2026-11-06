/* eslint-disable @typescript-eslint/no-require-imports -- Isolated CommonJS build utility. */
const fs = require('node:fs');
const path = require('node:path');
// Same prebuilt dist copies used by mp-webpack-plugin's official autoBuildNpm.
for (const name of ['miniprogram-render', 'miniprogram-element']) {
  const source = path.dirname(require.resolve(`${name}/package.json`));
  fs.cpSync(path.join(source, 'dist'), path.join(__dirname, 'dist/miniprogram_npm', name), {
    recursive: true, filter: filename => !filename.endsWith('.map'),
  });
}
// Keep diagnostics outside the uploadable mini-program directory.
const report = path.join(__dirname, 'dist/common/selector-compat-report.json');
const output = path.resolve(__dirname, '../output/website-miniprogram/2026-11-06');
fs.mkdirSync(output, { recursive: true });
fs.copyFileSync(report, path.join(output, 'selector-compat-report.json'));
fs.unlinkSync(report);
console.log('Prepared locked kbone runtime modules; no upload or simulator launch.');

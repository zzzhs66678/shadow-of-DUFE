/* eslint-disable @typescript-eslint/no-require-imports -- Isolated CommonJS compiler utility. */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const compiler = process.argv[2];
if (!compiler) throw new Error('Pass the installed official DevTools wcc-exec directory.');
const dir = path.resolve(__dirname, 'dist');
const files = fs.readdirSync(dir, { recursive: true }).map(file => file.replaceAll('\\', '/')).filter(file => !file.startsWith('node_modules/'));
const report = {};
for (const [name, args] of [
  ['wcc', ['-d', '-cc', '0', ...files.filter(file => /\.(wxml|wxs)$/.test(file)), '-gn', '$gwx']],
  ['wcsc', ['-db', '-pc', '0', ...files.filter(file => file.endsWith('.wxss'))]],
]) {
  const result = spawnSync(path.join(compiler, `${name}.exe`), args, { cwd: dir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  report[name] = { passed: result.status === 0, status: result.status, diagnostic: result.stderr?.slice(0, 2500) || result.error?.message || '', outputCharacters: result.stdout?.length || 0 };
}
const output = path.resolve(__dirname, '../output/website-miniprogram/2026-11-06');
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'compiler.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(Object.values(report).every(result => result.passed) ? 0 : 1);

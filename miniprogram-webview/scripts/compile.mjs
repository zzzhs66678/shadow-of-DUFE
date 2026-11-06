import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const compiler = process.argv[2];
if (!compiler) throw new Error('Pass the installed official DevTools wcc-exec directory.');
const files = fs.readdirSync(root, { recursive: true }).map(file => file.replaceAll('\\', '/'));
for (const [name, args] of [
  ['wcc', ['-d', '-cc', '0', ...files.filter(file => /\.(wxml|wxs)$/.test(file)), '-gn', '$gwx']],
  ['wcsc', ['-db', '-pc', '0', ...files.filter(file => file.endsWith('.wxss'))]],
]) {
  const result = spawnSync(path.join(compiler, `${name}.exe`), args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${name}: ${result.stderr || result.error?.message}`);
  console.log(`${name}: passed`);
}
console.log('Syntax only; eligibility, domains, simulator and devices remain separate checks.');

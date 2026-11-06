// Optional syntax check using the compiler distributed with WeChat's miniprogram-simulate.
// Usage: node scripts/compile.mjs <compiler package directory or installed DevTools wcc-exec directory>
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.argv[2]) throw new Error('请指定独立 miniprogram-compiler 包目录；完整项目仍须微信开发者工具验收。');
const compiler = path.resolve(process.argv[2]);
const platform = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
const styles = fs.readdirSync(path.join(root, 'dist'), { recursive: true })
  .filter(file => file.endsWith('.wxss')).map(file => file.replaceAll('\\', '/')).sort();
const templates = fs.readdirSync(path.join(root, 'dist'), { recursive: true })
  .filter(file => file.endsWith('.wxml') || file.endsWith('.wxs')).map(file => file.replaceAll('\\', '/')).sort();
for (const [binary, args] of [
  ['wcc', ['-d', '-cc', '0', ...templates, '-gn', '$gwx']],
  ['wcsc', ['-db', '-pc', '0', ...styles]]
]) {
  const filename = binary + (platform === 'windows' ? '.exe' : '');
  const executable = [path.join(compiler, 'bin', platform, filename), path.join(compiler, filename)].find(file => fs.existsSync(file));
  if (!executable) throw new Error('未找到' + binary + '；请提供编译器包或已安装开发者工具的wcc-exec目录。');
  const result = spawnSync(executable, args, { cwd: path.join(root, 'dist'), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(binary + ': ' + (result.error?.message || result.stderr));
  console.log(binary + ' 编译通过（' + result.stdout.length + '个输出字符）。');
}
console.log('这里只确认WXML/WXSS编译；非完整开发者工具模拟器或真机验收。');

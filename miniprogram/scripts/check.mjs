import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = JSON.parse(await fs.readFile(path.join(root, 'dist/app.json'), 'utf8'));
for (const page of app.pages) {
  for (const ext of ['js', 'wxml', 'json']) await fs.access(path.join(root, 'dist', page + '.' + ext));
  const source = await fs.readFile(path.join(root, 'dist', page + '.js'), 'utf8');
  new vm.Script(source, { filename: page });
  const template = await fs.readFile(path.join(root, 'dist', page + '.wxml'), 'utf8');
  // Catch misspelled event handlers; this is a source check, not the WeChat compiler.
  const handlers = [...template.matchAll(/(?:bind|catch):?(?:tap|input|change|confirm|submit|clear|focus|blur)="([A-Za-z]+)"/g)].map(m => m[1]);
  for (const handler of handlers) if (!new RegExp('\\b' + handler + '\\s*\\(').test(source)) throw new Error(page + ' 缺少处理方法 ' + handler);
  JSON.parse(await fs.readFile(path.join(root, 'dist', page + '.json'), 'utf8'));
}
const checked = new Set();
async function componentFiles(configPath) {
  const config=JSON.parse(await fs.readFile(configPath,'utf8'));
  for(const component of Object.values(config.usingComponents||{})) {
    const stem=component.startsWith('/')?path.join(root,'dist',component.slice(1)):path.resolve(path.dirname(configPath),component);
    if(!stem.startsWith(path.join(root,'dist')+path.sep))throw new Error('组件路径越界：'+component);
    if(checked.has(stem))continue;checked.add(stem);
    for(const extension of ['.json','.js','.wxml','.wxss'])await fs.access(stem+extension);
    new vm.Script(await fs.readFile(stem+'.js','utf8'),{filename:stem});
    await componentFiles(stem+'.json');
  }
}
for(const page of app.pages)await componentFiles(path.join(root,'dist',page+'.json'));
for (const tab of app.tabBar.list) {
  if (!app.pages.includes(tab.pagePath)) throw new Error('无效标签页');
  for (const icon of [tab.iconPath, tab.selectedIconPath].filter(Boolean)) await fs.access(path.join(root, 'dist', icon));
}
const config = JSON.parse(await fs.readFile(path.join(root, 'project.config.json'), 'utf8'));
if (config.miniprogramRoot !== 'dist/') throw new Error('无效导入目录');
console.log(app.pages.length + '个页面与'+checked.size+'个原生组件的路径、JS语法、事件和配置检查通过；微信编译/真机验收仍须开发者工具。');

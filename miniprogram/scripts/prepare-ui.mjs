// Regenerate the checked-in, selected NPM output. Ordinary builds use that output
// without a DevTools service port, CI credentials, or runtime CDN font requests.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { transform } from 'esbuild';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(import.meta.url);
const ciPath=process.argv[2];
if(!ciPath)throw new Error('请提供官方 miniprogram-ci 模块路径；此操作仅构建本地NPM，不登录或上传。');
const ci=require(path.resolve(ciPath));
await ci.packNpmManually({packageJsonPath:path.join(root,'package.json'),miniprogramNpmDistDir:path.join(root,'.npm-build')});
const input=path.join(root,'.npm-build/miniprogram_npm'), output=path.join(root,'src/miniprogram_npm');
const fontFile=path.resolve(process.argv[3]||path.join(root,'../tmp/miniprogram-ui-assets/tdesign-icon-0.4.5.woff'));
const font=await fs.readFile(fontFile),fontHash=createHash('sha256').update(font).digest('hex');
if(fontHash!=='377024275d01176d32461000713af752fbefb0d2520c49b0aeda82a3a3150b54')throw new Error('官方图标字体摘要变化，须人工核对版本。');
const packageInfo=JSON.parse(await fs.readFile(path.join(root,'node_modules/tdesign-miniprogram/package.json'),'utf8'));
if(packageInfo.version!=='1.17.0')throw new Error('UI准备脚本只核对过TDesign 1.17.0');
const files=new Map();
const under=(base,file)=>file.startsWith(base+path.sep);
async function resolveFile(file){
  for(const candidate of [file,file+'.js',path.join(file,'index.js')]){
    try{if((await fs.stat(candidate)).isFile())return candidate;}catch(error){if(error.code!=='ENOENT')throw error;}
  }
  throw new Error('缺少NPM依赖文件：'+file);
}
async function visit(filename){
  filename=await resolveFile(filename);
  if(!under(input,filename))throw new Error('NPM依赖超出输出目录：'+filename);
  const relative=path.relative(input,filename).replaceAll('\\','/');
  if(files.has(relative))return;
  const extension=path.extname(filename);
  let content=await fs.readFile(filename,'utf8');
  files.set(relative,content);
  const dependencies=[];
  if(extension==='.js'){
    content=(await transform(content,{format:'cjs',target:'es2019',minify:true,legalComments:'inline'})).code;
    content=content.replace(/require\(["']tslib["']\)/g,()=>{
      let relativeModule=path.relative(path.dirname(filename),path.join(input,'tslib/index.js')).replaceAll('\\','/');
      if(!relativeModule.startsWith('.'))relativeModule='./'+relativeModule;
      return 'require('+JSON.stringify(relativeModule)+')';
    });
    files.set(relative,content);
    for(const match of content.matchAll(/\brequire\(["']([^"']+)["']\)/g)){
      if(!match[1].startsWith('.'))throw new Error('未打包的运行依赖：'+match[1]);
      dependencies.push(path.resolve(path.dirname(filename),match[1]));
    }
  }else if(extension==='.json'){
    const config=JSON.parse(content);
    for(const component of Object.values(config.usingComponents||{})){
      if(!component.startsWith('.'))throw new Error('未解析的组件路径：'+component);
      for(const suffix of ['.json','.js','.wxml','.wxss'])dependencies.push(path.resolve(path.dirname(filename),component+suffix));
    }
  }else if(extension==='.wxml'){
    for(const match of content.matchAll(/<(?:wxs|import|include)\b[^>]*\bsrc=["']([^"']+)["']/g))dependencies.push(path.resolve(path.dirname(filename),match[1]));
  }else if(extension==='.wxs'){
    for(const match of content.matchAll(/\brequire\(["']([^"']+)["']\)/g))dependencies.push(path.resolve(path.dirname(filename),match[1]));
  }else if(extension==='.wxss'){
    for(const match of content.matchAll(/@import\s+["']([^"']+)["']/g))dependencies.push(path.resolve(path.dirname(filename),match[1]));
  }
  for(const dependency of dependencies)await visit(dependency);
}
// Follow the exact dependency closure of the controls used by the native pages.
const selectedComponents=['icon','search','button','tag','cell','cell-group','tabs','tab-panel','switch','empty'];
for(const stem of selectedComponents.map(name=>'tdesign-miniprogram/'+name+'/'+name))
  for(const extension of ['.json','.js','.wxml','.wxss'])await visit(path.join(input,stem+extension));

// Keep every icon referenced by the selected components, our templates, and the
// native tab bar. A dynamic template name must select one of these literal names.
const originalIconCss=files.get('tdesign-miniprogram/icon/icon.wxss');
const glyphs=new Map([...originalIconCss.matchAll(/\.t-icon-([\w-]+):before\{content:'\\([0-9A-F]+)';\}/g)].map(match=>[match[1],parseInt(match[2],16)]));
const used=new Set(['calendar','building','home','book-open','user']);
async function readTemplates(folder){
  for(const entry of await fs.readdir(folder,{withFileTypes:true})){
    if(entry.isDirectory())await readTemplates(path.join(folder,entry.name));
    else if(entry.name.endsWith('.wxml')){
      const text=await fs.readFile(path.join(folder,entry.name),'utf8');
      for(const match of text.matchAll(/<t-icon\b[^>]*\bname="([^"{]+)"/g))if(!glyphs.has(match[1]))throw new Error('模板使用了不存在的图标：'+match[1]);
      for(const name of text.match(/[a-z][a-z0-9-]*/g)||[])if(glyphs.has(name))used.add(name);
    }
  }
}
await readTemplates(path.join(root,'src/pages'));
for(const [name,text] of files)if(/\.(?:js|wxml)$/.test(name))for(const name of text.match(/[a-z][a-z0-9-]*/g)||[])if(glyphs.has(name))used.add(name);
for(const name of used)if(!glyphs.has(name))throw new Error('不存在的TDesign图标：'+name);
const codepoints=[...used].map(name=>glyphs.get(name));
const subsetFile=path.join(root,'.npm-build/icon-subset.woff');
const python=process.env.DUFESH_FONT_PYTHON||'python';
const result=spawnSync(python,['-c',`import sys,json
from fontTools.ttLib import TTFont
from fontTools import subset
font=TTFont(sys.argv[1],recalcTimestamp=False)
options=subset.Options(); options.recalc_timestamp=False; options.recommended_glyphs=True
subsetter=subset.Subsetter(options=options); subsetter.populate(unicodes=json.loads(sys.argv[3])); subsetter.subset(font)
font.flavor='woff'; font.save(sys.argv[2])`,fontFile,subsetFile,JSON.stringify(codepoints)],{encoding:'utf8'});
if(result.error||result.status!==0)throw new Error('图标字体子集失败：'+(result.error?.message||result.stderr));
const subsetFont=await fs.readFile(subsetFile);
const iconCss=originalIconCss.replace(/@font-face\{[^}]+\}/,'@font-face{font-family:t;src:url(data:font/woff;base64,'+subsetFont.toString('base64')+') format("woff");font-weight:400;font-style:normal;}')
  .replace(/\.t-icon-([\w-]+):before\{content:'\\[0-9A-F]+';\}/g,(rule,name)=>used.has(name)?rule:'').trimEnd()+'\n';
files.set('tdesign-miniprogram/icon/icon.wxss',iconCss);
// This exact folder is generated by this script; never remove any other source.
if(path.resolve(output)!==path.resolve(root,'src','miniprogram_npm'))throw new Error('生成目录越界');
await fs.rm(output,{recursive:true,force:true});
for(const [relative,content] of files){
  const target=path.join(output,relative);
  if(!under(output,target))throw new Error('写入目录越界');
  await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,content);
}
await fs.copyFile(path.join(root,'node_modules/tdesign-miniprogram/LICENSE'),path.join(output,'tdesign-miniprogram/LICENSE'));
await fs.copyFile(path.join(root,'node_modules/tslib/LICENSE.txt'),path.join(output,'tslib/LICENSE.txt'));
await fs.writeFile(path.join(output,'NOTICE.json'),JSON.stringify({generator:'scripts/prepare-ui.mjs',tdesignVersion:packageInfo.version,tslibVersion:'2.8.1',source:'https://github.com/Tencent/tdesign-miniprogram',npmBuild:'official miniprogram-ci packNpmManually',transform:'Selected dependency closure; ESM to CommonJS via esbuild, target ES2019; offline subset of unmodified TDesign icon glyphs',iconFont:{source:'https://tdesign.gtimg.com/icon/0.4.5/fonts/t.woff',sha256:fontHash,glyphs:[...used].sort(),bytes:subsetFont.length},files:[...files.keys()].sort()},null,2)+'\n');
console.log('已准备TDesign '+packageInfo.version+'，'+files.size+'个运行文件，'+used.size+'个本地图标；不调用登录或上传。');

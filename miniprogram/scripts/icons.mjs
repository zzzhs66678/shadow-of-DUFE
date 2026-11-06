// Rasterize the same licensed TDesign glyphs used by t-icon for native tab bars.
// The pinned offline font and mappings come from scripts/prepare-ui.mjs.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { spawnSync } from 'node:child_process';
const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/assets');
await fs.mkdir(folder, { recursive: true });
const css=await fs.readFile(path.resolve(folder,'../miniprogram_npm/tdesign-miniprogram/icon/icon.wxss'),'utf8');
const encoded=css.match(/data:font\/woff;base64,([^)]*)/)[1];
const names={calendar:'calendar',building:'building',home:'home',book:'book-open',person:'user'};
const glyphs=Object.fromEntries(Object.entries(names).map(([name,icon])=>{
  const match=css.match(new RegExp('\\.t-icon-'+icon+':before\\{content:\'\\\\([0-9A-F]+)\';\\}'));
  if(!match)throw new Error('Missing tab icon '+icon);return [name,parseInt(match[1],16)];
}));
const result=spawnSync(process.env.DUFESH_FONT_PYTHON||'python',['-c',`import sys,json,io,base64
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
font=TTFont(io.BytesIO(base64.b64decode(sys.stdin.read()))); glyphs=font.getGlyphSet(); cmap=font.getBestCmap()
paths={}
for name,codepoint in json.loads(sys.argv[1]).items():
 pen=SVGPathPen(glyphs); glyphs[cmap[codepoint]].draw(pen); paths[name]=pen.getCommands()
print(json.dumps({'units':font['head'].unitsPerEm,'ascent':font['hhea'].ascent,'paths':paths}))`,JSON.stringify(glyphs)],{encoding:'utf8',input:encoded});
if(result.error||result.status!==0)throw new Error(result.error?.message||result.stderr);
const vector=JSON.parse(result.stdout);
for (const [name, shape] of Object.entries(vector.paths)) for (const active of [false, true]) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 '+vector.units+' '+vector.units+'"><g transform="translate(0 '+vector.ascent+') scale(1 -1)" fill="'+(active?'#a52325':'#6b7078')+'"><path d="'+shape+'"/></g></svg>';
  await sharp(Buffer.from(svg)).png().toFile(path.join(folder, name + (active ? '-active' : '') + '.png'));
}
console.log('已生成5组同一TDesign字形的朱红导航图标。');

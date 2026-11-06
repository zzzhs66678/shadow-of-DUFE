import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url),domain=require('../dist/lib/domain.js');
const {boardSegments}=require('../dist/pages/timetable/grid-model.js');
const tap=dataset=>({currentTarget:{dataset}});
function page(name,{modules={},options={},DateClass=Date}={}){
  const file=new URL('../dist/pages/'+name+'/index.js',import.meta.url),normal=createRequire(file);let p;
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{require:key=>modules[key] || normal(key),wx:globalThis.wx,Date:DateClass,Page:v=>{p=v;}});
  p.data=structuredClone(p.data);p.setData=patch=>Object.assign(p.data,patch);p.onLoad?.(options);p.onShow?.();return p;
}
test('连续实际节次只绘制一个meeting块，不连续11/14节分开且共用原ID；重叠入口保留每个原时段',()=>{
  const m={id:'a',title:'同名课程',periods:[4,5],weekday:1,building:'之远楼',room:'101',weeks:[9],term:'fall'};
  const days=[{weekday:1}],continuous=boardSegments([m],days);
  assert.equal(continuous.length,1);assert.equal(continuous[0].height,88);assert.deepEqual(continuous[0].meetingIds,['a']);
  const split=boardSegments([{...m,periods:[11,14]}],days);
  assert.deepEqual(split.map(r=>[r.first,r.last]),[[11,11],[14,14]]);assert.ok(split.every(r=>r.meetingIds[0]==='a'));
  const overlap=boardSegments([m,{...m,id:'b',periods:[4],teacher:'乙'}],days);
  assert.equal(overlap.length,1);assert.equal(overlap[0].conflict,true);assert.deepEqual(overlap[0].meetingIds,['b','a']);
  assert.deepEqual(m.periods,[4,5]);
});
test('空教室按公开确认时间默认当前大节，楼层仅识别官网编号规则，保留有课与未排课房间',()=>{
  globalThis.wx={showModal:()=>{},navigateTo:()=>{}};
  const template={term:'fall',weekday:domain.weekdayOf(domain.chinaDate()),weeks:[1],periods:[5],building:'教学楼',room:'101',title:'实际排课'};
  const c={buildings:['教学楼'],periods:[{short:'1–2节',time:'08:00–09:35'},{short:'3–4节',time:'09:55–11:30'},{short:'5–7节',time:'13:00–15:25'},{short:'8–10节',time:'18:15–20:40'}],
    schedules:[{...template,id:'a'}, {...template,id:'b',room:'E201',periods:[1]}, {...template,id:'c',room:'LAB202',periods:[1]}]};
  class Noon extends Date{constructor(...args){super(...(args.length?args:['2026-10-13T05:10:00Z']));}}
  const ctx={term:'fall',settings:{mode:'manual',week:1},readOnly:false};
  const p=page('rooms',{DateClass:Noon,modules:{'../../lib/catalog':{getCatalog:()=>c},'../../lib/account':{subscribe:()=>()=>{}},
    '../../lib/ui':{safely:fn=>fn()},
    '../../lib/view-context':{read:()=>ctx,takeRoomEntry:()=>null,setQuery:()=>{}}}});
  assert.equal(p.data.blockIndex,2);assert.equal(p.data.blockMode,'current');
  assert.equal(p.data.rows.find(r=>r.room==='101').free,false);assert.equal(p.data.rows.find(r=>r.room==='E201').free,true);
  assert.equal(p.data.rows.find(r=>r.room==='LAB202').floor,'?');assert.equal(p.data.rows.length,3);
  p.selectFloor(tap({floor:'?'}));assert.deepEqual(p.data.floorRows.map(r=>r.room),['LAB202']);
  p.dateChange({detail:{value:'2026-10-14'}});assert.equal(p.data.queryValid,false);assert.ok(p.data.rows.every(r=>r.free===null));
});
test('首页focus只定位精确kind/id，编辑面板取消保护且保存后恢复原列表位置',()=>{
  for(const name of ['account','api','catalog','cloud-view','view-context','store','planner'])delete require.cache[require.resolve('../dist/lib/'+name+'.js')];
  const memory=new Map(),scrolls=[];let confirm=false;
  globalThis.wx={getStorageSync:k=>memory.get(k)||'',setStorageSync:(k,v)=>memory.set(k,structuredClone(v)),removeStorageSync:k=>memory.delete(k),
    showModal:o=>o.success?.({confirm}),showToast:()=>{},enableAlertBeforeUnload:()=>{},disableAlertBeforeUnload:()=>{},pageScrollTo:o=>scrolls.push(o.scrollTop)};
  const planner=require('../dist/lib/planner.js'),item={id:'exact-task',kind:'task',title:'同名作业',notes:'完整备注',date:domain.chinaDate(),courseId:'',completed:false};
  planner.upsert(item);planner.upsert({...item,id:'other-task'});
  const p=page('planner',{options:{focusKind:'task',focusId:'exact-task'}});
  assert.equal(p.data.focusedRow.id,'exact-task');p.onPageScroll({scrollTop:380});p.edit(tap({id:'exact-task'}));
  assert.equal(p.data.editing,true);assert.equal(p.data.focusedRow,null);
  p.field({currentTarget:{dataset:{field:'title'}},detail:{value:'修改后的作业'}});p.cancel();assert.equal(p.data.editing,true);
  confirm=true;p.cancel();assert.equal(p.data.editing,false);assert.equal(scrolls.at(-1),380);assert.equal(planner.load().items.find(i=>i.id==='exact-task').title,'同名作业');
  p.edit(tap({id:'exact-task'}));p.field({currentTarget:{dataset:{field:'title'}},detail:{value:'已保存作业'}});p.save();
  assert.equal(scrolls.at(-1),380);assert.equal(planner.load().items.find(i=>i.id==='exact-task').title,'已保存作业');
  assert.equal(planner.load().items.find(i=>i.id==='other-task').title,'同名作业');p.onUnload();
});

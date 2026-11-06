import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {calendarDays,boardSegments}=require('../src/pages/timetable/grid-model.js');

test('课表日期遵守真实周次与跨年边界，只有实际本周才标今天',()=>{
  const now=new Date('2026-10-15T02:00:00Z'),settings={mode:'auto',startDate:'2026-09-07',week:1};
  const actual=calendarDays(settings,6,30,now),future=calendarDays(settings,9,30,now);
  assert.equal(actual[3].dateLabel,'10/15');assert.equal(actual.filter(d=>d.today).length,1);
  assert.equal(actual[3].today,true);assert.ok(future.every(d=>!d.today));assert.equal(future[0].dateLabel,'11/2');
  const across=calendarDays({mode:'auto',startDate:'2026-12-28'},1,30,now);
  assert.deepEqual(across.map(d=>d.dateLabel),['12/28','12/29','12/30','12/31','1/1','1/2','1/3']);
});
test('手动周、不明起始日和非周一起点不伪造整周日期，第30周保留',()=>{
  const now=new Date('2026-10-15T02:00:00Z');
  for(const settings of [{mode:'manual',week:9,startDate:'2026-09-07'},{mode:'auto',startDate:''}]){
    assert.ok(calendarDays(settings,9,30,now).every(d=>!d.dateLabel&&!d.today));
  }
  assert.ok(calendarDays({mode:'auto',startDate:'2026-09-09'},6,30,now).every(d=>!d.dateLabel));
  assert.equal(calendarDays({mode:'auto',startDate:'2026-09-07'},30,30,now)[0].dateLabel,'3/29');
  assert.ok(calendarDays({mode:'auto',startDate:'2026-09-07'},31,30,now).every(d=>!d.dateLabel&&!d.today));
});
test('同一实际课程跨时段沿用颜色，改显示名称不改颜色或合并课程',()=>{
  const base={courseId:'C01',id:'a',sectionId:'section-A',title:'原名称',weekday:1,periods:[1,2],weeks:[1],building:'之远楼',room:'101'};
  const rows=boardSegments([base,{...base,id:'b',title:'另一显示名称',weekday:2}], [{weekday:1},{weekday:2}]);
  assert.equal(rows.length,2);assert.equal(rows[0].tone,rows[1].tone);
  assert.deepEqual(rows.map(r=>r.meetingIds),[['a'],['b']]);assert.equal(base.title,'原名称');
});

function environment(){
  for(const key of ['catalog','account','api','store','planner','cloud-view','view-context','course-entry'])delete require.cache[require.resolve('../dist/lib/'+key+'.js')];
  const memory=new Map(),scrolls=[],routes=[];
  globalThis.wx={getStorageSync:key=>memory.get(key)||'',setStorageSync:(key,value)=>memory.set(key,structuredClone(value)),removeStorageSync:key=>memory.delete(key),
    showModal:()=>{},showToast:()=>{},pageScrollTo:value=>scrolls.push(value.scrollTop),nextTick:fn=>fn(),switchTab:value=>routes.push(value.url)};
  const catalog=require('../dist/lib/catalog.js').getCatalog(),store=require('../dist/lib/store.js'),context=require('../dist/lib/view-context.js');
  function page(name){const file=new URL('../dist/pages/'+name+'/index.js',import.meta.url),normal=createRequire(file);let p;
    vm.runInNewContext(fs.readFileSync(file,'utf8'),{require:normal,Page:value=>{p=value;},wx,setTimeout,clearTimeout});
    p.data=structuredClone(p.data);p.setData=patch=>Object.assign(p.data,patch);p.onLoad?.({});p.onShow?.();return p;}
  return {catalog,store,context,page,scrolls,routes};
}
test('课程返回保留已展开分页和滚动位置，新搜索才重置；不写入课表',()=>{
  const e=environment(),p=e.page('courses');p.library();assert.equal(p.data.rows.length,40);p.more();
  const firstIds=p.data.rows.map(r=>r.id);assert.equal(firstIds.length,80);p.onPageScroll({scrollTop:1280});p.onHide();p.onShow();
  assert.equal(p.data.rows.length,80);assert.deepEqual(p.data.rows.map(r=>r.id),firstIds);assert.equal(e.scrolls.at(-1),1280);
  p.setData({query:'会计'});p.search();assert.equal(p.data.rows.length,40);assert.equal(e.scrolls.at(-1),0);
  assert.deepEqual(e.store.load(e.catalog).sectionIds,[]);p.onUnload();
});
test('回本周使用当前学期日期并保留设置，添加课程明确进入课程库',()=>{
  const e=environment(),domain=require('../dist/lib/domain.js'),today=domain.chinaDate();
  const monday=new Date(domain.dateNumber(today)-(domain.weekdayOf(today)-1+14)*86400000).toISOString().slice(0,10);
  const state=e.store.defaults(e.catalog.catalogId);state.terms.fall={mode:'auto',week:1,startDate:monday};e.store.save(state);
  e.context.setQuery({term:'fall',week:1});const p=e.page('timetable');assert.equal(p.data.weekIndex,0);p.today();
  assert.equal(p.data.weekIndex,2);assert.equal(p.data.weekday,domain.weekdayOf(today));assert.equal(e.store.load(e.catalog).terms.fall.week,1);
  p.courses();assert.equal(require('../dist/lib/course-entry.js').takeQuery(),'');assert.equal(e.routes.at(-1),'/pages/courses/index');p.onUnload();
});

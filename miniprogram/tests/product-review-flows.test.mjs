import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url),realDomain=require('../src/lib/domain.js');
const domain={...realDomain,chinaDate:()=> '2026-10-15'};
const tap=dataset=>({currentTarget:{dataset}});
const src=name=>fs.readFileSync(new URL('../src/'+name,import.meta.url),'utf8');
function runPage(name,modules,wx){
  let p;
  class Clock extends Date { constructor(...args){super(...(args.length?args:['2026-10-15T04:00:00Z']));} static now(){return Date.parse('2026-10-15T04:00:00Z');} }
  vm.runInNewContext(src('pages/'+name+'/index.js'),{require:key=>{assert.ok(modules[key],key);return modules[key];},wx,Date:Clock,Page:value=>{p=value;}});
  p.data=structuredClone(p.data);p.setData=patch=>Object.assign(p.data,patch);p.onLoad?.({});p.onShow();return p;
}
function plannerEnvironment(patch={}){
  const memory=new Map(),writes=[],routes=[],errors=[],listeners=new Set(),scrolls=[],ticks=[];
  const wx={getStorageSync:key=>memory.get(key),setStorageSync:(key,value)=>{writes.push(value);memory.set(key,structuredClone(value));},
    showToast:()=>{},pageScrollTo:value=>scrolls.push(value),nextTick:fn=>ticks.push(fn),disableAlertBeforeUnload:()=>{},enableAlertBeforeUnload:()=>{},
    navigateTo:value=>routes.push(value.url),showModal:()=>{}};
  const plannerModule={exports:{}};
  vm.runInNewContext(src('lib/planner.js'),{require:()=>domain,wx,module:plannerModule});
  const planner=plannerModule.exports,catalog={courseById:new Map(),sectionById:new Map()};
  let context={scopeKey:'local',readOnly:false,ready:true,readStatus:'ready',...patch};
  const modules={
    '../../lib/domain':domain,'../../lib/planner':planner,'../../lib/catalog':{getCatalog:()=>catalog},
    '../../lib/store':{load:()=>({sectionIds:[]})},'../../lib/ui':{queryValue:value=>value||'',safely:fn=>{try{return fn();}catch(error){errors.push(error);}}},
    '../../lib/view-context':{read:()=>context},'../../lib/cloud-view':{examSummary:()=>({examNotice:''})},
    '../../lib/account':{subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}}
  };
  const p=runPage('planner',modules,wx);
  return {p,planner,writes,routes,errors,scrolls,ticks,wx,flush:()=>{while(ticks.length)ticks.shift()();},
    setContext:patch=>{context={...context,...patch};for(const fn of listeners)fn();}};
}
test('日程分类中的新增与空态含义一致，保存后回到可见的真实记录',()=>{
  const e=plannerEnvironment(),p=e.p;
  for(const kind of ['event','task']){
    p.kindChange(tap({kind}));assert.equal(p.data.addKind,kind);assert.match(p.data.emptyTitle,kind==='event'?/日程/:/作业/);
    p.begin(tap({}));assert.equal(p.data.draft.kind,kind);
    p.field({currentTarget:{dataset:{field:'title'}},detail:{value:kind==='event'?'社团讨论':'数据库作业'}});
    p.save();assert.equal(e.errors.length,0);assert.equal(p.data.editing,false);
    assert.equal(p.data.focusedRow,null);
    const saved=e.planner.load().items.find(row=>row.kind===kind),index=p.data.rows.findIndex(row=>row.id===saved.id);
    assert.ok(index>=0);if(kind==='event'){assert.equal(e.scrolls.length,0);assert.equal(e.ticks.length,1);e.flush();}
    assert.equal(e.scrolls.at(-1).selector,'#pl-row-'+index);
    delete e.wx.nextTick;
  }
  assert.equal(e.planner.load().items.length,2);assert.equal(e.writes.length,2);
  const savedTask=p.data.rows[0];p.edit(tap({id:savedTask.id}));p.save();assert.equal(p.data.focusedRow.id,savedTask.id);
  assert.equal(e.scrolls.at(-1).scrollTop,0);p.onUnload();
});
test('保存已完成作业或过期日程只调整查看筛选，不篡改完成状态、日期或时间',()=>{
  const e=plannerEnvironment(),p=e.p;
  const records=[
    {id:'done',kind:'task',title:'完成的作业',notes:'保留',date:'2026-10-01',completed:true,courseId:''},
    {id:'past',kind:'event',title:'过去的讨论',notes:'保留',date:'2026-10-01',completed:false,courseId:'',location:'图书馆',startTime:'09:00',endTime:'10:00',repeat:'none',repeatUntil:''}
  ];
  for(const record of records){
    e.planner.upsert(record);p.kindChange(tap({kind:record.kind==='task'?'event':'task'}));p.filterChange(tap({filter:'pending'}));
    p.edit(tap({id:record.id}));p.field({currentTarget:{dataset:{field:'title'}},detail:{value:record.title+'修改'}});p.save();
    assert.equal(p.data.filter,'all');assert.equal(p.data.kindFilter,record.kind);assert.equal(p.data.focusedRow.id,record.id);
    assert.ok(p.data.rows.some(row=>row.id===record.id));
    const saved=e.planner.load().items.find(item=>item.id===record.id);
    assert.equal(saved.completed,record.completed);assert.equal(saved.date,record.date);assert.equal(saved.endTime,record.endTime);
    p.closeRow();assert.equal(p.data.focusedRow,null);assert.ok(p.data.rows.some(row=>row.id===record.id));
  }
  assert.equal(e.errors.length,0);p.onUnload();
});
test('网站日程在未读、失败、读取中与旧快照状态保持只读，恢复入口只导航到真实账号页',()=>{
  const e=plannerEnvironment({scopeKey:'website:A',readOnly:true,ready:false,readStatus:'idle'}),p=e.p;
  assert.equal(p.data.ready,false);assert.equal(p.data.readStatus,'idle');
  e.setContext({readStatus:'error',readError:'暂时无法读取网站内容，请重试。'});assert.match(p.data.readError,/重试/);
  const state={assignments:[{id:'site-task',title:'网站作业',dueDate:'2026-10-16',completed:false,courseId:''}],activities:[]};
  e.setContext({ready:true,readStatus:'loading',state});assert.equal(p.data.rows[0].id,'site-task');
  e.setContext({readStatus:'stale',readError:'更新未完成'});assert.equal(p.data.rows[0].id,'site-task');
  p.begin(tap({kind:'task'}));p.edit(tap({id:'site-task'}));p.toggle(tap({id:'site-task'}));p.remove(tap({id:'site-task'}));p.save();
  assert.equal(e.writes.length,0);assert.equal(p.data.editing,false);assert.equal(state.assignments[0].completed,false);
  p.account();assert.equal(e.routes.at(-1),'/pages/account/index');p.onUnload();
});
function accountEnvironment({phase='idle',snapshot=null}={}){
  let cloud=snapshot,status={phase,error:''},resolveRead,rejectRead,reads=0,sourceChanges=0;
  const listeners=new Set(),routes=[];
  const notify=()=>{for(const fn of listeners)fn();};
  const account={current:()=>({user:{id:'student-id',username:'student',displayName:'同学'}}),getCloud:()=>cloud,readStatus:()=>status,
    subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},capabilities:async()=>({wechatLogin:false,wechatBinding:false}),
    useWebsite:()=>{sourceChanges++;},cancelBinding:()=>{},
    refresh:()=>{reads++;status={phase:'loading',error:''};notify();return new Promise((resolve,reject)=>{resolveRead=resolve;rejectRead=reject;});}};
  const p=runPage('account',{'../../lib/account':account},{switchTab:value=>routes.push(value.url)});
  return {p,routes,reads:()=>reads,sourceChanges:()=>sourceChanges,
    status:value=>{status=value;notify();},
    succeed:value=>{cloud=value;status={phase:'ready',error:''};notify();resolveRead(value);},
    fail:()=>{status={phase:cloud?'stale':'error',error:'暂时无法读取网站内容，请重试。'};notify();rejectRead(new Error(status.error));}};
}
const snapshot={sourceSnapshot:{state:{},updatedAt:'2026-10-14T00:00:00Z'},revision:4,plans:[{id:'p1'}]};
test('账号首次读取中不重复启动读取，失败后可重试并正确恢复为已读取',async()=>{
  const e=accountEnvironment({phase:'loading'}),p=e.p;
  await p.reload();assert.equal(e.reads(),0);assert.equal(e.sourceChanges(),0);assert.equal(p.data.ready,false);
  e.status({phase:'error',error:'读取失败'});const pending=p.reload();
  assert.equal(e.reads(),1);assert.equal(p.data.readPhase,'loading');assert.equal(p.data.busy,true);
  await p.reload();assert.equal(e.reads(),1);e.fail();await pending;
  assert.equal(p.data.readPhase,'error');assert.equal(p.data.busy,false);assert.match(p.data.readError,/重试/);
  const retry=p.reload();assert.equal(e.reads(),2);e.succeed(snapshot);await retry;
  assert.equal(p.data.ready,true);assert.equal(p.data.readPhase,'ready');assert.equal(p.data.plans,1);p.onUnload();
});
test('已有网站快照更新中继续可查看，失败保留原快照且守住重复读取边界',async()=>{
  const e=accountEnvironment({phase:'ready',snapshot}),p=e.p;
  const pending=p.reload();assert.equal(p.data.ready,true);assert.equal(p.data.revision,4);assert.equal(p.data.readPhase,'loading');
  p.timetable();assert.equal(e.routes.at(-1),'/pages/timetable/index');await p.reload();assert.equal(e.reads(),1);
  e.fail();await pending;assert.equal(p.data.ready,true);assert.equal(p.data.readPhase,'stale');assert.equal(p.data.revision,4);
  assert.equal(p.data.password,'');assert.equal(p.data.wechatAvailable,false);p.onUnload();
});

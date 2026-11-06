import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);

test('真实TDesign搜索组件经过本地构建可注册，输入/提交/清除驱动真实课程页且不写课表',()=>{
  const memory=new Map(),registered=[];
  globalThis.wx={getStorageSync:key=>memory.get(key)||'',setStorageSync:(key,value)=>memory.set(key,structuredClone(value)),removeStorageSync:key=>memory.delete(key),
    getAppBaseInfo:()=>({SDKVersion:'3.10.0'}),getSystemInfoSync:()=>({SDKVersion:'3.10.0',platform:'devtools'}),
    pageScrollTo(){},showModal(error){throw new Error(error.content);},showToast(){}};
  globalThis.getApp=()=>({});globalThis.Component=value=>registered.push(value);globalThis.Behavior=value=>value;
  require('../dist/miniprogram_npm/tdesign-miniprogram/icon/icon.js');
  require('../dist/miniprogram_npm/tdesign-miniprogram/search/search.js');
  const search=registered.find(value=>value.methods.onInput&&value.methods.handleClear);
  assert.ok(search);assert.ok(registered.some(value=>value.methods.setIconStyle));
  const file=new URL('../dist/pages/courses/index.js',import.meta.url),normal=createRequire(file);let page;
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{require:normal,Page:value=>page=value,wx,setTimeout,clearTimeout});
  page.data=structuredClone(page.data);page.setData=patch=>Object.assign(page.data,patch);page.onShow();page.library();
  const total=page.data.count;
  const props=Object.fromEntries(Object.entries(search.properties).map(([key,value])=>[key,value.value]));
  const instance={...search.methods,properties:props,data:{...props,...search.data},setData(patch){Object.assign(this.data,patch);},
    triggerEvent(name,detail){if(name==='change')page.input({detail});if(name==='submit')page.submit({detail});}};
  instance.onInput({detail:{value:'会计'}});assert.equal(page.data.query,'会计');
  instance.onConfirm({detail:{value:'高数'}});assert.equal(page.data.query,'高数');
  assert.ok(page.data.count>0&&page.data.count<total);assert.ok(page.data.rows.some(row=>row.title.includes('高等数学')));
  instance.handleClear();assert.equal(page.data.query,'');assert.equal(page.data.count,total);assert.equal(page.data.rows.length,40);
  const catalog=require('../dist/lib/catalog.js').getCatalog(),store=require('../dist/lib/store.js');
  assert.deepEqual(store.load(catalog).sectionIds,[]);page.onUnload();
  delete globalThis.Component;delete globalThis.Behavior;delete globalThis.getApp;
});

test('真实TDesign分类、开关、列表与按钮事件保留原页面行为，查询和草稿不自动保存',()=>{
  const memory=new Map(),registered=[],routes=[];let writes=0;
  globalThis.wx={getStorageSync:key=>memory.get(key)||'',setStorageSync:(key,value)=>{writes++;memory.set(key,structuredClone(value));},removeStorageSync:key=>memory.delete(key),
    getAppBaseInfo:()=>({SDKVersion:'3.10.0'}),getSystemInfoSync:()=>({SDKVersion:'3.10.0',platform:'devtools'}),
    pageScrollTo(){},navigateTo:value=>routes.push(value.url),switchTab:value=>routes.push(value.url),showModal(error){throw new Error(error.content);},showToast(){}};
  globalThis.getApp=()=>({});globalThis.Component=value=>registered.push(value);globalThis.Behavior=value=>value;
  const component=name=>{const file=require.resolve('../dist/miniprogram_npm/tdesign-miniprogram/'+name+'/'+name+'.js');delete require.cache[file];require(file);return registered.at(-1);};
  const page=name=>{const file=new URL('../dist/pages/'+name+'/index.js',import.meta.url);let p;
    vm.runInNewContext(fs.readFileSync(file,'utf8'),{require:createRequire(file),Page:value=>p=value,wx,setTimeout,clearTimeout});
    p.data=structuredClone(p.data);p.setData=patch=>Object.assign(p.data,patch);p.onLoad?.({});p.onShow?.();return p;};
  const pages=[];
  try{
    const tabs=component('tabs'),switchControl=component('switch'),button=component('button'),cell=component('cell');
    const select=(values,index,change)=>{const instance={...tabs.methods,data:{currentIndex:0,tabs:values.map(value=>({value,label:String(value)}))},
      _trigger(name,detail){if(name==='change')change({detail});}};
      instance.onTabTap({currentTarget:{dataset:{index}}});};
    const courses=page('courses');pages.push(courses);
    select(['mine','library'],1,event=>courses.scopeTabChange(event));assert.equal(courses.data.scope,'library');assert.ok(courses.data.count>0);
    const rooms=page('rooms');pages.push(rooms);
    select([0,1],1,event=>rooms.blockTabChange(event));assert.equal(rooms.data.blockIndex,1);
    select([0,1],1,event=>rooms.buildingTabChange(event));assert.equal(rooms.data.buildingIndex,1);
    const planner=page('planner');pages.push(planner);
    select(['all','event'],1,event=>planner.kindTabChange(event));assert.equal(planner.data.kindFilter,'event');
    const settings=page('settings');pages.push(settings);
    const toggle=change=>{const instance={...switchControl.methods,data:{value:false,customValue:[true,false],disabled:false,loading:false},
      _trigger(name,detail){if(name==='change')change({detail});}};instance.handleSwitch();};
    toggle(event=>settings.autoChange(event));assert.equal(settings.data.auto,true);
    planner.begin({currentTarget:{dataset:{kind:'event'}}});toggle(event=>planner.repeatChange(event));
    assert.equal(planner.data.draft.repeat,'weekly');assert.equal(planner.data.dirty,true);assert.equal(writes,0);
    let taps=0;const action={data:{disabled:true,loading:false},triggerEvent(name){if(name==='tap')taps++;}};
    button.methods.handleTap.call(action,{});action.data.disabled=false;action.data.loading=true;button.methods.handleTap.call(action,{});assert.equal(taps,0);
    action.data.loading=false;button.methods.handleTap.call(action,{});assert.equal(taps,1);
    const me=page('me');pages.push(me);
    const row={...cell.methods,data:{url:'',jumpType:'navigateTo'},triggerEvent(name){if(name==='click')me.account();}};
    row.onClick({detail:{}});assert.equal(routes.at(-1),'/pages/account/index');assert.equal(writes,0);
  }finally{
    for(const p of pages)p.onUnload?.();
    delete globalThis.Component;delete globalThis.Behavior;delete globalThis.getApp;
  }
});

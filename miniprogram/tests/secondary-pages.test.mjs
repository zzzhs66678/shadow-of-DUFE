import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domain = require('../src/lib/domain.js');
const store = require('../src/lib/store.js');
const planner = require('../src/lib/planner.js');
const meeting = patch => ({ id: 's1-m1', sectionId: 's1', courseId: 'course-1', title: '同名课程', teacher: '甲老师',
  term: 'spring', weekday: 1, block: 1, periods: [1, 2], weeks: [1, 2, 9], classNames: '测试2401', building: '之远楼', room: '101', ...patch });
const schedules = [meeting({}), meeting({ id: 's1-m2', weekday: 3, weeks: [9, 10, 18] }),
  meeting({ id: 's2-m1', sectionId: 's2', courseId: 'course-2', classNames: '测试24010', teacher: '乙老师' }),
  meeting({ id: 'old-m1', sectionId: 'old', courseId: 'old-course', term: 'fall', classNames: '原有班级' })];
const sections = domain.groupSections(schedules);
const catalog = { catalogId: 'actual-catalogue', schedules, sections, sectionById: new Map(sections.map(s => [s.id, s])) };
const tap = name => ({ currentTarget: { dataset: { name } } });
function environment() {
  const e = { memory: new Map(), modals: [], toasts: [], routes: [], clears: 0, localSwitches: 0, writes: 0, failWrite: false, contextTerm: 'spring' };
  globalThis.wx = { getStorageSync: k => e.memory.get(k) || '', setStorageSync: (k, value) => {
    if (e.failWrite) throw new Error('storage full'); e.writes++; e.memory.set(k, structuredClone(value));
  }, removeStorageSync: k => e.memory.delete(k), showModal: o => e.modals.push(o),
  showToast: o => e.toasts.push(o), navigateTo: o => e.routes.push(o.url), switchTab: o => e.routes.push(o.url) };
  e.page = name => {
    const file = new URL('../src/pages/' + name + '/index.js', import.meta.url), normal = createRequire(file); let p;
    const modules = { '../../lib/catalog': { getCatalog: () => catalog },
      '../../lib/view-context': { read: () => ({ term: e.contextTerm }), clear: () => { e.clears++; } },
      '../../lib/account': { useLocal: () => { e.localSwitches++; } } };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), { require: key => modules[key] || normal(key), wx: globalThis.wx, Page: value => { p = value; } });
    p.data = structuredClone(p.data); p.setData = patch => Object.assign(p.data, patch); p.onShow?.(); return p;
  };
  return e;
}
const task = { id: 'kept-task', kind: 'task', title: '原有作业', date: '2026-10-13', notes: '', courseId: '', completed: false };

test('班级预览折叠保留全部原时段；已导入状态读取实际本机记录，重新选择不会携带旧成功提示', () => {
  const e=environment(),p=e.page('classes');p.choose(tap('测试2401'));
  const original=structuredClone(p.data.sections[0].meetings);
  assert.equal(p.data.sections[0].expanded,true);assert.equal(p.data.allImported,false);
  p.toggleSection({currentTarget:{dataset:{id:'s1'}}});assert.equal(p.data.sections[0].expanded,false);
  assert.deepEqual(p.data.sections[0].meetings,original);assert.equal(e.writes,0);
  store.save({...store.defaults(catalog.catalogId),sectionIds:['s1']});p.onShow();assert.equal(p.data.allImported,true);
  store.save(store.defaults(catalog.catalogId));p.onShow();assert.equal(p.data.allImported,false);
  p.setData({importedClass:'测试2401'});p.changeClass();assert.equal(p.data.selected,'');assert.equal(p.data.importedClass,'');
  p.choose(tap('测试24010'));assert.equal(p.data.sections[0].id,'s2');assert.equal(p.data.allImported,false);
});

test('本机设置保存成功才清除跨页查询，保留另一学期和日程；无效日期与存储失败不报告成功', () => {
  const e = environment(); planner.upsert(task); const p = e.page('settings');
  p.setData({ termIndex: 1, auto: true, startDate: '2027-03-01', weekIndex: 8 }); p.save();
  assert.equal(e.clears, 1); const saved = store.load(catalog);
  assert.equal(saved.term, 'spring'); assert.equal(saved.terms.spring.week, 9); assert.equal(saved.terms.fall.week, 1);
  assert.equal(planner.load().items[0].id, task.id);
  p.setData({ startDate: '2027-02-30' }); p.save(); assert.equal(e.clears, 1); assert.equal(e.toasts.length, 1);
  p.setData({ startDate: '2027-03-08' }); e.failWrite = true; p.save();
  assert.equal(e.clears, 1); assert.equal(e.toasts.length, 1); assert.equal(store.load(catalog).terms.spring.startDate, '2027-03-01');
});
test('清除课表与清除日程各自确认并只删除对应本机数据，取消不改变查询', () => {
  const e = environment(); store.save({ ...store.defaults(catalog.catalogId), sectionIds: ['old'] }); planner.upsert(task);
  const p = e.page('settings'); p.reset(); e.modals.at(-1).success({ confirm: false });
  assert.equal(e.clears, 0); assert.deepEqual(store.load(catalog).sectionIds, ['old']);
  p.reset(); e.modals.at(-1).success({ confirm: true }); assert.equal(e.clears, 1);
  assert.deepEqual(store.load(catalog).sectionIds, []); assert.equal(planner.load().items[0].id, task.id);
  store.save({ ...store.defaults(catalog.catalogId), sectionIds: ['old'] });
  p.resetPlanner(); e.modals.at(-1).success({ confirm: false }); assert.equal(e.clears, 1); assert.equal(planner.load().items.length, 1);
  p.resetPlanner(); e.modals.at(-1).success({ confirm: true }); assert.equal(e.clears, 2);
  assert.equal(planner.load().items.length, 0); assert.deepEqual(store.load(catalog).sectionIds, ['old']);
});
test('班级页读取共享学期，完整班名确认导入真实教学班和全部时段；查看按钮才切本机来源', () => {
  const e = environment(); store.save({ ...store.defaults(catalog.catalogId), sectionIds: ['old'] }); const initialWrites = e.writes;
  const p = e.page('classes'); assert.equal(p.term, 'spring'); assert.equal(p.data.termLabel, '下学期');
  p.choose(tap('测试')); p.importClass(); assert.equal(e.writes, initialWrites); assert.equal(p.data.sections.length, 0);
  p.choose(tap('测试2401')); assert.equal(p.data.sections.length, 1);
  assert.equal(p.data.sections[0].meetings.length, 2); assert.notEqual(p.data.sections[0].meetings[0].weeksLabel, p.data.sections[0].meetings[1].weeksLabel);
  p.importClass(); assert.match(e.modals.at(-1).content, /本机下学期/); e.modals.at(-1).success({ confirm: false });
  assert.equal(e.writes, initialWrites); p.importClass(); e.modals.at(-1).success({ confirm: true });
  assert.equal(e.writes, initialWrites + 1); assert.equal(store.load(catalog).term, 'spring');
  assert.deepEqual(Array.from(store.load(catalog).sectionIds), ['old', 's1']); assert.equal(e.clears, 1); assert.equal(e.localSwitches, 0);
  assert.equal(p.data.importedClass, '测试2401'); p.viewLocal(); assert.equal(e.localSwitches, 1); assert.equal(e.routes.at(-1), '/pages/timetable/index');
});
test('导入确认期间重读本机保留新记录；写入失败不显示已导入或切换来源', () => {
  const e = environment(), p = e.page('classes'); p.choose(tap('测试2401')); p.importClass(); const confirm = e.modals.at(-1).success;
  store.save({ ...store.defaults(catalog.catalogId), sectionIds: ['old', 'unknown-preserved'] }); confirm({ confirm: true });
  assert.deepEqual(Array.from(store.load(catalog).sectionIds), ['old', 'unknown-preserved', 's1']);
  const failed = environment(), q = failed.page('classes'); q.choose(tap('测试2401')); failed.failWrite = true; q.importClass(); failed.modals.at(-1).success({ confirm: true });
  assert.equal(failed.toasts.length, 0); assert.equal(failed.clears, 0); assert.equal(failed.localSwitches, 0); assert.equal(q.data.importedClass, '');
  assert.ok(failed.modals.some(m => m.content.includes('保存失败')));
});

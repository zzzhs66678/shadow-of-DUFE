import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const domain = require('../dist/lib/domain.js');
const store = require('../dist/lib/store.js');
const search = require('../dist/lib/course-search.js');
const ui = require('../dist/lib/ui.js');
const tap = dataset => ({ currentTarget: { dataset } });
const weeks = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => i + from);

function environment() {
  const base = { title: '同名课程', term: 'fall', teacher: '甲老师', classNames: '实际班级', building: '之远楼', room: '101', weekday: 1, block: 1, periods: [1, 2], weeks: weeks(1, 9) };
  const schedules = [
    { ...base, id: 'a-first', sectionId: 'internal-fall-C01-opaque', courseId: 'C01' },
    { ...base, id: 'a-second', sectionId: 'internal-fall-C01-opaque', courseId: 'C01', weekday: 3, periods: [5, 6, 7], weeks: weeks(9, 18), room: '202' },
    { ...base, id: 'a-other', sectionId: 'internal-fall-C01-another', courseId: 'C01', teacher: '乙老师', weekday: 5, sectionCode: '真实02' },
    { ...base, id: 'b-first', sectionId: 'internal-fall-C02-opaque', courseId: 'C02', teacher: '丙老师' },
    { ...base, id: 'spring-first', sectionId: 'internal-spring-C01', courseId: 'C01', term: 'spring', teacher: '春季教师' }
  ];
  const courses = [
    { id: 'C01', title: '同名课程', college: '真实学院', credits: '3', terms: ['fall', 'spring'] },
    { id: 'C02', title: '同名课程', college: '其他学院', credits: '2', terms: ['fall'] }
  ];
  const sections = domain.groupSections(schedules);
  const catalog = { catalogId: 'synthetic-course-reading', courses, schedules, sections,
    courseById: new Map(courses.map(c => [c.id, c])), sectionById: new Map(sections.map(s => [s.id, s])) };
  const official = [
    { ...base, id: 'official-a-first', sectionId: 'official-A', courseId: 'academic:C01:01', courseCode: 'C01', sectionCode: '01', origin: 'academic', teacher: '教务甲 / 教务乙' },
    { ...base, id: 'official-a-second', sectionId: 'official-A', courseId: 'academic:C01:01', courseCode: 'C01', sectionCode: '01', origin: 'academic', weekday: 7, weeks: [9, 30], periods: [11, 14], room: '私有303', teacher: '教务甲 / 教务乙' },
    { ...base, id: 'official-a-other', sectionId: 'official-A2', courseId: 'academic:C01:02', courseCode: 'C01', sectionCode: '02', origin: 'academic', teacher: '教务丁', weekday: 5 },
    { ...base, id: 'official-b', sectionId: 'official-B', courseId: 'academic:C02:01', courseCode: 'C02', sectionCode: '01', origin: 'academic', teacher: '教务丙' }
  ];
  const memory = new Map(), writes = [], toasts = [], modals = [], routes = [], queries = [], listeners = new Set();
  let owner = { userId: 'owner-A', epoch: 1 }, source = 'website', currentMeetings = official, hasAcademic = true, query = {}, pending = null, failWrite = false, deferModal = false, readStatus = 'ready';
  const snapshot = { marker: 'website-state-remains-read-only', scheduleIds: ['official-a-first', 'official-a-second'] };
  globalThis.wx = { getStorageSync: key => memory.get(key) || '', setStorageSync: (key, value) => {
    if (failWrite) throw new Error('storage full'); memory.set(key, structuredClone(value)); writes.push(key);
  }, removeStorageSync: key => memory.delete(key), showToast: o => toasts.push(o), showModal: o => {
    modals.push(o); if (!deferModal) o.success?.({ confirm: true });
  }, navigateTo: o => routes.push(o.url), switchTab: o => routes.push(o.url) };
  const notify = () => { for (const callback of listeners) callback(); };
  const account = { context: () => owner, subscribe: cb => { listeners.add(cb); return () => listeners.delete(cb); },
    useLocal: () => { source = 'local'; query = {}; notify(); }, useWebsite: () => { source = 'website'; query = {}; notify(); } };
  const context = { read: (_catalog, options = {}) => {
    const term = options.term || query.term || 'fall', readOnly = source === 'website', state = store.load(catalog);
    return { term, readOnly, ready: true, scopeKey: source + ':' + (owner ? owner.userId + ':' + owner.epoch : 'anonymous'),
      meetings: (readOnly ? currentMeetings : schedules.filter(m => state.sectionIds.includes(m.sectionId))).filter(m => m.term === term),
      plans: readOnly ? [{ id: 'main', name: '私人方案名称' }] : [], planId: readOnly ? 'main' : null,
      planning: query.planning === true, hasAcademic: readOnly && hasAcademic,
      academic: readOnly && hasAcademic ? { sections: [{ id: 'official-A', credits: '4' }, { id: 'official-B', credits: '2' }] } : null,
      queryWeek: query.week || 30, readStatus, missing: 0 };
  }, setQuery: value => { assert.ok(!Object.values(value).includes(undefined)); query = { ...query, ...value }; queries.push(structuredClone(value)); } };
  const dependencies = { '../../lib/catalog': { getCatalog: () => catalog }, '../../lib/domain': domain,
    '../../lib/store': store, '../../lib/account': account, '../../lib/view-context': context, '../../lib/ui': ui,
    '../../lib/course-search': search, '../../lib/course-entry': { takeQuery: () => { const value = pending; pending = null; return value; } } };
  function page(name, options = {}) {
    const file = path.join(root, 'dist/pages', name, 'index.js'); let value;
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), { require: key => {
      assert.ok(dependencies[key], 'unexpected dependency ' + key); return dependencies[key];
    }, wx, Page: p => { value = p; }, setTimeout, clearTimeout });
    value.data = structuredClone(value.data); value.setData = patch => Object.assign(value.data, structuredClone(patch));
    value.onLoad?.(options); value.onShow?.(); return value;
  }
  return { catalog, schedules, official, account, context, snapshot, page, memory, writes, toasts, modals, routes, queries,
    setMeetings: (value, academic = false) => { currentMeetings = value; hasAcademic = academic; notify(); },
    setOwner: value => { owner = value; query = {}; notify(); }, setPending: value => { pending = value; },
    setReadStatus: value => { readStatus = value; notify(); },
    failWrites: () => { failWrite = true; }, deferModal: () => { deferModal = true; } };
}

test('我的课程只使用实际来源，同名不同课程号分开，同号多班与全部时段保留', () => {
  const e = environment(), p = e.page('courses');
  assert.equal(p.data.scope, 'mine'); assert.equal(p.data.count, 2);
  const first = p.data.rows.find(r => r.courseCode === 'C01');
  assert.equal(first.sectionCount, 2); assert.equal(first.meetingCount, 3); assert.equal(first.credits, '4学分');
  assert.match(first.teacherLabel, /教务甲 \/ 教务乙/); assert.match(first.teacherLabel, /教务丁/);
  assert.equal(p.data.rows.find(r => r.courseCode === 'C02').sectionCount, 1);
  p.open(tap({ id: first.id })); assert.match(e.routes.at(-1), /cloud-detail\/index\?id=official-a-first/);
  p.termChange({ detail: { value: '1' } }); assert.equal(p.data.term, 'spring'); assert.equal(p.data.rows.length, 0);
  assert.deepEqual(e.queries.at(-1), { term: 'spring' }); assert.equal(e.writes.length, 0);
});

test('课程库的教师搜索显示真实匹配教师与本学期班次，空查询来自显式搜索入口', () => {
  const e = environment(); e.setPending('乙老师'); const p = e.page('courses');
  assert.equal(p.data.scope, 'library'); assert.equal(p.data.rows.length, 1);
  assert.equal(p.data.rows[0].courseCode, 'C01'); assert.equal(p.data.rows[0].teacherLabel, '乙老师');
  assert.equal(p.data.rows[0].sectionCount, 2); assert.equal(p.data.rows[0].credits, '3学分');
  p.clearSearch(); assert.equal(p.data.rows.length, 2);
  p.termChange({ detail: { value: '1' } }); assert.equal(p.data.rows.length, 1);
  assert.equal(p.data.rows[0].teacherLabel, '春季教师'); assert.equal(p.data.rows[0].sectionCount, 1);
  assert.equal(e.writes.length, 0);
});

test('已打开课程页切号或换来源后，首页显式搜索仍打开课程库而非吞掉搜索交接', () => {
  const e = environment(), p = e.page('courses'); p.onHide();
  e.setOwner({ userId: 'owner-B', epoch: 2 }); e.setPending('乙老师'); p.onShow();
  assert.equal(p.data.scope, 'library'); assert.equal(p.data.query, '乙老师');
  assert.equal(p.data.rows.length, 1); assert.equal(p.data.rows[0].teacherLabel, '乙老师');
  p.onHide(); e.account.useLocal(); e.setPending(''); p.onShow();
  assert.equal(p.data.scope, 'library'); assert.equal(p.data.query, '');
  assert.equal(p.data.rows.length, 2); assert.equal(p.data.readOnly, false);
  assert.equal(e.writes.length, 0); p.onUnload();
});

test('网站手工方案只显示保存的实际时段，不按同名课程或公共班次补全', () => {
  const e = environment(); e.setMeetings([e.schedules[0]]); const p = e.page('courses');
  assert.equal(p.data.rows.length, 1); assert.equal(p.data.rows[0].meetingCount, 1);
  const detail = e.page('cloud-detail', { id: 'a-first', term: 'fall', planning: '1' });
  assert.equal(detail.data.sections.length, 1); assert.equal(detail.data.sections[0].meetings.length, 1);
  assert.equal(detail.data.sections[0].meetings[0].id, 'a-first'); assert.equal(detail.data.sectionCount, 1);
  assert.equal(detail.data.sections[0].sectionCode, ''); assert.equal(e.writes.length, 0);
});

test('教学班渐进展开保留不同周集合，只有真实课序号字段可显示', () => {
  const e = environment(), p = e.page('detail', { id: 'C01', term: 'fall' });
  assert.equal(p.data.sections.length, 2); assert.ok(p.data.sections.every(s => !s.expanded));
  const first = p.data.sections.find(s => s.id === 'internal-fall-C01-opaque');
  assert.equal(first.sectionCode, ''); assert.deepEqual(first.meetings.map(m => m.weeks), [weeks(1, 9), weeks(9, 18)]);
  assert.deepEqual(first.meetings.map(m => m.weeksLabel), ['1–9周', '9–18周']);
  assert.equal(p.data.sections.find(s => s.id === 'internal-fall-C01-another').sectionCode, '真实02');
  p.toggleSection(tap({ id: first.id })); assert.equal(p.data.sections.find(s => s.id === first.id).expanded, true);
  const focused = e.page('detail', { id: 'C01', term: 'fall', meeting: 'a-second' });
  assert.equal(focused.data.sections.length, 1); assert.equal(focused.data.sections[0].expanded, true);
  focused.expand(); assert.equal(focused.data.sections.length, 2);
  const wxml = fs.readFileSync(path.join(root, 'dist/pages/detail/index.wxml'), 'utf8');
  assert.ok(!/>(?:[^<]*?)\{\{section\.id\}\}/u.test(wxml));
});

test('网站来源加入仅写本机，完整班次保存后直达有课周的本机课表', () => {
  const e = environment(), before = structuredClone(e.snapshot), p = e.page('detail', { id: 'C01', term: 'fall' });
  const section = e.catalog.sectionById.get('internal-fall-C01-opaque'); p.add(tap({ id: section.id }));
  assert.deepEqual(store.load(e.catalog).sectionIds, [section.id]); assert.deepEqual(e.writes, [store.KEY]);
  assert.deepEqual(e.snapshot, before); assert.equal(e.toasts.at(-1).title, '已加入本机课表'); assert.equal(p.data.justAdded, true);
  p.viewAdded(); assert.equal(e.context.read(e.catalog).readOnly, false);
  assert.deepEqual(e.queries.at(-1), { term: 'fall', week: 1 }); assert.equal(e.routes.at(-1), '/pages/timetable/index');
  assert.deepEqual(e.context.read(e.catalog).meetings.map(m => m.id), ['a-first', 'a-second']);
});

test('本机保存失败不显示加入成功或跳转入口，原网站与本机内容均保留', () => {
  const e = environment(), p = e.page('detail', { id: 'C01', term: 'fall' }); e.failWrites();
  p.add(tap({ id: 'internal-fall-C01-opaque' }));
  assert.equal(e.toasts.length, 0); assert.equal(p.data.justAdded, false); assert.equal(e.memory.has(store.KEY), false);
  assert.ok(e.modals.some(m => m.content.includes('保存失败'))); assert.equal(e.routes.length, 0);
});

test('冲突确认期间切换账号拒绝旧来源动作，不写入旧教学班', () => {
  const e = environment(); store.addSections(e.catalog, ['internal-fall-C02-opaque']);
  const p = e.page('detail', { id: 'C01', term: 'fall' }); e.deferModal();
  p.add(tap({ id: 'internal-fall-C01-opaque' })); const modal = e.modals.at(-1);
  assert.equal(modal.title, '上课时间有冲突'); e.setOwner({ userId: 'owner-B', epoch: 2 }); modal.success({ confirm: true });
  assert.deepEqual(store.load(e.catalog).sectionIds, ['internal-fall-C02-opaque']); assert.equal(e.toasts.length, 0);
  assert.ok(e.modals.some(m => m.content.includes('内容来源已变化')));
});

test('网站详情保留30周、14节与同号多班，隐藏或身份失效清除私有页面状态', () => {
  const e = environment(), p = e.page('cloud-detail', { id: 'official-a-second', term: 'fall' });
  assert.equal(p.data.sectionCount, 2); assert.equal(p.data.meetingCount, 3); assert.equal(p.data.courseCode, 'C01');
  assert.equal(p.data.meeting.id, 'official-a-second'); assert.deepEqual(p.data.meeting.weeks, [9, 30]);
  assert.deepEqual(p.data.meeting.periods, [11, 14]); assert.equal(p.data.sections[0].sectionCode, '01');
  assert.equal(p.data.sections[0].expanded, true); assert.equal(p.data.sections[1].expanded, false);
  p.onHide(); assert.equal(p.current, null); assert.equal(p.data.meeting, null); assert.equal(p.data.sections.length, 0);
  assert.ok(!JSON.stringify(p.data).includes('私有303')); p.onShow(); assert.equal(p.data.meeting.id, 'official-a-second');
  e.setOwner({ userId: 'owner-B', epoch: 2 }); assert.equal(p.current, null); assert.equal(p.data.meeting, null);
  p.timetable(); assert.equal(e.routes.length, 0); assert.equal(e.writes.length, 0);
});

test('离开我的课程页清除实际课程与私人方案名称，来源切換后不恢复旧课程', () => {
  const e = environment(), p = e.page('courses'); assert.match(p.data.planNames[0], /私人/);
  p.onHide(); assert.equal(p.current, null); assert.equal(p.results.length, 0); assert.equal(p.data.rows.length, 0);
  assert.deepEqual(p.data.planNames, []); assert.equal(p.data.sourceLabel, '网站课程');
  p.onShow(); assert.equal(p.data.rows.length, 2); e.account.useLocal(); assert.equal(p.data.scope, 'mine');
  assert.equal(p.data.rows.length, 0); assert.equal(p.data.readOnly, false); assert.equal(p.data.sourceLabel, '本机课表');
});

test('从网站切到本机课程保持当前查询学期，不把查看学期写成默认设置', () => {
  const e = environment(), p = e.page('courses'); p.termChange({ detail: { value: '1' } }); p.local();
  assert.equal(p.data.readOnly, false); assert.equal(p.data.term, 'spring');
  assert.deepEqual(e.queries.at(-1), { term: 'spring' }); assert.equal(e.writes.length, 0);
});

test('网站读取失败显示上次内容状态，退出遇损坏本机存储也清除旧私人课程', () => {
  const e = environment(), p = e.page('courses'); e.setReadStatus('stale');
  assert.equal(p.data.rows.length, 2); assert.match(p.data.readMessage, /上次读取/);
  e.memory.set(store.KEY, { version: 99 }); e.setOwner(null); e.account.useLocal();
  assert.equal(p.current, null); assert.equal(p.data.rows.length, 0); assert.equal(p.results.length, 0);
  assert.deepEqual(p.data.planNames, []); assert.ok(!JSON.stringify(p.data).includes('教务甲'));
  assert.ok(e.modals.some(m => m.content.includes('本机课表格式无法读取')));
});

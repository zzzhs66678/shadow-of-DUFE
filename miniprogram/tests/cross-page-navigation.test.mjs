import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const realDomain = require('../src/lib/domain.js');
const realPlanner = require('../src/lib/planner.js');
const { boardSegments } = require('../src/pages/timetable/grid-model.js');
const instant = new Date('2026-10-13T02:00:00Z');
const domain = { ...realDomain, chinaDate: (now = instant) => realDomain.chinaDate(now),
  teachingWeek: settings => realDomain.teachingWeek(settings, instant) };
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [instant.getTime()])); }
  static now() { return instant.getTime(); }
}
const tap = dataset => ({ currentTarget: { dataset } });
const lesson = (id, patch = {}) => ({ id, sectionId: 'section-' + id, courseId: 'course-' + id,
  title: '课程 ' + id, teacher: '真实教师', term: 'fall', weekday: 2, periods: [1, 2], block: 1,
  weeks: [6, 9], building: '之远楼', room: '101', ...patch });

function environment({ manual = false, website = false, academic = false } = {}) {
  let identity = website ? { userId: 'account-A', epoch: 1 } : null;
  const listeners = new Set(), routes = [], writes = [];
  const catalog = { buildings: ['之远楼', '笃行楼'], majors: [], courseById: new Map(),
    periods: [{ short: '1–2节', time: '08:00–09:35' }, { short: '3–4节', time: '09:55–11:30' },
      { short: '5–7节', time: '13:00–15:25' }, { short: '8–10节', time: '18:15–20:40' }],
    schedules: [lesson('room-101'), lesson('room-201', { room: '201', weekday: 3 }),
      lesson('room-201-spring', { term: 'spring', room: '201', weekday: 3, weeks: [1, 2, 3, 4] }),
      lesson('room-other', { building: '笃行楼', room: '101' })] };
  const planA = { id: 'plan-A', name: '方案 A', meetings: [lesson('A')] };
  const planB = { id: 'plan-B', name: '方案 B', meetings: [lesson('B')] };
  const official = lesson('official', { origin: 'academic', courseCode: 'real-code', sectionCode: '001' });
  const account = { context: () => identity, websiteSource: () => website,
    getCloud: () => ({ plans: [planA, planB] }),
    readStatus: () => ({ phase: 'ready', error: '', updatedAt: null }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const cloudView = { read(_catalog, options = {}) {
    const term = options.term || 'fall', plan = options.planId === 'plan-B' ? planB : planA;
    return { term, source: website ? 'website' : 'local', readOnly: website, ready: true,
      planId: website ? plan.id : undefined, plans: website ? [planA, planB] : [], maximumWeek: 18,
      meetings: website ? academic && !options.planning ? [official] : plan.meetings : [],
      sectionCount: website ? 1 : 0, hasAcademic: academic, missing: 0,
      academic: academic ? { sections: [{ id: official.sectionId, meetings: [official] }] } : undefined,
      settings: { mode: manual ? 'manual' : 'auto', week: 4,
        startDate: term === 'fall' ? '2026-09-07' : '2026-03-02' },
      state: { assignments: [], activities: [] } };
    }, todaySummary: () => ({ events: [], tasks: [] }), examSummary: () => ({ exams: [], examCount: 0, examNotice: '' }) };
  const contextModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(new URL('../src/lib/view-context.js', import.meta.url), 'utf8'), {
    module: contextModule, Date: Clock,
    require: key => ({ './account': account, './cloud-view': cloudView, './domain': domain })[key]
  });
  const context = contextModule.exports;
  const modules = { '../../lib/catalog': { getCatalog: () => catalog }, '../../lib/domain': domain,
    '../../lib/planner': { ...realPlanner, load: () => ({ items: [] }), toggle: id => writes.push(id) },
    '../../lib/account': account, '../../lib/cloud-view': cloudView, '../../lib/view-context': context,
    '../../lib/campus-links': { copy: () => {} }, '../../lib/course-entry': { setQuery: () => {} },
    '../timetable/grid-model': { boardSegments }, './room-model': require('../src/pages/rooms/room-model.js'),
    '../../lib/ui': { safely: fn => fn(), queryValue: value => value ? decodeURIComponent(value) : '',
      termLabel: term => term === 'fall' ? '上学期' : '下学期' } };
  const wx = { navigateTo: value => routes.push(value.url), switchTab: value => routes.push(value.url),
    setStorageSync: (...args) => writes.push(args), request: (...args) => writes.push(args) };
  function page(name, options = {}) {
    let instance;
    vm.runInNewContext(fs.readFileSync(new URL('../src/pages/' + name + '/index.js', import.meta.url), 'utf8'), {
      require: key => { assert.ok(modules[key], key); return modules[key]; },
      Page: value => { instance = value; }, Date: Clock, wx
    });
    instance.data = structuredClone(instance.data);
    instance.setData = patch => Object.assign(instance.data, patch);
    instance.onLoad?.(options); instance.onShow?.(); return instance;
  }
  return { page, context, routes, writes, notify() { for (const listener of listeners) listener(); },
    identity(userId, epoch) { identity = { userId, epoch }; } };
}

test('已打开的空教室接受课表的新周与学期，保留手选教学楼、楼层和大节', () => {
  const e = environment(), rooms = e.page('rooms');
  rooms.selectFloor(tap({ floor: '2' })); rooms.selectBlock(tap({ index: 2 })); rooms.onHide();
  e.context.setQuery({ week: 9 }); rooms.onShow();
  assert.equal(rooms.data.weekIndex, 8); assert.equal(rooms.data.date, '2026-11-03');
  assert.equal(rooms.data.buildingIndex, 1); assert.equal(rooms.data.floor, '2'); assert.equal(rooms.data.blockIndex, 2);
  rooms.onHide(); e.context.setQuery({ term: 'spring', week: 2 }); rooms.onShow();
  assert.equal(rooms.data.termIndex, 1); assert.equal(rooms.data.weekIndex, 1); assert.equal(rooms.data.date, '2026-03-10');
  assert.equal(rooms.data.floor, '2'); assert.equal(rooms.data.blockIndex, 2); assert.equal(e.writes.length, 0);
  rooms.onUnload();
});

test('账号读取状态通知不会重置空教室的手选日期、教学周、楼层和大节', () => {
  const e = environment(), rooms = e.page('rooms');
  rooms.change({ currentTarget: { dataset: { field: 'weekIndex' } }, detail: { value: 8 } });
  rooms.selectFloor(tap({ floor: '2' })); rooms.selectBlock(tap({ index: 1 })); e.notify();
  assert.equal(rooms.data.queryMode, 'manual'); assert.equal(rooms.data.weekIndex, 8);
  assert.equal(rooms.data.date, ''); assert.equal(rooms.data.floor, '2'); assert.equal(rooms.data.blockIndex, 1);
  rooms.dateChange({ detail: { value: '2026-10-20' } }); e.notify();
  assert.equal(rooms.data.queryMode, 'calendar'); assert.equal(rooms.data.date, '2026-10-20');
  assert.equal(rooms.data.weekIndex, 6); assert.equal(rooms.data.floor, '2'); assert.equal(rooms.data.blockIndex, 1);
  rooms.onUnload();
});

test('没有确认开学日期的手动周不假装对应今天，跨页手选周仍能查公开排课', () => {
  const e = environment({ manual: true }), rooms = e.page('rooms');
  assert.equal(rooms.data.date, ''); assert.equal(rooms.data.dateLabel, '手动周');
  rooms.onHide(); e.context.setQuery({ week: 9 }); rooms.onShow();
  assert.equal(rooms.data.date, ''); assert.equal(rooms.data.weekIndex, 8); assert.equal(rooms.data.queryMode, 'manual');
  assert.match(rooms.data.queryLabel, /手动第9周/); assert.equal(rooms.data.queryValid, true);
  rooms.onUnload();
});

test('空教室自己切换学期后回今天使用新的学期日期，不沿用旧开学日期', () => {
  const e = environment(); e.context.setQuery({ term: 'spring', week: 2 }); const rooms = e.page('rooms');
  rooms.change({ currentTarget: { dataset: { field: 'termIndex' } }, detail: { value: 0 } }); rooms.today();
  assert.equal(rooms.data.termIndex, 0); assert.equal(rooms.data.weekIndex, 5);
  assert.equal(rooms.data.date, '2026-10-13'); assert.equal(rooms.data.queryValid, true);
  rooms.onUnload();
});

test('手动第9周周三进入教室详情，按日仍显示所选周三的原时段', () => {
  const e = environment({ manual: true }); e.context.setQuery({ week: 9 }); const rooms = e.page('rooms');
  rooms.change({ currentTarget: { dataset: { field: 'dayIndex' } }, detail: { value: 2 } });
  const room = rooms.results.find(value => value.room === '201'); rooms.open(tap({ id: room.id }));
  const route = new URL(e.routes[e.routes.length - 1], 'https://example.invalid');
  assert.equal(route.searchParams.get('date'), ''); assert.equal(route.searchParams.get('weekday'), '3');
  const detail = e.page('room-detail', Object.fromEntries(route.searchParams)); detail.viewChange(tap({ view: 'day' }));
  assert.equal(detail.data.weekday, 3); assert.equal(detail.data.weekIndex, 8); assert.equal(detail.data.view, 'day');
  assert.equal(detail.data.dayMeetings.length, 1); assert.equal(detail.data.dayMeetings[0].id, 'room-201');
  assert.equal(detail.data.dayMeetings[0].weekdayLabel, '周三'); assert.equal(e.writes.length, 0); rooms.onUnload();
});

test('首页课程详情跟随真正显示的默认方案，之前选另一方案不会使详情变空', () => {
  const e = environment({ website: true }); e.context.setQuery({ planId: 'plan-B', planning: true });
  const home = e.page('home'); assert.equal(home.data.primary.id, 'A'); home.open(tap({ id: 'A' }));
  const route = new URL(e.routes[e.routes.length - 1], 'https://example.invalid');
  assert.equal(route.searchParams.get('plan'), 'plan-A'); assert.equal(route.searchParams.get('planning'), '0');
  const detail = e.page('cloud-detail', Object.fromEntries(route.searchParams));
  assert.equal(detail.data.meeting.id, 'A'); e.context.setQuery({ planId: 'plan-B', planning: true }); detail.refresh();
  assert.equal(detail.data.meeting.id, 'A'); assert.equal(e.writes.length, 0);
  detail.onUnload(); home.onUnload();
});

test('首页教务课程详情保留教务来源，历史详情路由也不会继承手选方案', () => {
  const e = environment({ website: true, academic: true }); e.context.setQuery({ planId: 'plan-B', planning: true });
  const home = e.page('home'); assert.equal(home.data.primary.id, 'official'); home.open(tap({ id: 'official' }));
  const route = new URL(e.routes[e.routes.length - 1], 'https://example.invalid');
  const detail = e.page('cloud-detail', Object.fromEntries(route.searchParams));
  assert.equal(detail.data.meeting.id, 'official'); assert.equal(detail.data.sourceLabel, '网站教务课表');
  const oldRoute = e.page('cloud-detail', { id: 'official', term: 'fall' });
  assert.equal(oldRoute.data.meeting.id, 'official'); assert.equal(e.writes.length, 0);
  oldRoute.onUnload(); detail.onUnload(); home.onUnload();
});

test('固定详情上下文不放宽账号归属，切号与A回A的新会话立即清除原详情', () => {
  const e = environment({ website: true }); const detail = e.page('cloud-detail', { id: 'A', term: 'fall', plan: 'plan-A', planning: '1' });
  assert.equal(detail.data.meeting.id, 'A'); e.identity('account-B', 2); detail.refresh();
  assert.equal(detail.data.meeting, null); assert.equal(detail.data.sections.length, 0);
  e.identity('account-A', 3); detail.refresh(); assert.equal(detail.data.meeting, null);
  assert.equal(detail.data.sections.length, 0); detail.onUnload();
});

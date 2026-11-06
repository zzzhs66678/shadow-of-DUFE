import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readWebsiteFile } from '../scripts/website-source.mjs';

const require = createRequire(import.meta.url);
const { roomFloor, clockSelection, roomRows } = require('../src/pages/rooms/room-model.js');
const domain = require('../src/lib/domain.js');
const catalog = JSON.parse(readWebsiteFile('public/data/course-data.json'));
const query = { term: 'fall', week: 7, weekday: 4, block: 2, queryValid: true };
const meeting = (changes = {}) => ({ id: 'first', sectionId: 'section-first', courseId: 'course-first', title: '同名课程',
  term: 'fall', weeks: [7], weekday: 4, block: 2, periods: [3, 4], building: '甲楼', room: '101', ...changes });

test('房间楼层识别保留十层、翼楼、J编号与未知原始身份', () => {
  const cases = { '1010': '10', '1014': '10', 'E101': '1', 'W201': '2', 'J4-3': '4', 'Ｅ１０１': '1',
    '1010/1014': '?', 'LAB202': '?', '体育场2': '?', '报告厅': '?', '12345': '?' };
  for (const [room, floor] of Object.entries(cases)) assert.equal(roomFloor(room), floor, room);
});

test('中国时区在课间与午休选择下一未结束大节，全天结束保留末段，未知钟点不猜', () => {
  const periods = catalog.periods;
  for (const [time, index, mode] of [
    ['07:00', 0, 'next'], ['08:10', 0, 'current'], ['09:35', 1, 'next'], ['09:55', 1, 'current'],
    ['12:00', 2, 'next'], ['15:25', 3, 'next'], ['18:15', 3, 'current'], ['20:40', 3, 'last'], ['23:59', 3, 'last'],
  ]) assert.deepEqual(clockSelection(periods, new Date('2026-10-15T' + time + ':00+08:00')), { index, mode }, time);
  assert.deepEqual(clockSelection([{ time: '待确认' }, { time: '25:00–26:00' }], new Date()), { index: 0, mode: 'manual' });
  assert.deepEqual(clockSelection(periods, new Date('invalid')), { index: 0, mode: 'manual' });
});

test('之远9层与网站相同查询保持6/9，下一课来自同日有效周具体meeting', () => {
  const rows = roomRows(catalog, query), floor = rows.filter(room => room.building === '之远楼' && room.floor === '9');
  assert.equal(floor.length, 9);
  assert.equal(floor.filter(room => room.free).length, 6);
  assert.equal(rows.filter(room => room.building === '之远楼' && room.free).length, 38);
  for (const [room, time] of [['901', '18:15'], ['902', '13:00'], ['903', '13:00'], ['909', '18:15'], ['916', '13:00']]) {
    const row = floor.find(item => item.room === room);
    assert.equal(row.nextTime, time, room);
    assert.equal(row.nextLabel, '下节课 ' + time, room);
    const next = catalog.schedules.find(item => item.id === row.nextId);
    assert.equal(next.building, row.building); assert.equal(next.room, row.room);
    assert.equal(next.term, query.term); assert.equal(next.weekday, query.weekday); assert.ok(next.weeks.includes(query.week));
  }
  assert.equal(floor.find(room => room.room === '904').currentTitle, '明清经济变迁与早期经济全球化');
  assert.equal(floor.find(room => room.room === '907').currentTitle, '中国税收');
  assert.equal(floor.find(room => room.room === '910').currentTitle, '舆情危机管理');
  assert.equal(floor.find(room => room.room === '914').nextLabel, '后续无已知排课');
  assert.deepEqual(rows.filter(room => room.building === '之远楼' && room.floor === '10').map(room => room.room), ['1010', '1014', '1015']);
});

test('每栋所有楼层的房间与未排课数加总一致，房间目录仅来自当前学期', () => {
  const rows = roomRows(catalog, query);
  for (const building of catalog.buildings) {
    const actual = rows.filter(row => row.building === building);
    const expected = new Set(catalog.schedules.filter(row => row.term === query.term && row.building === building && row.room).map(row => row.room));
    assert.deepEqual(new Set(actual.map(row => row.room)), expected, building);
    const floors = new Set(actual.map(row => row.floor));
    assert.equal([...floors].reduce((sum, floor) => sum + actual.filter(row => row.floor === floor).length, 0), actual.length);
    assert.equal([...floors].reduce((sum, floor) => sum + actual.filter(row => row.floor === floor && row.free).length, 0), actual.filter(row => row.free).length);
  }
  assert.equal(rows.some(row => row.building === '砺金楼' && row.room === '130'), false);
  const otherTerm = meeting({ id: 'spring-only', term: 'spring', room: '202' });
  assert.deepEqual(domain.classroomAvailability([meeting(), otherTerm], { buildings: ['甲楼'], ...query }).map(row => row.room), ['101']);
});

test('跨大节按真实节次判断，保留具体同名课程与教学班，不复制网站block漏判', () => {
  const rows = roomRows(catalog, query), room = rows.find(row => row.building === '笃行楼' && row.room === '302');
  const real = catalog.schedules.find(row => row.id === 'fall-81110942F-01-96');
  assert.equal(real.sectionId, 'fall-81110942F-01-97');
  assert.deepEqual(real.periods, [1, 2, 3, 4]); assert.equal(real.block, 1);
  assert.equal(room.free, false); assert.equal(room.currentTitle, '智慧城市建设创新与实践');
  assert.equal(catalog.schedules.some(row => row.term === query.term && row.building === room.building && row.room === room.room &&
    row.weekday === query.weekday && row.weeks.includes(query.week) && row.block === query.block), false);
  assert.deepEqual(catalog.buildings.map(building => rows.filter(row => row.building === building && row.free).length), [38, 6, 5, 6, 8]);
});

test('下一课不串学期、星期、周次、楼栋或同名课，使用实际节次钟点且不拆同大节', () => {
  const schedules = [meeting({ periods: [1, 2], block: 1 }),
    meeting({ id: 'same-block', periods: [4] }),
    meeting({ id: 'different-term', term: 'spring', periods: [5] }),
    meeting({ id: 'different-day', weekday: 5, periods: [5] }),
    meeting({ id: 'different-week', weeks: [8], periods: [5] }),
    meeting({ id: 'different-building', building: '乙楼', periods: [5] }),
    meeting({ id: 'different-room', room: '102', periods: [5] }),
    meeting({ id: 'exact-next', sectionId: 'second-section', courseId: 'second-course', periods: [6, 7], block: 3 }),
    meeting({ id: 'discontinuous', sectionId: 'discontinuous-section', periods: [2, 8], block: 1 }),
    meeting({ id: 'unknown-clock', periods: [11, 12], block: 4 })];
  const fixture = { buildings: ['甲楼', '乙楼'], schedules }, original = structuredClone(fixture);
  const row = roomRows(fixture, query).find(row => row.building === '甲楼' && row.room === '101');
  assert.equal(row.nextId, 'exact-next'); assert.equal(row.nextTime, '13:50'); assert.equal(row.nextLabel, '下节课 13:50');
  const last = roomRows(fixture, { ...query, block: 4 }).find(row => row.building === '甲楼' && row.room === '101');
  assert.equal(last.nextId, 'unknown-clock'); assert.equal(last.nextTime, ''); assert.equal(last.nextLabel, '下节课 第11、12节');
  const afternoon = roomRows(fixture, { ...query, block: 3 }).find(row => row.building === '甲楼' && row.room === '101');
  assert.equal(afternoon.nextId, 'discontinuous'); assert.equal(afternoon.nextTime, '18:15'); assert.equal(afternoon.nextLabel, '下节课 18:15');
  assert.deepEqual(fixture, original);
});

test('无效日期或周次保留当前学期房间但不声称未排课，不生成下一课信息', () => {
  for (const options of [{ ...query, queryValid: false }, { ...query, week: null }, { ...query, week: 19 }]) {
    const rows = roomRows(catalog, options);
    assert.ok(rows.length > 0);
    assert.ok(rows.every(row => row.free === null && row.stateLabel === '日期未确认' && !row.currentTitle && !row.nextId && !row.nextTime && !row.nextLabel));
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domain = require('../dist/lib/domain.js');
const now = new Date('2026-10-13T02:00:00Z');

function fixture() {
  let identity = null, website = false, manual = false, selectedPlan = 'main';
  const calls = [], writes = [];
  const account = {
    context: () => identity, websiteSource: () => website,
    getCloud: () => ({ plans: [{ id: selectedPlan }] }),
    readStatus: () => ({ phase: 'ready', error: '', updatedAt: null })
  };
  const cloudView = { read(_catalog, options) {
    calls.push(structuredClone(options));
    const term = options.term || 'fall';
    return { source: website ? 'website' : 'local', readOnly: website, ready: true, term,
      planId: website ? options.planId || selectedPlan : undefined,
      maximumWeek: 30, meetings: [], settings: {
        mode: manual ? 'manual' : 'auto', week: 4,
        startDate: term === 'fall' ? '2026-09-07' : '2026-03-02'
      } };
  } };
  const commonJs = { exports: {} };
  vm.runInNewContext(fs.readFileSync(new URL('../dist/lib/view-context.js', import.meta.url), 'utf8'), {
    module: commonJs, require: name => ({ './account': account, './cloud-view': cloudView, './domain': domain })[name],
    wx: { setStorageSync: (...args) => writes.push(args), request: () => writes.push('request') }, Date
  });
  return { context: commonJs.exports, calls, writes,
    source(user, epoch = 1, enabled = true) { identity = user ? { userId: user, epoch } : null; website = Boolean(user && enabled); },
    manual() { manual = true; }, removePlan() { selectedPlan = 'new-plan'; }
  };
}

test('跨页查询统一学期与教学周，查看不修改本机设置或网站数据，今天页继续使用真实日期', () => {
  const f = fixture();
  f.context.setQuery({ term: 'fall', week: 9 });
  const table = f.context.read({}, { now }), rooms = f.context.read({}, { now });
  assert.equal(table.queryWeek, 9); assert.equal(table.queryDate, '2026-11-03');
  assert.equal(rooms.queryWeek, table.queryWeek); assert.equal(rooms.queryDate, table.queryDate);
  const home = f.context.read({}, { useQuery: false, now });
  assert.equal(home.queryWeek, 6); assert.equal(home.queryDate, '2026-10-13');
  assert.equal(f.writes.length, 0);
  f.context.setQuery({ term: 'spring' });
  assert.equal(f.context.read({}, { now }).term, 'spring');
  assert.notEqual(f.context.read({}, { now }).queryWeek, 9);
});

test('手动周没有假日历；30周按真实开学日换算；坏输入不会半更新查询', () => {
  const f = fixture();
  f.context.setQuery({ week: 30 });
  assert.equal(f.context.read({}, { now }).queryDate, '2027-03-30');
  assert.throws(() => f.context.setQuery({ term: 'spring', week: 31 }), /1至30/);
  assert.equal(f.context.read({}, { now }).term, 'fall');
  assert.equal(f.context.read({}, { now }).queryWeek, 30);
  f.manual();
  const manual = f.context.read({}, { now });
  assert.equal(manual.queryDate, ''); assert.equal(manual.weekInfo.state, 'manual');
  assert.equal(manual.queryWeek, 30);
  assert.throws(() => f.context.setQuery({ date: '2026-02-30' }), /日期无效/);
  assert.equal(f.context.read({}, { now }).queryWeek, 30);
});

test('切号、网站/本机切换和A→B→A会清除查询方案及未消费的教室入口', () => {
  const f = fixture(); f.source('A', 1);
  f.context.setQuery({ week: 9, planId: 'main', planning: true });
  f.context.setRoomEntry({ building: '之远楼', room: '101', block: 2, week: 9 });
  f.source('B', 2);
  assert.equal(f.context.takeRoomEntry(), null);
  assert.equal(f.context.read({}, { now }).queryWeek, 6);
  assert.equal(f.context.read({}, { now }).planning, false);
  f.context.setQuery({ week: 12 }); f.source('A', 3);
  assert.equal(f.context.read({}, { now }).queryWeek, 6);
  f.context.setQuery({ week: 9 }); f.source('A', 3, false);
  assert.equal(f.context.read({}, { now }).queryWeek, 6);
});

test('教室快捷入口仅消费一次并保持真实楼名；失效方案不恢复旧选择', () => {
  const f = fixture(); f.source('A');
  f.context.setQuery({ planId: 'main' });
  f.context.setRoomEntry({ building: '梁园校区 · 之远楼', room: '101', block: 2, term: 'fall', date: '2026-11-03' });
  const entry = f.context.takeRoomEntry();
  assert.equal(entry.building, '梁园校区 · 之远楼'); assert.equal(entry.date, '2026-11-03');
  assert.equal(f.context.takeRoomEntry(), null);
  f.removePlan();
  assert.equal(f.context.read({}, { now }).resolvedPlanId, 'new-plan');
  assert.equal(f.calls.at(-1).planId, undefined);
});

function realAccount() {
  for (const name of ['account', 'api', 'catalog', 'cloud-view', 'view-context', 'store', 'planner']) {
    delete require.cache[require.resolve('../dist/lib/' + name + '.js')];
  }
  const memory = new Map();
  globalThis.wx = { getStorageSync: k => memory.get(k) || '', setStorageSync: (k, v) => memory.set(k, structuredClone(v)), removeStorageSync: k => memory.delete(k) };
  const api = require('../dist/lib/api.js'), catalog = require('../dist/lib/catalog.js').getCatalog();
  let fail = false, release;
  const user = { id: '11111111-1111-4111-8111-111111111111', username: 'synthetic', displayName: 'momo' };
  api.request = async p => {
    if (p.endsWith('/login')) return { user, deviceToken: 'd'.repeat(43), session: { accessToken: 'a'.repeat(43), expiresAt: new Date(Date.now() + 3600000).toISOString() } };
    if (p.endsWith('/session')) return { user };
    if (p.endsWith('/snapshot')) { if (fail) throw new Error('synthetic unavailable'); if (release === 'pause') return new Promise(r => { release = r; }); return { revision: 0, state: null }; }
    if (p === '/api/catalog/current') return { courses: { fullUrl: '/api/catalog/releases/' + 'a'.repeat(64) + '/full' } };
    if (p.startsWith('/api/catalog/releases/')) return structuredClone(catalog);
    if (p.endsWith('/logout')) return {};
    throw new Error('Unexpected synthetic path');
  };
  const account = require('../dist/lib/account.js');
  return { account, fail(value) { fail = value; }, pause() { release = 'pause'; }, resume() { release({ revision: 0, state: null }); } };
}

test('账号读取明确区分首次失败、加载、成功与上次内容，退出立即清除旧状态', async () => {
  const f = realAccount(); await f.account.login('synthetic', 'SyntheticPassword!');
  f.fail(true); await assert.rejects(f.account.refresh());
  assert.equal(f.account.readStatus().phase, 'error'); assert.equal(f.account.getCloud(), null);
  f.fail(false); f.pause(); const pending = f.account.refresh();
  assert.equal(f.account.readStatus().phase, 'loading');
  await Promise.resolve(); await Promise.resolve(); f.resume(); await pending;
  assert.equal(f.account.readStatus().phase, 'ready');
  f.fail(true); await assert.rejects(f.account.refresh());
  assert.equal(f.account.readStatus().phase, 'stale');
  assert.ok(f.account.getCloud()); assert.equal(f.account.readStatus().error, '暂时无法读取网站内容，请重试。');
  await f.account.logout(); assert.equal(f.account.readStatus().phase, 'idle');
  assert.equal(f.account.readStatus().error, ''); assert.equal(f.account.getCloud(), null);
});

// Browser layout approximation of the real WXML + WXSS. This does not emulate WeChat APIs or its renderer.
// Needs the website repository's existing @playwright/test; not shipped inside the mini-program.
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from '@playwright/test';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url), { getCatalog } = require('../dist/lib/catalog.js');
const catalogue = getCatalog(), store = require('../dist/lib/store.js');
const viewContext = require('../dist/lib/view-context.js');
const output = path.resolve(process.argv[2] || path.join(root, 'dist-layout-check'));
await fs.mkdir(output, { recursive: true });
const memory = new Map();
globalThis.wx = { getStorageSync: key => structuredClone(memory.get(key) || ''), setStorageSync: (key, value) => memory.set(key, structuredClone(value)), removeStorageSync:key=>memory.delete(key),
  showModal() {}, showToast() {},navigateTo(){},switchTab(){},request(options){options.success({statusCode:404,data:{}});} };
const state = store.defaults(catalogue.catalogId);
const planner = require('../dist/lib/planner.js');
const domain = require('../dist/lib/domain.js'), { chinaDate } = domain;
planner.upsert({ id: 'layout-task', kind: 'task', title: '会计练习题：核对分录与计算过程', date: chinaDate(), courseId: '', completed: false, notes: '从课堂要求开始，做完后标记完成。' });
const candidates = catalogue.sections.filter(s => s.term === 'fall' && s.meetings.some(m => m.weekday === 1 && m.weeks.includes(1)) && catalogue.courseById.has(s.courseId));
state.sectionIds = candidates.slice(0, 4).map(s => s.id); store.save(state);
function load(name, options = {}) {
  const filename = path.join(root, 'dist/pages', name, 'index.js');
  let page;
  return fs.readFile(filename, 'utf8').then(code => {
    vm.runInNewContext(code, { require: createRequire(filename), Page: p => { page = p; }, wx, setTimeout, clearTimeout }, { filename });
    page.data = structuredClone(page.data); page.setData = patch => Object.assign(page.data, patch);
    page.onLoad?.(options); page.onShow?.(); return page;
  });
}
const dist = path.join(root, 'dist');
// Expand real local styles before rendering. No browser profile, local file URL, or
// live mini-program session is used: every preview is a new in-memory document.
async function expandCss(filename, parents = []) {
  if (parents.includes(filename)) throw new Error('Circular WXSS import: ' + filename);
  const source = await fs.readFile(filename, 'utf8');
  const imports = [...source.matchAll(/@import\s+(['"])([^'"]+)\1\s*;/g)];
  let expanded = source;
  for (const match of imports) {
    const imported = path.resolve(path.dirname(filename), match[2]);
    if (!imported.startsWith(dist + path.sep)) throw new Error('WXSS import outside dist: ' + imported);
    expanded = expanded.replace(match[0], await expandCss(imported, [...parents, filename]));
  }
  return expanded;
}
function normalizeWxml(source) {
  // HTML does not honor self-closing custom elements (including t-icon/image).
  // Match tag boundaries outside quotes so comparison operators in bindings are safe.
  return source.replace(/<([A-Za-z][\w:-]*)(?:(?:"[^"]*"|'[^']*'|[^'">])*)\/\s*>/g,
    (tag, name) => tag.replace(/\/\s*>$/, '></' + name + '>'));
}
const componentRoot = path.join(dist, 'miniprogram_npm/tdesign-miniprogram');
const components = {};
let componentCss = '';
const componentNames = ['icon', 'search', 'button', 'tag', 'cell', 'cell-group', 'tabs', 'tab-panel', 'switch', 'sticky', 'badge', 'loading', 'image', 'empty'];
const runtimeSources = {};
async function collectRuntime(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) await collectRuntime(filename);
    else if (/\.(?:js|wxs)$/.test(entry.name)) runtimeSources['/' + path.relative(dist, filename).split(path.sep).join('/')] = await fs.readFile(filename, 'utf8');
  }
}
await collectRuntime(path.join(dist, 'miniprogram_npm'));
async function importedTemplates(filename, seen = new Set()) {
  if (seen.has(filename)) return '';
  seen.add(filename);
  const source = await fs.readFile(filename, 'utf8');
  let result = '';
  for (const match of source.matchAll(/<import\s+src=["']([^"']+)["'][^>]*\/?\s*>/g)) {
    const imported = path.resolve(path.dirname(filename), match[1]);
    if (!imported.startsWith(componentRoot + path.sep)) throw new Error('Component import outside selected TDesign output: ' + imported);
    result += await importedTemplates(imported, seen) + await fs.readFile(imported, 'utf8');
  }
  return result;
}
for (const name of componentNames) {
  const base = path.join(componentRoot, name, name);
  components['t-' + name] = {
    template: normalizeWxml(await fs.readFile(base + '.wxml', 'utf8')),
    imports: normalizeWxml(await importedTemplates(base + '.wxml')),
    runtime: '/miniprogram_npm/tdesign-miniprogram/' + name + '/' + name + '.js',
    directory: '/miniprogram_npm/tdesign-miniprogram/' + name
  };
  componentCss += '\n' + await expandCss(base + '.wxss');
}
const assets = {};
async function collectAssets(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) await collectAssets(filename);
    else if (/\.(?:png|jpe?g|webp|gif|svg)$/i.test(entry.name)) {
      const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' }[path.extname(entry.name).slice(1).toLowerCase()];
      assets['/' + path.relative(dist, filename).split(path.sep).join('/')] = 'data:' + type + ';base64,' + (await fs.readFile(filename)).toString('base64');
    }
  }
}
await collectAssets(path.join(dist, 'assets'));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const css = await expandCss(path.join(dist, 'app.wxss'));
const app = JSON.parse(await fs.readFile(path.join(root, 'dist/app.json'), 'utf8'));
const navigationAssets = await Promise.all(app.tabBar.list.map(async tab => ({ text: tab.text,
  normal: 'data:image/png;base64,' + (await fs.readFile(path.join(dist, tab.iconPath))).toString('base64'),
  selected: 'data:image/png;base64,' + (await fs.readFile(path.join(dist, tab.selectedIconPath || tab.iconPath))).toString('base64') })));
const navigation = selected => navigationAssets.map((tab, index) => '<div class="preview-tab' + (index === selected ? ' active' : '') + '"><img src="' +
  (index === selected ? tab.selected : tab.normal) + '"><span>' + tab.text + '</span></div>').join('');
const screenshots = [];
const observations = [];
const firstViewportChecks = [];
// A browser checkbox has a different intrinsic size from WeChat's native switch.
// Keep the native control's approximate footprint explicit; this is still not its runtime.
const nativeControlApproximationCss = '[data-wx-tag="switch"]{appearance:none;-webkit-appearance:none;display:inline-block;position:relative;flex:0 0 52px;width:52px;height:32px;padding:0;margin:0;border-radius:16px;background:#e5e5ea;vertical-align:middle}[data-wx-tag="switch"]:checked{background:var(--preview-switch-color,#07c160)}[data-wx-tag="switch"]::before{content:"";position:absolute;left:3px;top:3px;width:26px;height:26px;background:#fff;border-radius:50%;box-shadow:0 1px 2px #0002}[data-wx-tag="switch"]:checked::before{transform:translateX(20px)}' + '[data-wx-tag="scroll-view"][show-scrollbar="false"]{scrollbar-width:none}[data-wx-tag="scroll-view"][show-scrollbar="false"]::-webkit-scrollbar{display:none}';
function calendarPreview(p, otherWeek=false) {
  const today=domain.chinaDate(),monday=new Date(domain.dateNumber(today)-(domain.weekdayOf(today)-1+14)*86400000).toISOString().slice(0,10);
  const state=store.load(catalogue);state.term='fall';state.terms.fall={mode:'auto',startDate:monday,week:1};store.save(state);viewContext.clear();p.loadContext();
  if(otherWeek)p.weekChange({detail:{value:0}});
}
// Fixture-only rendering of the same known individual-period clocks as home.
// Unknown or unsupported periods deliberately retain an empty clock label.
const FIXTURE_PERIOD_CLOCKS = [['08:00', '08:45'], ['08:50', '09:35'], ['09:55', '10:40'], ['10:45', '11:30'],
  ['13:00', '13:45'], ['13:50', '14:35'], ['14:40', '15:25'], ['18:15', '19:00'], ['19:05', '19:50'], ['19:55', '20:40']];
function fixtureMeeting(raw) {
  const meeting = domain.meetingView(raw), periods = meeting.periods;
  if (!periods?.length || periods.some(period => !Number.isInteger(period) || !FIXTURE_PERIOD_CLOCKS[period - 1])) return { ...meeting, blockTime: '', start: null, end: null };
  const startTime = FIXTURE_PERIOD_CLOCKS[Math.min(...periods) - 1][0], endTime = FIXTURE_PERIOD_CLOCKS[Math.max(...periods) - 1][1];
  return { ...meeting, blockTime: startTime + '–' + endTime, start: planner.timeNumber(startTime), end: planner.timeNumber(endTime) };
}
function roomsWebsiteQuery(page) {
  const buildingIndex = page.data.buildings.indexOf('之远楼');
  if (buildingIndex < 1) throw new Error('The locked public catalogue has no 之远楼 fixture');
  for (const [field, value] of [['termIndex', 0], ['weekIndex', 6], ['dayIndex', 3], ['blockIndex', 1], ['buildingIndex', buildingIndex]]) {
    page.change({ currentTarget: { dataset: { field } }, detail: { value } });
  }
}
const cases = [
  { name: 'home', page: 'home' }, { name: 'home-empty', page: 'home', empty: true },
  { name: 'home-primary', page: 'home', synthetic: true, prepare(p) {
    const section = candidates[0], meeting = fixtureMeeting(section.meetings[0]);
    p.setData({ primary: meeting, primaryLabel: '所选周课程', primaryDateLabel: '', manual: true, week: 1,
      hasWorkspace: true, hasTimetable: true, agenda: [{ id: meeting.id, key: 'course-' + meeting.id, kind: 'course', kindLabel: '课程',
        title: meeting.title, time: meeting.blockTime || meeting.periodLabel, meta: meeting.location + ' · ' + (meeting.teacher || '教师未标注'), past: false }] });
  } },
  { name: 'home-long-title', page: 'home', synthetic: true, prepare(p) {
    const section = candidates.reduce((longest, item) => (catalogue.courseById.get(item.courseId)?.title.length || 0) >
      (catalogue.courseById.get(longest.courseId)?.title.length || 0) ? item : longest, candidates[0]);
    p.setData({ primary: fixtureMeeting(section.meetings[0]), primaryLabel: '所选周课程', primaryDateLabel: '', manual: true, week: 1,
      hasWorkspace: true, hasTimetable: true });
  } },
  { name: 'home-read-loading', page: 'home', synthetic: true, prepare(p) {
    p.setData({ readOnly: true, cloudReady: false, readPhase: 'loading', manual: false, week: null, weekLabel: '尚未读取', hasWorkspace: false, hasTimetable: false,
      primary: null, agenda: [], laterTasks: [], exams: [] });
  } },
  { name: 'home-read-error', page: 'home', synthetic: true, prepare(p) {
    p.setData({ readOnly: true, cloudReady: false, readPhase: 'error', manual: false, week: null, weekLabel: '尚未读取', readError: '暂时无法读取网站内容，请检查网络后重试。',
      hasWorkspace: false, hasTimetable: false, primary: null, agenda: [], laterTasks: [], exams: [] });
  } },
  { name: 'home-planning-only', page: 'home', planningOnly: true },
  { name: 'courses', page: 'courses' }, { name: 'courses-library', page: 'courses', prepare(p) { p.setData({ query: '会计' }); p.search(); } },
  { name: 'courses-search-empty', page: 'courses', synthetic: true, prepare(p) { p.setData({ query: '无匹配课程排版测试' }); p.search(); } },
  { name: 'timetable', page: 'timetable', prepare(p) { p.setData({ weekday: 1 }); p.refresh(); } },
  { name: 'timetable-seven', page: 'timetable', internalScroll: true, prepare(p) { p.toggleWeekends(); } },
  { name: 'timetable-day', page: 'timetable', prepare(p) { p.setData({ weekday: 1 }); p.refresh(); p.viewChange({ currentTarget: { dataset: { view: 'day' } } }); } },
  { name: 'timetable-context', page: 'timetable', prepare(p) { p.toggleContext(); } },
  { name: 'timetable-calendar', page: 'timetable', synthetic:true,prepare(p){calendarPreview(p);} },
  { name: 'timetable-other-week', page: 'timetable', synthetic:true,prepare(p){calendarPreview(p,true);} },
  { name: 'timetable-fourteen', page: 'timetable', synthetic: true, prepare(p) { p.setData({ periodRows: Array.from({ length: 14 }, (_, i) => i + 1), boardHeight: 14 * 44,
    boardLessons: [...p.data.boardLessons, { index: p.data.boardLessons.length, title: '第11–14节（排版测试）', location: '测试地点', top: 10 * 44, height: 4 * 44, left: 40, width: 20, meetingIds: [], conflict: false }] }); } },
  { name: 'rooms', page: 'rooms' }, { name: 'rooms-advanced', page: 'rooms', prepare(p) { p.toggleAdvanced(); } },
  { name: 'rooms-floor9', page: 'rooms', fixtureNote: '公开目录 · 第7周周四第2时段 · 之远楼9层', prepare(p) {
    roomsWebsiteQuery(p);
    if (!p.data.floors.some(floor => floor.value === '9')) throw new Error('The locked public catalogue has no 之远楼9层 fixture');
    p.selectFloor({ currentTarget: { dataset: { floor: '9' } } });
  } },
  { name: 'rooms-unknown-date', page: 'rooms', synthetic: true, prepare(p) {
    p.dateChange({ detail: { value: '2026-10-15' } });
    if (p.data.queryValid) throw new Error('Unknown-date fixture unexpectedly has a confirmed start date');
  } },
  { name: 'rooms-unlabelled-long', page: 'rooms', synthetic: true, fixtureNote: '合成排版 · 长编号与未标注均为测试', prepare(p) {
    roomsWebsiteQuery(p);
    p.results = p.results.map(room => ({ ...room, free: null, stateLabel: '排版测试', currentTitle: '' }));
    p.results.push({ id: 'layout-only-unlabelled-long', building: '合成排版教学楼', room: '排版测试专用编号-LONG-ROOM-2026-ABCDEFGHIJKLMN',
      floor: '?', free: null, stateLabel: '排版测试', currentTitle: '' });
    const floors = p.data.floors.filter(floor => floor.value !== '?').map(floor => ({ ...floor, count: 0, ratio: 0 }));
    p.setData({ buildingLabel: '合成排版教学楼', queryLabel: '合成排版 · 非真实查询结果', queryValid: false,
      buildingOptions: p.data.buildingOptions.map(option => ({ ...option, label: option.name + ' —' })),
      floors: [...floors, { value: '?', anchor: 'rm-floor-layout-unlabelled', label: '未标注', count: 0,
        total: p.results.filter(room => room.floor === '?').length, ratio: 0, ariaLabel: '合成未标注楼层，排版测试' }], count: 0 });
    p.selectFloor({ currentTarget: { dataset: { floor: '?' } } });
  } },
  { name: 'detail', page: 'detail', prepare(p) { if (p.data.sections[0]) p.toggleSection({ currentTarget: { dataset: { id: p.data.sections[0].id } } }); } },
  { name: 'detail-collapsed', page: 'detail' },
  { name: 'cloud-detail-empty', page: 'cloud-detail' },
  { name: 'cloud-detail', page: 'cloud-detail', synthetic: true, prepare(p) { const section = candidates[0], course = catalogue.courseById.get(section.courseId), meetings = section.meetings.map(domain.meetingView);
    p.setData({ meeting: meetings[0], sourceLabel: '网站选课方案', termLabel: '上学期', courseCode: section.courseId, credits: String(course.credits) + '学分', sectionCount: 1, meetingCount: meetings.length,
      sections: [{ id: section.id, teacherLabel: section.teacher, summary: meetings[0].weekdayLabel + ' ' + meetings[0].periodLabel, sectionCode: '', classLabel: section.classNames, expanded: true, focused: true, meetings: meetings.map((meeting, index) => ({ ...meeting, focused: index === 0 })) }] }); } },
  { name: 'classes', page: 'classes', prepare(p) { p.choose({ currentTarget: { dataset: { name: candidates[0].classNames.split('、')[0] } } }); } },
  { name:'classes-saved',page:'classes',synthetic:true,prepare(p){p.choose({currentTarget:{dataset:{name:candidates[0].classNames.split('、')[0]}}});
    const state=store.load(catalogue);state.sectionIds=[...new Set([...state.sectionIds,...p.data.sections.map(s=>s.id)])];store.save(state);p.onShow();} },
  { name: 'settings', page: 'settings' }, { name: 'about', page: 'about' },
  { name: 'planner-list', page: 'planner' },
  { name: 'planner', page: 'planner', prepare(p) { p.begin({ currentTarget: { dataset: { kind: 'event' } } }); p.repeatChange({ detail: { value: true } }); } },
  { name:'planner-keyboard',page:'planner',synthetic:true,prepare(p){p.begin({currentTarget:{dataset:{kind:'task'}}});p.keyboardChange({detail:{height:300}});} },
  { name: 'room-detail', page: 'room-detail', internalScroll: true },
  { name: 'room-detail-day', page: 'room-detail', prepare(p) { p.viewChange({ currentTarget: { dataset: { view: 'day' } } }); } },
  { name: 'me', page: 'me' }, { name: 'account', page: 'account' },
  { name: 'account-error', page: 'account', synthetic: true, prepare(p) { p.setData({ error: '账号或密码不正确，请重新输入。', errorArea: 'login' }); } },
  { name: 'account-login-busy', page: 'account', synthetic: true, prepare(p) {
    p.setData({ identifier: 'layout-preview@example.invalid', busy: true, busyAction: 'login', password: '' });
  } },
  { name: 'account-loading', page: 'account', synthetic: true, prepare(p) { p.setData({ user: { username: '示例账号', displayName: '示例账号' }, readPhase: 'loading', ready: false }); } },
  { name: 'account-stale', page: 'account', synthetic: true, prepare(p) { p.setData({ user: { username: '示例账号', displayName: '示例账号' }, readPhase: 'stale', ready: true, plans: 2, readError: '暂时无法读取网站内容，请重试。' }); } },
  { name: 'me-long-name', page: 'me', synthetic: true, prepare(p) {
    p.setData({ user: { username: 'layout_preview', displayName: '公开合成昵称用于检查较长文本排版' }, identityTitle: '公开合成昵称用于检查较长文本排版',
      identityCaption: '会计学 · 2024级 · 合成展示班级', readOnly: true, ready: true, count: 12, tasks: 3, events: 2,
      saveTitle: '已读取网站内容', saveCaption: '网站内容供查看，编辑请在官网完成。' });
  } },
  { name: 'me-read-error', page: 'me', synthetic: true, prepare(p) {
    p.setData({ user: { username: 'layout_preview', displayName: '合成展示账号' }, identityTitle: '合成展示账号', identityCaption: '网站账号 layout_preview',
      readOnly: true, ready: false, count: 0, tasks: 0, events: 0, saveTitle: '网站内容读取未完成',
      saveCaption: '暂时无法读取网站课表和学习安排，请检查网络连接后，到账号页重新读取。' });
  } },
  { name: 'settings-auto', page: 'settings', synthetic: true, prepare(p) {
    p.autoChange({ detail: { value: true } }); p.dateChange({ detail: { value: '2026-09-07' } });
  } },
  { name: 'classes-list', page: 'classes' },
  { name: 'classes-search-empty', page: 'classes', synthetic: true, prepare(p) {
    p.input({ detail: { value: '无匹配班级排版测试' } });
  } },
  { name: 'planner-empty', page: 'planner', empty: true },
  { name: 'planner-event-empty', page: 'planner', empty: true, synthetic: true, prepare(p) {
    p.kindChange({ currentTarget: { dataset: { kind: 'event' } } });
  } },
  { name: 'planner-detail-long', page: 'planner', synthetic: true, prepare(p) {
    const item = { id: 'layout-long-detail', kind: 'task', title: '合成作业：复核课程报告中的表格与引用说明', date: chinaDate(), courseId: '', completed: false,
      notes: '这是用于检查详情阅读和滚动的合成备注。\n核对表格中的课程名称、教学班、有效周次与原始来源，保留必要说明。\n完成后再检查排版、公式与引用；长备注应当清楚、可阅读，操作按钮应当可达。\n'.repeat(4) };
    planner.upsert(item); p.refresh(); p.openRow({ currentTarget: { dataset: { key: 'task:' + item.id } } });
  } },
  { name: 'planner-website', page: 'planner', synthetic: true, prepare(p) {
    p.setData({ readOnly: true, ready: true, readStatus: 'ready', examNotice: '', editing: false });
    p.renderRows([{ id: 'layout-website-task', kind: 'task', title: '合成网站作业：完成课堂练习', date: chinaDate(), completed: false, notes: '只用于检查网站内容的只读展示。' }], catalogue, chinaDate());
  } },
  { name: 'planner-website-loading', page: 'planner', synthetic: true, prepare(p) {
    p.setData({ readOnly: true, ready: false, readStatus: 'loading', examNotice: '', rows: [], focusedRow: null, editing: false });
  } },
  { name: 'planner-website-error', page: 'planner', synthetic: true, prepare(p) {
    p.setData({ readOnly: true, ready: false, readStatus: 'error', readError: '暂时无法读取网站安排，请检查网络后重试。', examNotice: '', rows: [], focusedRow: null, editing: false });
    p.renderRows([], catalogue, chinaDate());
  } },
  { name: 'planner-website-stale', page: 'planner', synthetic: true, prepare(p) {
    p.setData({ readOnly: true, ready: true, readStatus: 'stale', readError: '当前连接未完成，上次读取的安排仍可查看。', examNotice: '', focusedRow: null, editing: false });
    p.renderRows([{ id: 'layout-stale-task', kind: 'task', title: '合成上次读取的作业：完成课堂练习', date: chinaDate(), completed: false, notes: '只用于检查更新失败时已有内容的展示。' }], catalogue, chinaDate());
  } },
  { name: 'account-refreshing-ready', page: 'account', synthetic: true, prepare(p) {
    p.setData({ user: { username: 'layout_preview', displayName: '合成展示账号' }, readPhase: 'loading', ready: true, plans: 2, busy: true, busyAction: 'reload', password: '' });
  } },
  { name: 'account-long-error', page: 'account', synthetic: true, prepare(p) {
    p.setData({ identifier: 'layout-preview@example.invalid', error: '当前网络未能完成登录。请检查网络连接后重新尝试；如果持续失败，可先使用本机课表，已有本机内容会保留。', errorArea: 'login' });
  } },
  { name: 'account-binding-prompt', page: 'account', synthetic: true, capabilityFixture: true, prepare(p) {
    // Render a guarded candidate state only. Do not call capabilities, login, or binding APIs.
    p.setData({ user: { username: 'layout_preview', displayName: '合成绑定提示' }, readPhase: 'ready', ready: true, plans: 2,
      wechatAvailable: false, wechatBindingAvailable: false, wechatLinked: false, bindingPrompt: true });
  } },
  { name: 'account-long-user', page: 'account', synthetic: true, prepare(p) {
    p.setData({ user: { username: 'layout_preview_long_name', displayName: '公开合成昵称用于检查较长账号名称排版' }, readPhase: 'ready', ready: true, plans: 2 });
  } },
  { name: 'planner-editor-long', page: 'planner', synthetic: true, prepare(p) {
    p.begin({ currentTarget: { dataset: { kind: 'task' } } });
    p.field({ currentTarget: { dataset: { field: 'title' } }, detail: { value: '合成排版作业：核对较长标题的换行与编辑体验' } });
    p.field({ currentTarget: { dataset: { field: 'notes' } }, detail: { value: '合成编辑备注，检查原生输入框的浏览器近似展示。\n保留换行，内容仅用于布局检查。' } });
  } },
];
function browserCss(source, width) {
  // Native tags become HTML elements below. Translate type selectors as well as nodes;
  // otherwise selectors such as `.rd-lesson view` silently lose their layout rules.
  const tags = { page: 'body', view: 'div', text: 'span', image: 'img', picker: '[data-wx-tag="picker"]', 'scroll-view': '[data-wx-tag="scroll-view"]' };
  return source.replace(/([^{}]+)\{/g, (whole, selector) => selector.trimStart().startsWith('@') ? whole :
    selector.replace(/(?<![\w.#-])(scroll-view|picker|page|view|text|image)(?![\w-])/g, tag => tags[tag]) + '{')
    .replace(/(-?\d+(?:\.\d+)?)rpx/g, (_, value) => Number(value) * width / 750 + 'px');
}
async function replayScrollTargets(page) {
  await page.locator('[data-wx-tag="scroll-view"][scroll-into-view]').evaluateAll(elements => {
    for (const element of elements) {
      const id = element.getAttribute('scroll-into-view');
      const target = id && element.querySelector('#' + CSS.escape(id));
      if (!target) continue;
      const outer = element.getBoundingClientRect(), inner = target.getBoundingClientRect();
      // Replay the declarative native target using HTML scroll geometry only.
      // This does not emulate native momentum, drag gestures, or animations.
      if (element.getAttribute('scroll-y') === 'true') element.scrollTop += inner.top - outer.top;
      if (element.getAttribute('scroll-x') === 'true') element.scrollLeft += inner.left - outer.left;
    }
  });
}
async function setUsableHeight(page) {
  await page.evaluate(() => {
    const height = selector => document.querySelector(selector)?.getBoundingClientRect().height || 0;
    // Native 100vh is the usable mini-program window. Deduct this preview's
    // explicit fixture/navigation/tabbar chrome, matching first-viewport.json.
    const available = innerHeight - height('.preview-fixture-note') - height('.preview-nav') - height('.preview-tabs');
    document.body.style.setProperty('--dufe-usable-height', Math.max(0, available) + 'px');
  });
}
try {
  for (const width of [320, 390]) {
    const web = await browser.newPage({ viewport: { width, height: 844 }, deviceScaleFactor: 1 });
    await web.route(/^https?:\/\//, route => route.abort());
    for (const scenario of cases) {
      const { name, page: pageName } = scenario;
      const savedSchedule = memory.get(store.KEY), savedPlanner = memory.get(planner.KEY);
      viewContext.clear();
      if (scenario.empty || scenario.planningOnly) memory.delete(store.KEY);
      if (scenario.empty) memory.delete(planner.KEY);
      const instance = await load(pageName, { id: candidates[0].courseId, term: 'fall', building: candidates[0].meetings[0].building, room: candidates[0].meetings[0].room, week: '1' });
      scenario.prepare?.(instance);
      const template = await fs.readFile(path.join(root, 'dist/pages', pageName, 'index.wxml'), 'utf8');
      const pageStyles = await expandCss(path.join(root,'dist/pages',pageName,'index.wxss')).catch(error=>{if(error.code==='ENOENT')return '';throw error;});
      const pageConfig = JSON.parse(await fs.readFile(path.join(root,'dist/pages',pageName,'index.json'),'utf8'));
      const tabIndex = app.tabBar.list.findIndex(tab => tab.pagePath === 'pages/' + pageName + '/index');
      const fixtureNote = scenario.fixtureNote || (scenario.capabilityFixture ? '合成候选状态 · 微信绑定尚未开放，仅检查布局' : scenario.synthetic ?
        '合成展示状态 · 未执行真实登录或微信授权' : '公开目录与本机测试数据 · 浏览器布局近似');
      const documentHtml = '<html lang="zh-CN"><head><meta charset="UTF-8"><style>' +
        browserCss(css+'\n'+componentCss+'\n'+pageStyles, width) + nativeControlApproximationCss +
        'body{margin:0}button,input,textarea{font-family:inherit}*{box-sizing:border-box}button,input,textarea{border:none}input{min-width:0;background:transparent}input::placeholder{color:var(--td-search-placeholder-color,var(--dufe-muted))}[data-wx-tag="image"]{object-fit:cover}.preview-fixture-note{padding:4px 8px;background:#f0f1f3;color:#6b7078;text-align:center;font-size:10px;line-height:16px}.preview-component{display:contents}.preview-component-icon{display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;flex-shrink:0;line-height:1}.preview-component-search{display:block;min-width:0}.preview-component-search .t-input__keyword{width:0;outline:0}.preview-nav{display:flex;align-items:center;justify-content:center;min-height:44px;padding:10px 86px;background:#fff;font-size:17px;font-weight:500;line-height:24px;text-align:center;color:var(--dufe-ink)} .preview-tabs{display:flex;position:fixed;bottom:0;left:0;right:0;background:var(--dufe-paper-raised);border-top:1px solid var(--dufe-line);justify-content:space-around;padding:9px 0 10px;z-index:10}.preview-tab{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:11px;line-height:15px;color:var(--dufe-muted);min-width:48px}.preview-tab img{width:23px;height:23px}.preview-tab.active{color:var(--dufe-red)}body.has-tabs .page{padding-bottom:90px}</style></head><body class="' + (tabIndex >= 0 ? 'has-tabs' : '') + '"><div class="preview-fixture-note">' + fixtureNote + '</div><div class="preview-nav">' + (pageConfig.navigationBarTitleText || app.window.navigationBarTitleText) + '</div><main id="root"></main>' + (tabIndex >= 0 ? '<nav class="preview-tabs">' + navigation(tabIndex) + '</nav>' : '') + '</body></html>';
      await web.setContent(documentHtml, { waitUntil: 'domcontentloaded' });
      await setUsableHeight(web);
      await web.evaluate(async ({ template, data, components, assets, runtimeSources }) => {
        const parsed = new DOMParser().parseFromString(template, 'text/html');
        const parsedComponents = Object.fromEntries(Object.entries(components).map(([name, component]) =>
          [name, new DOMParser().parseFromString(component.template, 'text/html')]));
        const definitionCache = {}, runtimeCache = {}, pendingTabs = [], componentOwners = new WeakMap();
        const previewInfo = { SDKVersion: '3.10.0', platform: 'devtools', system: 'browser-layout-approximation', screenWidth: innerWidth, windowWidth: innerWidth };
        const runtimeWx = { getAppBaseInfo: () => previewInfo, getWindowInfo: () => previewInfo, getDeviceInfo: () => previewInfo,
          getSystemInfoSync: () => previewInfo, canIUse: () => false, nextTick: callback => callback(), pageScrollTo() {} };
        const resolveModule = (source, parent) => {
          if (!source.startsWith('.')) throw new Error('Unexpected external component import: ' + source);
          const parts = parent.split('/').slice(0, -1);
          for (const part of source.split('/')) { if (part === '..') parts.pop(); else if (part !== '.') parts.push(part); }
          const base = parts.join('/');
          return [base, base + '.js', base + '/index.js'].find(candidate => runtimeSources[candidate]) || base;
        };
        let registering = '';
        function runtimeRequire(filename) {
          if (runtimeCache[filename]) return runtimeCache[filename].exports;
          const original = runtimeSources[filename];
          if (!original) throw new Error('Missing selected component module: ' + filename);
          const result = { exports: {} }; runtimeCache[filename] = result;
          // WXS reports constructor names as strings and preserves regexp string escapes.
          // Translate those two language differences, retaining the official helper source.
          const code = filename.endsWith('.wxs') ? original.replace(/\.constructor(?=\s*===?\s*['"](?:Array|Object|String)['"])/g, '.constructor.name')
            .replace(/\\([dDsSwW])/g, '\\\\$1') : original;
          Function('require', 'module', 'exports', 'wx', 'Component', 'Behavior', 'getApp', 'getCurrentPages', 'getRegExp', code)(
            source => runtimeRequire(resolveModule(source, filename)), result, result.exports, runtimeWx,
            definition => { definitionCache[registering] = definition; }, value => value, () => ({}), () => [], (source, flags) => new RegExp(source, flags));
          return result.exports;
        }
        for (const [name, component] of Object.entries(components)) { registering = name; runtimeRequire(component.runtime); }
        function wxmlExpression(expression) {
          // WXML treats missing nested data as empty rather than throwing. Preserve
          // fallback expressions such as loadingProps.size || '40rpx' in JavaScript.
          let result = '', quote = '', escaped = false;
          for (let index = 0; index < expression.length; index++) {
            const character = expression[index];
            if (quote) { result += character; if (escaped) escaped = false; else if (character === '\\') escaped = true; else if (character === quote) quote = ''; continue; }
            if (character === '"' || character === "'" || character === '`') { quote = character; result += character; continue; }
            result += character === '.' && /[A-Za-z_$]/.test(expression[index + 1] || '') && !['.', '?'].includes(expression[index - 1]) ? '?.' : character;
          }
          return result;
        }
        const evaluate = (expression, scope) => {
          const available = new Proxy(scope, { has: () => true, get: (target, key) => key === Symbol.unscopables ? undefined : key in target ? target[key] : globalThis[key] });
          try { return Function('scope', 'with(scope){return (' + wxmlExpression(expression) + ')}')(available); }
          catch (error) { if (error instanceof TypeError || error instanceof ReferenceError) return undefined; throw error; }
        };
        const interpolate = (text, scope) => text.replace(/{{([\s\S]*?)}}/g, (_, expression) => {
          const value = evaluate(expression, scope); return value == null ? '' : String(value);
        });
        const resolved = (value, scope) => {
          const expression = value.match(/^{{((?:(?!{{|}})[\s\S])*)}}$/);
          return expression ? evaluate(expression[1], scope) : interpolate(value, scope);
        };
        const camelCase = value => value.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        const propertyName = (definition, attribute) => Object.keys(definition.properties).find(key => key.toLowerCase() === attribute.replace(/-/g, '').toLowerCase()) || camelCase(attribute);
        function propertiesFor(node, scope, name) {
          const definition = definitionCache[name], properties = {};
          for (const [key, property] of Object.entries(definition.properties)) {
            properties[key] = property.value !== undefined ? structuredClone(property.value) : property.type === Boolean ? false : property.type === String ? '' : property.type === Number ? 0 : undefined;
          }
          for (const attr of node.attributes) {
            if (attr.name.startsWith('wx:') || /^(bind|catch)/.test(attr.name)) continue;
            const key = propertyName(definition, attr.name), value = resolved(attr.value, scope);
            properties[key] = definition.properties[key]?.type === Boolean ? value === true || value === 'true' || value === '' : value;
          }
          return properties;
        }
        function componentInstance(name, properties) {
          const definition = definitionCache[name];
          const instance = { ...definition.methods, properties, data: { ...structuredClone(definition.data), ...properties },
            setData(patch, callback) { Object.assign(this.data, patch); callback?.call(this); }, triggerEvent() {} };
          // Execute actual component observer methods for presentation state only. Attached
          // lifecycles that query native geometry, scroll, or timers are not invoked.
          if (name !== 't-tabs' && name !== 't-tab-panel' && name !== 't-sticky') {
            for (const [keys, observer] of Object.entries(definition.observers || {})) {
              const callback = typeof observer === 'string' ? instance[observer] : observer;
              callback.apply(instance, keys.split(',').map(key => instance.data[key.trim()]));
            }
          }
          if (name === 't-image' && properties.src) instance.onLoaded({ detail: { width: 1, height: 1 } });
          return instance;
        }
        function flattened(nodes, scope) {
          const holder = [];
          let matched = false;
          for (const node of nodes) {
            if (node.nodeType !== Node.ELEMENT_NODE) continue;
            if (node.hasAttribute('wx:if')) { matched = Boolean(resolved(node.getAttribute('wx:if'), scope)); if (!matched) continue; }
            else if (node.hasAttribute('wx:elif')) { if (matched) continue; matched = Boolean(resolved(node.getAttribute('wx:elif'), scope)); if (!matched) continue; }
            else if (node.hasAttribute('wx:else')) { if (matched) continue; matched = true; }
            else matched = false;
            if (node.hasAttribute('wx:for')) {
              const list = resolved(node.getAttribute('wx:for'), scope) || [];
              const values = typeof list === 'number' ? Array.from({ length: list }, (_, i) => i) : list;
              for (const [index, item] of values.entries()) {
                const copy = node.cloneNode(true); copy.removeAttribute('wx:for');
                holder.push(...flattened([copy], { ...scope, [node.getAttribute('wx:for-item') || 'item']: item, [node.getAttribute('wx:for-index') || 'index']: index }));
              }
            } else if (node.tagName.toLowerCase() === 'block') holder.push(...flattened([...node.childNodes], scope));
            else holder.push({ node, scope });
          }
          return holder;
        }
        function renderComponent(node, scope, target, name) {
          const component = components[name], properties = propertiesFor(node, scope, name);
          let instance = componentInstance(name, properties);
          if (name === 't-tab-panel' && scope.__tabsContext) instance = scope.__tabsContext.children.find(child => child.getComputedName() === String(properties.value)) || instance;
          const host = document.createElement(name);
          host.dataset.wxTag = name;
          host.dataset.componentSource = 'official-wxml-browser-approximation';
          host.className = 'preview-component preview-component-' + name.slice(2);
          if (properties.ariaLabel) host.setAttribute('aria-label', properties.ariaLabel);
          if (properties.ariaHidden) host.setAttribute('aria-hidden', String(properties.ariaHidden));
          if (name === 't-cell' && scope.__lastCell) instance.data.isLastChild = node === scope.__lastCell;
          const slots = {};
          for (const child of node.childNodes) {
            const slot = child.nodeType === Node.ELEMENT_NODE ? child.getAttribute('slot') || '' : '';
            (slots[slot] ||= []).push({ node: child, scope });
          }
          const componentScope = { ...instance.data, __slots: slots, __templates: {}, __tabsContext: scope.__tabsContext, __ownerHost: host };
          const imported = new DOMParser().parseFromString(component.imports, 'text/html');
          imported.querySelectorAll('template[name]').forEach(template => { componentScope.__templates[template.getAttribute('name')] = template; });
          parsedComponents[name].querySelectorAll('wxs[src]').forEach(wxs => {
            componentScope[wxs.getAttribute('module')] = runtimeRequire(resolveModule(wxs.getAttribute('src'), component.directory + '/source.wxs'));
          });
          if (name === 't-cell-group') {
            const cells = flattened([...node.childNodes], scope).filter(child => child.node.tagName.toLowerCase() === 't-cell');
            if (cells.length) for (const values of Object.values(slots)) for (const value of values) value.scope = { ...value.scope, __lastCell: cells.at(-1).node };
          }
          if (name === 't-tabs') {
            const panels = flattened([...node.childNodes], scope).filter(child => child.node.tagName.toLowerCase() === 't-tab-panel');
            instance.children = panels.map((child, index) => {
              const panel = componentInstance('t-tab-panel', propertiesFor(child.node, child.scope, 't-tab-panel'));
              panel.index = index; panel.setId('preview-tabs-panel-' + index); return panel;
            });
            const setTrack = instance.setTrack;
            instance.setTrack = () => {};
            instance.updateTabs();
            Object.assign(componentScope, instance.data, { __tabsContext: instance });
            for (const values of Object.values(slots)) for (const value of values) value.scope = { ...value.scope, __tabsContext: instance };
            pendingTabs.push(async () => {
              // Reuse official setTrack against measured HTML rectangles. Geometry and
              // sticky/scroll behavior remain explicitly a browser approximation.
              instance.containerWidth = host.firstElementChild.getBoundingClientRect().width;
              instance.createSelectorQuery = () => {
                let selector, all = false, callback;
                const query = { select(value) { selector = value; return this; }, selectAll(value) { selector = value; all = true; return this; },
                  boundingClientRect(value) { callback = value; return this; }, exec() {
                    const elements = [...host.querySelectorAll(selector)], rectangles = elements.map(element => { const rect = element.getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }; });
                    callback?.(all ? rectangles : rectangles[0]); return this;
                  } }; return query;
              };
              await setTrack.call(instance);
              const track = host.querySelector('.t-tabs__track');
              if (track) track.setAttribute('style', componentScope._tabs.trackStyle(instance.data.trackOption));
              const scroll = host.querySelector('.t-tabs__scroll');
              if (scroll) { scroll.setAttribute('scroll-left', String(instance.data.offset)); scroll.scrollLeft = instance.data.offset; }
            });
          }
          siblings([...parsedComponents[name].body.childNodes], componentScope, host);
          for (const attr of node.attributes) {
            if (attr.name !== 'class' && !/^t-class(?:-|$)/.test(attr.name)) continue;
            const external = interpolate(attr.value, scope).split(/\s+/).filter(Boolean);
            host.querySelectorAll('.' + attr.name).forEach(element => { if (componentOwners.get(element) === host) element.classList.add(...external); });
          }
          if (name === 't-button') {
            const button = host.querySelector('button');
            if (properties.disabled || properties.loading) button?.setAttribute('disabled', '');
          }
          target.appendChild(host);
        }
        function siblings(nodes, scope, target) {
          let matched = false;
          for (const node of nodes) {
            if (node.nodeType === Node.TEXT_NODE) { target.appendChild(document.createTextNode(interpolate(node.textContent, scope))); continue; }
            if (node.nodeType !== Node.ELEMENT_NODE) continue;
            if (node.hasAttribute('wx:if')) { matched = Boolean(evaluate(node.getAttribute('wx:if').replace(/^{{|}}$/g, ''), scope)); if (!matched) continue; }
            else if (node.hasAttribute('wx:elif')) { if (matched) continue; matched = Boolean(evaluate(node.getAttribute('wx:elif').replace(/^{{|}}$/g, ''), scope)); if (!matched) continue; }
            else if (node.hasAttribute('wx:else')) { if (matched) continue; matched = true; }
            else matched = false;
            render(node, scope, target);
          }
        }
        function render(node, scope, target) {
          if (node.hasAttribute('wx:for')) {
            const list = evaluate(node.getAttribute('wx:for').replace(/^{{|}}$/g, ''), scope) || [];
            const values = typeof list === 'number' ? Array.from({ length: list }, (_, i) => i) : list;
            values.forEach((item, index) => {
              const copy = node.cloneNode(true); copy.removeAttribute('wx:for');
              render(copy, { ...scope, [node.getAttribute('wx:for-item') || 'item']: item,
                [node.getAttribute('wx:for-index') || 'index']: index }, target);
            }); return;
          }
          const name = node.tagName.toLowerCase();
          if (name === 'wxs' || name === 'import') return;
          if (name === 'slot') {
            const contents = scope.__slots?.[node.getAttribute('name') || ''] || [];
            for (const content of contents) siblings([content.node], content.scope, target);
            return;
          }
          if (name === 'template') {
            const templateName = node.getAttribute('is');
            if (!templateName) return;
            const imported = scope.__templates?.[interpolate(templateName, scope)];
            if (!imported) throw new Error('Missing imported WXML template: ' + templateName);
            const expression = (node.getAttribute('data') || '').replace(/^{{|}}$/g, '');
            const values = expression ? evaluate('({' + expression + '})', scope) : {};
            // WXML templates see their explicit data object, rather than inheriting
            // caller properties such as a cell's `prefix: t` into t-icon's prefix.
            siblings([...imported.content.childNodes], { __templates: scope.__templates, __ownerHost: scope.__ownerHost, ...values }, target); return;
          }
          if (name === 'block') { siblings([...node.childNodes], scope, target); return; }
          if (components[name]) { renderComponent(node, scope, target, name); return; }
          const tag = { view: 'div', text: 'span', image: 'img', picker: 'div', switch: 'input', 'scroll-view': 'div' }[name] || name;
          const element = document.createElement(tag);
          componentOwners.set(element, scope.__ownerHost);
          // HTML's parser aliases the historical <image> tag to <img>.
          element.dataset.wxTag = name === 'img' ? 'image' : name;
          for (const attr of node.attributes) {
            if (attr.name.startsWith('wx:') || /^(bind|catch)/.test(attr.name)) continue;
            const interpolated = interpolate(attr.value, scope);
            const value = attr.name === 'style' ? interpolated.replace(/(-?\d+(?:\.\d+)?)rpx/g, (_, number) => Number(number) * innerWidth / 750 + 'px') : interpolated;
            if (['disabled', 'checked'].includes(attr.name)) { if (value === 'true') element.setAttribute(attr.name, ''); }
            else element.setAttribute(attr.name, value);
          }
          if (name === 'switch') {
            element.type = 'checkbox';
            element.style.setProperty('--preview-switch-color', element.getAttribute('color') || '#07c160');
          }
          if (name === 'input' && element.getAttribute('password') === 'true') element.type = 'password';
          if (name === 'textarea') element.value = element.getAttribute('value') || '';
          if (name === 'image' || name === 'img') {
            const source = element.getAttribute('src') || '';
            const assetKey = source.startsWith('/') ? source : '/' + source;
            if (assets[assetKey]) element.src = assets[assetKey];
            else if (source && !source.startsWith('data:')) throw new Error('Preview image is not an embedded dist asset: ' + source);
            element.style.objectFit = element.getAttribute('mode') === 'aspectFit' ? 'contain' : 'cover';
          }
          if (name === 'scroll-view') {
            const scrollX = element.getAttribute('scroll-x') === 'true', scrollY = element.getAttribute('scroll-y') === 'true';
            element.style.display = 'block'; element.style.maxWidth = '100%'; element.style.minWidth = '0';
            element.style.overflowX = scrollX ? 'auto' : 'hidden'; element.style.overflowY = scrollY ? 'auto' : 'hidden';
            element.style.overscrollBehavior = 'contain';
          }
          siblings([...node.childNodes], scope, element); target.appendChild(element);
        }
        siblings([...parsed.body.childNodes], data, document.getElementById('root'));
        for (const measure of pendingTabs) await measure();
      }, { template: normalizeWxml(template), data: instance.data, components, assets, runtimeSources });
      await web.evaluate(() => document.fonts.ready);
      await setUsableHeight(web);
      await web.locator('img').evaluateAll(elements => Promise.all(elements.map(element => element.decode())));
      await replayScrollTargets(web);
      if (tabIndex >= 0) await web.locator('.preview-tab').nth(tabIndex).evaluate(el => el.classList.add('active'));
      const size = await web.evaluate(() => ({ body: document.documentElement.scrollWidth, viewport: innerWidth }));
      if (size.body > size.viewport + 1) throw new Error(name + ' 在' + width + 'px出现横向溢出：' + JSON.stringify(size));
      const scrolls = await web.locator('[data-wx-tag="scroll-view"][scroll-x="true"]').evaluateAll(elements => elements.map(el => {
        const start = el.scrollLeft; el.scrollLeft = 30; const moved = el.scrollLeft > start; el.scrollLeft = start;
        return { client: el.clientWidth, content: el.scrollWidth, moved };
      }));
      if (scenario.internalScroll && !scrolls.some(s => s.content > s.client && s.moved)) throw new Error(name + ' 未形成可横向滚动的内部网格');
      const filename = path.join(output, name + '-' + width + '.png');
      await web.screenshot({ path: filename, fullPage: false }); screenshots.push(filename);
      await fs.writeFile(filename.replace(/\.png$/, '.html'), await web.content(), 'utf8');
      const smallTargets = await web.locator('button,[aria-role="button"],[aria-role="tab"],[aria-role="switch"]').evaluateAll(elements => elements.filter(el => {
        const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && (rect.width < 43.5 || rect.height < 43.5);
      }).map(el => { const rect = el.getBoundingClientRect(); return { text: el.textContent.trim().slice(0, 60), width: Math.round(rect.width), height: Math.round(rect.height) }; }));
      const renderedComponents = await web.locator('[data-component-source]').evaluateAll(elements => elements.map(element => {
        const rect = (element.dataset.wxTag === 't-icon' ? element : element.firstElementChild || element).getBoundingClientRect();
        return { component: element.dataset.wxTag, width: Math.round(rect.width), height: Math.round(rect.height) };
      }));
      const fonts = await web.evaluate(() => ({ body: getComputedStyle(document.body).fontFamily, iconFontLoaded: document.fonts.check('18px t') }));
      if (name === 'rooms') {
        const inspection = await web.context().newCDPSession(web);
        await inspection.send('DOM.enable'); await inspection.send('CSS.enable');
        const { root: documentRoot } = await inspection.send('DOM.getDocument');
        fonts.platform = {};
        for (const selector of ['.preview-nav', '.rm-building-title', '.rm-room-status']) {
          const { nodeId } = await inspection.send('DOM.querySelector', { nodeId: documentRoot.nodeId, selector });
          if (nodeId) fonts.platform[selector] = (await inspection.send('CSS.getPlatformFontsForNode', { nodeId })).fonts;
        }
        await inspection.detach();
      }
      const missingIconGlyphs = await web.locator('.t-icon-base').evaluateAll(elements => elements.filter(element =>
        ['none', 'normal', '""', "''"].includes(getComputedStyle(element, '::before').content)).map(element => element.className));
      const loadingIndicators = await web.locator('.t-loading__spinner').evaluateAll(elements => elements.map(element => {
        const rect = element.getBoundingClientRect(); return { width: rect.width, height: rect.height };
      }));
      if (name === 'account-login-busy' && !loadingIndicators.some(indicator => indicator.width > 10 && indicator.height > 10)) throw new Error('Busy TDesign button is missing its official loading indicator');
      const selectedTabs = await web.locator('.t-tabs__scroll').evaluateAll(elements => elements.map(element => {
        const selected = element.querySelector('.t-tabs__item--active'), outer = element.getBoundingClientRect(), rect = selected?.querySelector('.t-tabs__item-inner')?.getBoundingClientRect();
        return { scrollLeft: element.scrollLeft, selectedLabel: selected?.textContent.trim(), fullyVisible: !rect || rect.left >= outer.left - 1 && rect.right <= outer.right + 1 };
      }));
      if (selectedTabs.some(tab => !tab.fullyVisible)) throw new Error(name + ' selected tab is outside its scroll viewport');
      const roomLayout = pageName === 'rooms' ? await web.evaluate(() => {
        const rail = document.querySelector('.rm-floor-scroll'), grid = document.querySelector('.rm-rooms');
        if (!rail || !grid) return null;
        const outer = rail.getBoundingClientRect(), bounds = grid.getBoundingClientRect(), buttons = [...rail.querySelectorAll('button')];
        const selected = buttons.find(button => button.getAttribute('aria-pressed') === 'true');
        const within = element => { const rect = element?.getBoundingClientRect(); return Boolean(rect && rect.top >= outer.top - 0.5 && rect.bottom <= outer.bottom + 0.5); };
        const initial = rail.scrollTop, selectedVisible = within(selected);
        rail.scrollTop = 0; const firstReachable = within(buttons[0]);
        rail.scrollTop = rail.scrollHeight; const lastReachable = within(buttons.at(-1));
        const unlabelled = buttons.find(button => button.getAttribute('data-floor') === '?');
        let unlabelledReachable = true;
        if (unlabelled) { const rect = unlabelled.getBoundingClientRect(); rail.scrollTop += rect.top - outer.top; unlabelledReachable = within(unlabelled); }
        rail.scrollTop = initial;
        const columns = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/);
        const roomNumbers = [...grid.querySelectorAll('.rm-number')];
        return { rail: { left: outer.left, right: outer.right, width: outer.width, height: outer.height, clientHeight: rail.clientHeight, scrollHeight: rail.scrollHeight, scrollTop: initial },
          grid: { left: bounds.left, right: bounds.right, width: bounds.width, columns },
          noOverlap: outer.right <= bounds.left + 0.5, selectedFloor: selected?.getAttribute('data-floor'), selectedVisible,
          firstReachable, lastReachable, unlabelledPresent: Boolean(unlabelled), unlabelledReachable,
          numberOverflows: roomNumbers.filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.textContent.trim()),
          unknownRoomsShownAsFree: !document.querySelector('.rm-warning') ? 0 : grid.querySelectorAll('.rm-room.free').length };
      }) : null;
      if (pageName === 'rooms' && (!roomLayout || !roomLayout.noOverlap || roomLayout.grid.columns.length !== 2 || !roomLayout.selectedVisible ||
          !roomLayout.firstReachable || !roomLayout.lastReachable || !roomLayout.unlabelledReachable || roomLayout.numberOverflows.length || roomLayout.unknownRoomsShownAsFree)) {
        throw new Error(name + ' room rail/grid layout check failed: ' + JSON.stringify(roomLayout));
      }
      const emptyIcons = await web.locator('.t-empty__thumb .t-icon').evaluateAll(elements => elements.map(element => ({
        fontSize: Number.parseFloat(getComputedStyle(element).fontSize), name: element.querySelector('.t-icon-base')?.className || ''
      })));
      if (emptyIcons.some(icon => Math.abs(icon.fontSize - 32) > 0.1)) throw new Error(name + ' Empty slot icon is not 32px');
      const productChecks = {};
      if (name === 'courses-search-empty') {
        productChecks.directClearSearch = await web.locator('.courses-empty-actions button').evaluateAll(elements => elements.some(element => element.textContent.trim() === '清空搜索'));
        if (!productChecks.directClearSearch) throw new Error('Course search empty state is missing its direct clear-search action');
      }
      if (name === 'planner-event-empty') {
        productChecks.eventSpecificAction = await web.locator('.pl-empty-actions button').evaluateAll(elements => elements.some(element => element.textContent.trim() === '添加日程'));
        if (!productChecks.eventSpecificAction || instance.data.addKind !== 'event') throw new Error('Event-only empty state has the wrong add action');
      }
      if (name === 'account-refreshing-ready') {
        productChecks.oldSnapshotRemainsAccessible = await web.locator('.account-state button').evaluateAll(elements => elements.some(element => element.textContent.trim() === '查看网站课表' && !element.disabled));
        if (!productChecks.oldSnapshotRemainsAccessible) throw new Error('Account old snapshot became inaccessible while refreshing');
      }
      observations.push({ scenario: name, width, synthetic: Boolean(scenario.synthetic), capabilityFixture: Boolean(scenario.capabilityFixture), fixtureNote,
        templateHash: createHash('sha256').update(template).digest('hex'), ...size, scrolls, smallTargets, renderedComponents, fonts, missingIconGlyphs, loadingIndicators, selectedTabs, emptyIcons, productChecks, roomLayout });
      if (missingIconGlyphs.length) throw new Error(name + ' contains icon names absent from the bundled official icon stylesheet: ' + missingIconGlyphs.join(', '));
      if (width === 320 && ['home-primary', 'home-empty', 'rooms'].includes(name)) {
        await web.setViewportSize({ width: 320, height: 568 });
        await web.evaluate(() => scrollTo(0, 0));
        await setUsableHeight(web);
        await replayScrollTargets(web);
        const firstViewport = await web.evaluate(name => {
          const nav = document.querySelector('.preview-nav').getBoundingClientRect(), fixture = document.querySelector('.preview-fixture-note').getBoundingClientRect();
          const tabs = document.querySelector('.preview-tabs').getBoundingClientRect();
          const selectors = name === 'rooms' ? [['所选楼层', '.rm-floor-scroll button[aria-pressed="true"]'], ['首行教室1', '.rm-room:nth-child(1)'], ['首行教室2', '.rm-room:nth-child(2)']] :
            name === 'home-empty' ? [['按班级导入主按钮', '.home-start-primary button']] :
            [['课程标题', '.home-next-title'], ['课程钟点与节次', '.home-next-period'], ['课程行动区', '.home-next-actions']];
          const checks = selectors.map(([label, selector]) => {
            const element = document.querySelector(selector), rect = element?.getBoundingClientRect();
            return { label, text: element?.textContent.trim(), top: rect?.top, bottom: rect?.bottom, height: rect?.height,
              visible: Boolean(rect && rect.width > 0 && rect.height > 0 && rect.top >= nav.bottom && rect.bottom <= tabs.top + 0.5) };
          });
          return { scenario: name, viewport: { width: 320, height: 568 }, fixtureHeight: fixture.height,
            approximateNavigationHeight: nav.height, approximateTabBarHeight: tabs.height, contentTop: nav.bottom, contentBottom: tabs.top,
            availableContentHeight: tabs.top - nav.bottom, checks, passed: checks.every(check => check.visible),
            nativeStatusBarOrSafeArea: false, actualWechatRuntime: false };
        }, name);
        firstViewportChecks.push(firstViewport);
        await fs.writeFile(path.join(output, 'first-viewport.json'), JSON.stringify(firstViewportChecks, null, 2) + '\n', 'utf8');
        await web.screenshot({ path: path.join(output, name + '-320x568.png'), fullPage: false });
        await fs.writeFile(path.join(output, name + '-320x568.html'), await web.content(), 'utf8');
        await web.setViewportSize({ width: 320, height: 844 });
        await setUsableHeight(web);
        if (name === 'rooms') console.log('320×568空教室首屏坐标：' + JSON.stringify(firstViewport));
        if (!firstViewport.passed) throw new Error(name + ' priority content is below the approximate 320×568 first viewport: ' + JSON.stringify(firstViewport.checks));
      }
      instance.onHide?.();instance.onUnload?.();
      memory.set(store.KEY, savedSchedule); memory.set(planner.KEY, savedPlanner);
    }
    await web.close();
  }
  await fs.writeFile(path.join(output, 'observations.json'), JSON.stringify(observations, null, 2) + '\n', 'utf8');
  await fs.writeFile(path.join(output, 'first-viewport.json'), JSON.stringify(firstViewportChecks, null, 2) + '\n', 'utf8');
  const smallTargetCount = observations.reduce((sum, item) => sum + item.smallTargets.length, 0);
  await fs.writeFile(path.join(output, 'verification.json'), JSON.stringify({ renderer: 'browser approximation from local WXML/WXSS and public fixtures',
    generatedAt: new Date().toISOString(), count: observations.length, widths: [320, 390],
    componentSource: 'selected official TDesign WXML/imports/WXS/WXSS/CommonJS with real presentation observers and methods',
    renderedComponents: [...new Set(observations.flatMap(item => item.renderedComponents.map(component => component.component)))].sort(),
    tabTrackGeometry: 'official setTrack method using browser rectangles; not native rendering',
    passed: smallTargetCount === 0 && firstViewportChecks.every(check => check.passed),
    firstViewportChecks: firstViewportChecks.length,
    firstViewportPassed: firstViewportChecks.every(check => check.passed),
    horizontalOverflows: observations.filter(item => item.body > item.viewport + 1).length,
    smallTargets: smallTargetCount,
    missingIconGlyphs: observations.reduce((sum, item) => sum + item.missingIconGlyphs.length, 0),
    selectedTabsFullyVisible: observations.every(item => item.selectedTabs.every(tab => tab.fullyVisible)),
    roomRailChecks: observations.filter(item => item.roomLayout).length,
    roomRailChecksPassed: observations.filter(item => item.roomLayout).every(item => item.roomLayout.noOverlap && item.roomLayout.grid.columns.length === 2 &&
      item.roomLayout.selectedVisible && item.roomLayout.firstReachable && item.roomLayout.lastReachable && item.roomLayout.unlabelledReachable && !item.roomLayout.numberOverflows.length),
    emptySlotIcons32px: observations.every(item => item.emptyIcons.every(icon => Math.abs(icon.fontSize - 32) <= 0.1)),
    officialIconFontLoadedWhereUsed: observations.every(item => !item.renderedComponents.some(component => component.component === 't-icon') || item.fonts.iconFontLoaded),
    actualWechatRuntime: false, liveAccountOrPrivateData: false }, null, 2) + '\n', 'utf8');
  await fs.writeFile(path.join(output, 'README.txt'), '这是实际 WXML、WXSS 与公开目录数据的浏览器布局近似检查，不是微信模拟器或真机截图。\n从dist读取实际TDesign icon/search/button/tag/cell/cell-group/tabs/tab-panel/switch/empty及其依赖的官方WXML、import模板、WXS、递归WXSS、离线字体和CommonJS源码；用官方props、observer与纯呈现method初始化结构和样式，再展开为HTML。WXS的constructor名称与正则字符串只做语言兼容转换；tabs使用真实panel关系、受控value和官方setTrack，尺寸来自HTML矩形，是明确的浏览器近似；不执行原生attached生命周期或API。所有自闭合WXML元素先标准化，image用dist公开图片嵌入dataURI。组件宿主、原生输入框、picker、导航与底栏仍为明确的浏览器近似，不能替代微信组件运行时或真机验收。密码映射到HTML password，textarea显示value，仅为外观近似。\n本机课表和作业是测试数据；home-primary及长标题明确选择公开课程作为排版合成状态，不把合成安排声称为当前课程。钟点仅按home同源的已知10节时刻表推导，未知或不支持的节次保持空钟点，界面退回节次显示。账号、昵称、错误、加载、过期、绑定提示、网站日程和网站课程详情均是合成展示；微信绑定提示只改页面data、不调用接口，不表示生产功能已开放。14节课表添加明确的排版测试块，空搜索结果使用测试关键词。rooms-floor9使用锁定公开目录，经真实页面handler指定秋季第7周、周四、第2时段、之远楼9层；只作近似条件对比，不保证与截图版本数据相同。rooms-unknown-date仅为未设置起始日期时的合成状态；rooms-unlabelled-long的教学楼、长编号与未标注补项是明确标记的排版测试，不能当成真实房间。scroll-into-view按实际WXML属性用HTML几何回放，仅检查可达性，不模拟原生滑动惯性或动画。每张截图均有公开/合成来源标签。未执行真实登录或微信授权，未读取或更改真实私人数据。\n涵盖320/390px页面宽度及周课表/教室周表内部横向滚动。按钮及aria-role=button/tab/switch节点实际尺寸记录在observations.json；测得目标不足44px时脚本以非零状态退出。交互、组件事件、输入法、原生picker、手势与安全区仍需官方工具及真机验收。另有3项320×568首屏测量，结果见first-viewport.json：真实测量来源标签、近似导航栏与底栏占位后，确认主课程标题/钟点/行动区以及首用按班级导入按钮、空教室选中楼层和首行两间房可见。来源标签是预览额外占位，导航与底栏仅为本浏览器近似；预览body的--dufe-usable-height等于viewport扣实测来源标签、近似导航和底栏的可用内容高度，只近似小程序窗口高度；未修改原始页面的高度或max-height。未模拟系统状态栏、真机安全区或手势，不能等同真实568px设备。对应截图为home-primary-320x568.png、home-empty-320x568.png与rooms-320x568.png。全部HTTP请求被拦截。\n', 'utf8');
  const labels = { home: '今天', 'home-empty': '首次使用', 'home-planning-only': '仅有作业', courses: '我的课程', 'courses-library': '课程库检索', timetable: '五天课表', 'timetable-seven': '七天课表', 'timetable-day': '按日课表', 'timetable-context': '课表来源与方案', 'timetable-fourteen': '14节课表排版', rooms: '空教室', 'rooms-advanced': '教室查询条件', detail: '教学班展开', 'detail-collapsed': '课程详情', 'cloud-detail-empty': '网站课程不可读', 'cloud-detail': '网站实际安排详情', classes: '按班级导入', settings: '课表设置', about: '项目与隐私', 'planner-list': '日程与作业', planner: '日程编辑', 'room-detail': '教室一周排课', 'room-detail-day': '教室按日排课', me: '我的', account: '网站账号登录', 'account-error': '登录错误', 'account-loading': '网站内容读取中', 'account-stale': '上次读取内容' };
  Object.assign(labels,{'home-primary':'所选周主课程','home-long-title':'真实长课程名排版','home-read-loading':'首页读取中','home-read-error':'首页读取失败','courses-search-empty':'搜索无匹配','timetable-calendar':'已确认日期的本周课表','timetable-other-week':'其他教学周','classes-saved':'班级已导入','planner-keyboard':'作业编辑键盘避让'});
  Object.assign(labels, { 'me-long-name': '我的长昵称', 'me-read-error': '我的网站内容读取失败', 'settings-auto': '自动教学周设置',
    'classes-list': '班级列表', 'classes-search-empty': '班级无匹配', 'planner-empty': '日程空态', 'planner-detail-long': '长备注详情',
    'planner-website': '网站日程只读展示', 'planner-website-loading': '网站日程读取中', 'account-long-error': '登录长错误',
    'account-binding-prompt': '绑定提示候选布局，尚未开放', 'account-long-user': '长账号名称', 'planner-editor-long': '长内容编辑', 'account-login-busy': '登录处理中按钮',
    'planner-event-empty': '日程分类空态', 'planner-website-error': '网站安排读取失败', 'planner-website-stale': '网站安排更新未完成', 'account-refreshing-ready': '更新时保留网站课表入口',
    'rooms-floor9': '公开目录 · 之远楼9层', 'rooms-unknown-date': '日期未确认', 'rooms-unlabelled-long': '未标注与长编号 · 合成排版' });
  const figure = (scenario, width) => '<figure><figcaption>' + labels[scenario.name] + ' · ' + width + 'px' + (scenario.synthetic ? ' · 合成展示状态' : '') + '</figcaption><a href="' + scenario.name + '-' + width + '.html"><img loading="lazy" src="' + scenario.name + '-' + width + '.png" width="' + width + '" height="844" alt="' + labels[scenario.name] + '布局近似截图"></a></figure>';
  const primarySpecs = [{ name: 'rooms', width: 320 }, { name: 'rooms', width: 390 }, { name: 'rooms-floor9', width: 390 }, { name: 'rooms-unknown-date', width: 390 }];
  const primary = primarySpecs.map(spec => figure(cases.find(s => s.name === spec.name), spec.width)).join('');
  const details = cases.map(s => '<details><summary>' + labels[s.name] + (s.synthetic ? '（合成展示）' : '') + '</summary><div class="pair">' + figure(s, 320) + figure(s, 390) + '</div></details>').join('');
  const timestamp = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
  await fs.writeFile(path.join(output, 'index.html'), '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>冬菜之影 · 空教室楼层与教室布局</title><style>body{margin:0;padding:32px 24px;background:#f6f7f8;color:#171a1d;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif}main{max-width:1600px;margin:auto}h1{font-size:28px;margin:0 0 12px}h2{font-size:20px;margin-top:32px}.note{background:#fff;border-left:3px solid #a52325;padding:16px 20px;color:#6f747b}.primary{display:flex;gap:20px;overflow-x:auto;align-items:flex-start;padding:8px 0 20px}figure{margin:0;flex:0 0 auto;max-width:100%}figcaption{padding:12px 0;font-weight:600}img{display:block;border:1px solid #e6e8eb;max-width:100%;height:auto;background:white}.pair{display:flex;flex-wrap:wrap;gap:24px;padding:8px 16px 24px}details{background:#fff;margin:12px 0;border:1px solid #e6e8eb;border-radius:8px}summary{cursor:pointer;padding:16px;font-weight:600}a{color:#a52325}footer{margin-top:28px;color:#6f747b;font-size:12px}</style><main><h1>冬菜之影 · 空教室楼层与教室布局</h1><div class="note">实际 WXML/WXSS、TDesign 官方组件模板、呈现方法与离线字体的浏览器近似渲染，非微信模拟器或真机。课程来自公开目录，本机课表与作业为测试数据；账号状态与网站课程详情均为合成展示，14节场景包含明确的排版测试块，没有执行真实登录。点击图像可查看静态页面；图片与 HTML 均不具备小程序交互。</div><p>' + timestamp + ' · ' + observations.length + ' 个布局状态 · 320/390px 页面无横向溢出 · 七天与教室周表仅网格内部滚动</p><h2>本轮细化页面</h2><div class="primary">' + primary + '</div><h2>全部页面与关键状态</h2>' + details + '<footer>仍需微信开发者工具和 iOS/Android 真机检查输入法、授权、原生 picker、手势、返回位置及安全区。<a href="observations.json">查看布局测量记录</a></footer></main></html>', 'utf8');
  const overview = await browser.newPage({ viewport: { width: 852, height: 1950 }, deviceScaleFactor: 1 });
  const overviewImages = await Promise.all(primarySpecs.map(async ({ name, width }) =>
    'data:image/png;base64,' + (await fs.readFile(path.join(output, name + '-' + width + '.png'))).toString('base64')));
  const overviewFigures = primarySpecs.map(({ name, width }, index) => '<figure><figcaption>' + labels[name] + ' · ' + width + 'px' + (name === 'rooms-unknown-date' ? ' · 合成状态' : ' · 公开目录') + '</figcaption><img style="width:' + width + 'px;margin-inline:auto" src="' + overviewImages[index] + '" alt="' + labels[name] + '浏览器布局近似"></figure>').join('');
  await overview.setContent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;padding:24px;background:#eef0f3;color:#202124;font:14px/1.5 "Microsoft YaHei",sans-serif}h1{margin:0 0 6px;font-size:22px;font-weight:600}p{margin:0 0 20px;font-size:12px;color:#6b7078}.screens{display:grid;grid-template-columns:390px 390px;gap:24px}figure{width:390px;margin:0}figcaption{margin-bottom:10px;font-size:14px;font-weight:500}img{display:block;width:390px;height:844px}footer{margin-top:16px;color:#6b7078;font-size:12px}</style><h1>空教室 · 楼层与教室布局</h1><p>原生源码的浏览器布局近似 / 公开及合成测试数据 / 320与390px</p><div class="screens">' + overviewFigures + '</div><footer>非微信模拟器或真机；未执行真实登录或微信授权，课程目录用于手选查询，未知日期明确展示；合成状态不代表个人数据。</footer></html>', { waitUntil: 'domcontentloaded' });
  await overview.locator('img').evaluateAll(elements => Promise.all(elements.map(element => element.decode())));
  await fs.writeFile(path.join(output, 'overview.html'), await overview.content(), 'utf8');
  await overview.screenshot({ path: path.join(output, 'overview.png'), fullPage: true });
  await overview.close();
  if (smallTargetCount) throw new Error(smallTargetCount + ' 个已测按钮或 aria-role=button 目标不足44px；详见 observations.json。');
  console.log(observations.length + '项浏览器布局检查通过（320/390px，无横向溢出；七天网格仅内部滚动）；这不是微信模拟器截图。');
  console.log('截图：' + output);
} finally { await browser.close(); }

const account = require('./account');
const cloudView = require('./cloud-view');
const domain = require('./domain');
let scopeKey = null, query = {}, roomEntry = null;

function scope() {
  const identity = account.context();
  const source = account.websiteSource() ? 'website' : 'local';
  const next = source + ':' + (identity ? identity.userId + ':' + identity.epoch : 'anonymous');
  if (scopeKey !== next) { scopeKey = next; query = {}; roomEntry = null; }
  return next;
}
function weekAt(settings, maximumWeek, date) {
  if (settings.mode !== 'auto') return { week: settings.week, label: '手动选择', state: 'manual' };
  const start = domain.dateNumber(settings.startDate), target = domain.dateNumber(date);
  if (!Number.isFinite(start) || !Number.isFinite(target)) return { week: null, label: '请设置开学日期', state: 'unset' };
  const week = Math.floor((target - start) / 604800000) + 1;
  if (week < 1) return { week: null, label: '尚未开学', state: 'before' };
  if (week > maximumWeek) return { week: null, label: '已超出本学期课表周次', state: 'after' };
  return { week, label: '按开学日期计算', state: 'active' };
}
function read(catalog, options = {}) {
  const key = scope(), useQuery = options.useQuery !== false;
  const selected = useQuery ? { ...query } : {};
  for (const name of ['term', 'planId', 'planning']) if (options[name] !== undefined && options[name] !== null) selected[name] = options[name];
  if (selected.planId && account.websiteSource()) {
    const preview = account.getCloud();
    if (preview && !preview.plans.some(p => p.id === selected.planId)) {
      delete selected.planId; delete query.planId;
    }
  }
  const context = cloudView.read(catalog, selected), now = options.now || new Date();
  const today = domain.chinaDate(now), todayInfo = weekAt(context.settings, context.maximumWeek, today);
  let date = selected.date || today;
  if (selected.week && !selected.date) {
    const start = domain.dateNumber(context.settings.startDate);
    if (context.settings.mode === 'auto' && Number.isFinite(start)) {
      const weekdayOffset = (domain.weekdayOf(today) - domain.weekdayOf(context.settings.startDate) + 7) % 7;
      date = new Date(start + ((selected.week - 1) * 7 + weekdayOffset) * 86400000).toISOString().slice(0, 10);
    } else date = '';
  }
  const weekInfo = date ? weekAt(context.settings, context.maximumWeek, date) : { week: selected.week, label: '手动选择', state: 'manual' };
  const status = context.readOnly ? account.readStatus() : { phase: 'ready', error: '', updatedAt: null };
  return { ...context, scopeKey: key, queryDate: date, queryWeek: selected.week || weekInfo.week || null,
    weekInfo, todayInfo, planning: selected.planning === true, resolvedPlanning: selected.planning === true,
    resolvedPlanId: context.planId, readStatus: status.phase, readError: status.error, readUpdatedAt: status.updatedAt };
}
function setQuery(changes = {}) {
  scope();
  const next = { ...query };
  if ('term' in changes && changes.term !== null && !['fall', 'spring'].includes(changes.term)) throw new Error('学期无效，未改变查询。');
  if ('week' in changes && changes.week !== null && (!Number.isInteger(changes.week) || changes.week < 1 || changes.week > 30)) throw new Error('请选择1至30周。');
  if ('date' in changes && changes.date !== null && !Number.isFinite(domain.dateNumber(changes.date))) throw new Error('查询日期无效。');
  if ('planId' in changes && changes.planId !== null && (typeof changes.planId !== 'string' || !changes.planId || changes.planId.length > 128)) throw new Error('课表方案无效。');
  if ('planning' in changes && changes.planning !== null && typeof changes.planning !== 'boolean') throw new Error('课表来源无效。');
  if ('term' in changes && changes.term !== next.term) { delete next.week; delete next.date; }
  if ('week' in changes && !('date' in changes)) delete next.date;
  if ('date' in changes && !('week' in changes)) delete next.week;
  for (const name of ['term', 'week', 'date', 'planId', 'planning']) if (name in changes) {
    if (changes[name] === null) delete next[name]; else next[name] = changes[name];
  }
  query = next;
}
function setRoomEntry(value) {
  const key = scope(), entry = {};
  if (!value || typeof value.building !== 'string' || !value.building || value.building.length > 128) throw new Error('教学楼信息无法读取。');
  entry.building = value.building;
  if (typeof value.room === 'string' && value.room.length <= 128) entry.room = value.room;
  if (Number.isInteger(value.block) && value.block >= 1 && value.block <= 4) entry.block = value.block;
  for (const name of ['term', 'week', 'date']) if (value[name] !== undefined) entry[name] = value[name];
  const selection = {};
  for (const name of ['term', 'week', 'date']) if (entry[name] !== undefined) selection[name] = entry[name];
  setQuery(selection);
  roomEntry = { ...entry, scopeKey: key };
}
function takeRoomEntry() {
  const key = scope(), entry = roomEntry; roomEntry = null;
  return entry?.scopeKey === key ? { ...entry } : null;
}
function clear() { scopeKey = null; query = {}; roomEntry = null; }
module.exports = { read, setQuery, setRoomEntry, takeRoomEntry, clear };

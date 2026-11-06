const domain = require('../../lib/domain');

// These individual-period clocks are confirmed by the published website.
// Periods 11–14 retain their labels; no unconfirmed clock time is invented.
const PERIOD_CLOCKS = ['08:00', '08:50', '09:55', '10:45', '13:00', '13:50', '14:40', '18:15', '19:05', '19:55'];

function roomFloor(room) {
  const label = String(room).normalize('NFKC').trim().toUpperCase();
  const numbered = label.match(/^[EW]?([1-9]\d{2,3})$/);
  if (numbered) return String(Number(numbered[1].slice(0, -2)));
  const separated = label.match(/^J([1-9]\d?)-(\d{1,2})$/);
  return separated ? String(Number(separated[1])) : '?';
}

function clockSelection(periods, now) {
  const stamp = now?.getTime();
  if (!Number.isFinite(stamp)) return { index: 0, mode: 'manual' };
  const china = new Date(stamp + 8 * 3600000);
  const minute = china.getUTCHours() * 60 + china.getUTCMinutes();
  const number = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const slots = periods.map((period, index) => {
    const match = String(period.time || '').trim().match(/^((?:[01]\d|2[0-3]):[0-5]\d)[–-]((?:[01]\d|2[0-3]):[0-5]\d)$/);
    return match && number(match[1]) < number(match[2]) ? { index, start: number(match[1]), end: number(match[2]) } : null;
  }).filter(Boolean).sort((a, b) => a.start - b.start || a.index - b.index);
  if (!slots.length) return { index: 0, mode: 'manual' };
  const current = slots.find(slot => minute >= slot.start && minute < slot.end);
  if (current) return { index: current.index, mode: 'current' };
  const next = slots.find(slot => minute < slot.end);
  return next ? { index: next.index, mode: 'next' } : { index: slots[slots.length - 1].index, mode: 'last' };
}

function meetingOrder(a, b) {
  return Math.min(...a.periods) - Math.min(...b.periods) || String(a.id).localeCompare(String(b.id));
}

function roomRows(catalog, options) {
  const { term, week, weekday, block } = options;
  const selectedPeriods = domain.BLOCK_PERIODS[block - 1];
  const valid = options.queryValid !== false && Number.isInteger(week) && week >= 1 && week <= 18 &&
    Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 && Boolean(selectedPeriods);
  const rooms = domain.classroomAvailability(catalog.schedules, { buildings: catalog.buildings, term,
    week: valid ? week : 1, weekday, block: selectedPeriods ? block : 1 });
  const byRoom = new Map();
  if (valid) for (const meeting of catalog.schedules) {
    if (meeting.term !== term || meeting.weekday !== weekday || !meeting.weeks.includes(week) ||
        !meeting.periods.length || !meeting.periods.every(period => Number.isInteger(period) && period >= 1 && period <= 14)) continue;
    const key = JSON.stringify([meeting.building, meeting.room]);
    if (!byRoom.has(key)) byRoom.set(key, []);
    byRoom.get(key).push(meeting);
  }
  return rooms.map(room => {
    const active = (byRoom.get(room.id) || []).slice().sort(meetingOrder);
    const current = valid ? active.find(meeting => meeting.periods.some(period => selectedPeriods.includes(period))) : null;
    const next = valid ? active.map(meeting => ({ meeting,
      periods: meeting.periods.filter(period => period > Math.max(...selectedPeriods)).sort((a, b) => a - b) }))
      .filter(item => item.periods.length).sort((a, b) => a.periods[0] - b.periods[0] || String(a.meeting.id).localeCompare(String(b.meeting.id)))[0] : null;
    const nextTime = next ? PERIOD_CLOCKS[next.periods[0] - 1] || '' : '';
    const nextLabel = !valid ? '' : next ? '下节课 ' + (nextTime || '第' + next.periods.join('、') + '节') : '后续无已知排课';
    return { ...room, floor: roomFloor(room.room), free: valid ? room.free : null,
      stateLabel: !valid ? '日期未确认' : room.free ? '未排课' : '有课', currentTitle: current?.title || '',
      nextId: next?.meeting.id || '', nextTime, nextLabel };
  });
}

module.exports = { roomFloor, clockSelection, roomRows };

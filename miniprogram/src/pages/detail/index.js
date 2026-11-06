const { getCatalog } = require('../../lib/catalog');
const store = require('../../lib/store');
const domain = require('../../lib/domain');
const ui = require('../../lib/ui');
const account = require('../../lib/account');
const context = require('../../lib/view-context');
function actualSectionCode(section) {
  const code = section.sectionCode || section.courseSequenceNumber || section.coureSequenceNumber;
  if (typeof code === 'string' && code) return code;
  const codes = [...new Set(section.meetings.map(m => m.sectionCode || m.courseSequenceNumber || m.coureSequenceNumber).filter(value => typeof value === 'string' && value))];
  return codes.length === 1 ? codes[0] : '';
}
Page({
  data: { course: null, sections: [], termLabel: '', focused: false, staleMeeting: false, showAll: false, readOnly: false, textbookOpen: false, justAdded: false },
  onLoad(options) { this.courseId = ui.queryValue(options.id); this.term = ['fall', 'spring'].includes(options.term) ? options.term : context.read(getCatalog()).term;
    this.meetingId = ui.queryValue(options.meeting); this.openSectionIds = new Set(); },
  onShow() { this.unsubscribe?.(); this.unsubscribe = account.subscribe(() => this.refresh()); this.refresh(); },
  onHide() { this.unsubscribe?.(); },
  onUnload() { this.unsubscribe?.(); },
  refresh() { ui.safely(() => {
    const c = getCatalog(), state = store.load(c), current = context.read(c, { term: this.term });
    const selected = c.schedules.filter(m => state.sectionIds.includes(m.sectionId));
    const sourceMeeting = this.meetingId ? c.schedules.find(m => m.id === this.meetingId && m.courseId === this.courseId && m.term === this.term) : null;
    const sections = c.sections.filter(s => s.courseId === this.courseId && s.term === this.term);
    if (sourceMeeting && !this.didFocus) { this.openSectionIds.add(sourceMeeting.sectionId); this.didFocus = true; }
    this.setData({ course: c.courseById.get(this.courseId) || null, creditLabel:ui.creditLabel(c.courseById.get(this.courseId)?.credits), termLabel: ui.termLabel(this.term),
      focused: Boolean(this.meetingId), staleMeeting: Boolean(this.meetingId && !sourceMeeting), totalSections: sections.length, readOnly: current.readOnly,
      sections: sections.filter(s => !this.meetingId || (sourceMeeting && (this.data.showAll || s.id === sourceMeeting.sectionId)))
        .sort((a, b) => Number(b.id === sourceMeeting?.sectionId) - Number(a.id === sourceMeeting?.sectionId)).map(s => ({
        ...s, sectionCode: actualSectionCode(s), teacherLabel: [...new Set(s.meetings.map(m => m.teacher).filter(Boolean))].join('、') || '教师待确认',
        summary: [...new Set(s.meetings.map(m => domain.WEEKDAYS[m.weekday - 1] + ' ' + m.periods.join('、') + '节'))].join(' · '),
        expanded: this.openSectionIds.has(s.id), meetings: s.meetings.map(domain.meetingView), added: state.sectionIds.includes(s.id),
        conflicts: [...new Set(selected.filter(m => m.sectionId !== s.id && s.meetings.some(n => domain.conflict(m, n))).map(m => m.title))].join('、')
      })) });
  }); },
  expand() { this.setData({ showAll: !this.data.showAll }); this.refresh(); },
  toggleSection(e) { const id = e.currentTarget.dataset.id; if (!this.data.sections.some(section => section.id === id)) return;
    if (this.openSectionIds.has(id)) this.openSectionIds.delete(id); else this.openSectionIds.add(id); this.refresh(); },
  toggleTextbook() { this.setData({ textbookOpen: !this.data.textbookOpen }); },
  viewAdded() { ui.safely(() => {
    const catalog = getCatalog(), state = store.load(catalog), section = catalog.sectionById.get(this.lastAdded);
    if (!section || !state.sectionIds.includes(section.id)) throw new Error('该教学班尚未保存在本机课表。');
    const selectedWeek = context.read(catalog).queryWeek;
    const week = Number.isInteger(selectedWeek) && section.meetings.some(m => m.weeks.includes(selectedWeek)) ? selectedWeek : Math.min(...section.meetings.flatMap(m => m.weeks));
    account.useLocal(); context.setQuery({ term: section.term, week }); wx.switchTab({ url: '/pages/timetable/index' });
  }); },
  add(e) {
    const id = e.currentTarget.dataset.id;
    ui.safely(() => {
      // Recompute immediately before saving; never trust an earlier page snapshot.
      const c = getCatalog(), s = c.sectionById.get(id), state = store.load(c), current = context.read(c, { term: this.term });
      if (!s || s.courseId !== this.courseId || s.term !== this.term || this.data.staleMeeting) throw new Error('该教学班未找到，请返回重新查询。');
      if (state.sectionIds.includes(id)) return;
      const conflicts = c.schedules.filter(m => state.sectionIds.includes(m.sectionId) && s.meetings.some(n => domain.conflict(m, n)));
      const persist = () => ui.safely(() => {
        const freshCatalog = getCatalog(), fresh = freshCatalog.sectionById.get(id), latest = context.read(freshCatalog, { term: this.term });
        if (!fresh || fresh.courseId !== this.courseId || fresh.term !== this.term || latest.scopeKey !== current.scopeKey) throw new Error('课程或内容来源已变化，请重新选择教学班。');
        store.addSections(freshCatalog, [id]); this.lastAdded = id; this.setData({ justAdded: true }); this.refresh();
        wx.showToast({ title: current.readOnly ? '已加入本机课表' : '已加入课表', icon: 'success' });
      });
      if (conflicts.length) wx.showModal({ title: '上课时间有冲突', content: '与“' + [...new Set(conflicts.map(m => m.title))].join('、') + '”的有效周和实际节次重叠。仍要加入全部时段吗？', success: r => { if (r.confirm) persist(); } });
      else persist();
    });
  }
});

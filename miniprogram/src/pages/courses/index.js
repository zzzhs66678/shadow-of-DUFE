const { getCatalog } = require('../../lib/catalog');
const { normalize, meetingView } = require('../../lib/domain');
const { scoreCourseSearch } = require('../../lib/course-search');
const account = require('../../lib/account');
const context = require('../../lib/view-context');
const ui = require('../../lib/ui');
const entry = require('../../lib/course-entry');
const {creditLabel}=ui;
function personalRows(catalog, current) {
  const grouped = new Map();
  for (const meeting of current.meetings.filter(m => m.term === current.term)) {
    const academic = meeting.origin === 'academic';
    const key = academic ? 'academic:' + (meeting.courseCode || meeting.courseId) : 'catalog:' + meeting.courseId;
    if (!grouped.has(key)) grouped.set(key, { id: key, title: meeting.title, courseCode: academic ? meeting.courseCode || '' : meeting.courseId,
      kind: current.readOnly ? 'website' : 'catalog', courseId: meeting.courseId, meetings: [], teachers: new Set(), sections: new Set(), credits: '' });
    const row = grouped.get(key);
    row.meetings.push(meeting); row.sections.add(meeting.sectionId);
    if (meeting.teacher) row.teachers.add(meeting.teacher);
    const source = academic ? current.academic?.sections?.find(section => section.id === meeting.sectionId) : catalog.courseById.get(meeting.courseId);
    if (!row.credits) row.credits = creditLabel(source?.credits);
  }
  return [...grouped.values()].map(row => {
    const first = [...row.meetings].sort((a, b) => a.weekday - b.weekday || a.periods[0] - b.periods[0])[0];
    const viewed = meetingView(first);
    return { id: row.id, title: row.title, courseCode: row.courseCode, courseId: row.courseId, kind: row.kind,
      meetingId: first.id, teacherLabel: [...row.teachers].join('、') || '教师待确认', credits: row.credits,
      sectionCount: row.sections.size, meetingCount: row.meetings.length,
      scheduleLabel: viewed.weekdayLabel + ' ' + viewed.periodLabel + (row.meetings.length > 1 ? ' 等' + row.meetings.length + '个时段' : '') };
  }).sort((a, b) => a.title.localeCompare(b.title, 'zh-CN') || a.courseCode.localeCompare(b.courseCode));
}
Page({
  data: { scope: 'mine', query: '', rows: [], count: 0, term: 'fall', termIndex: 0, terms: ['上学期', '下学期'], more: false,
    ready: true, readOnly: false, sourceLabel: '本机课表', plans: [], planNames: [], planIndex: 0, hasAcademic: false, planning: false, readMessage: '', missing: 0 },
  onShow() { this.unsubscribe?.(); this.unsubscribe = account.subscribe(() => this.refresh()); this.refresh(entry.takeQuery());
    if (this.scrollTop && typeof wx.pageScrollTo === 'function') { const restore=()=>wx.pageScrollTo({scrollTop:this.scrollTop,duration:0}); if(wx.nextTick)wx.nextTick(restore);else restore(); } },
  onPageScroll(e) { this.scrollTop=e.scrollTop; },
  clearWebsiteView() { if (this.data.readOnly) { this.current = null;
    this.setData({ plans: [], planNames: [], sourceLabel: '网站课程', readMessage: '', missing: 0 });
    if (this.data.scope === 'mine') { this.results = []; this.setData({ rows: [], count: 0 }); } } },
  onHide() { clearTimeout(this.timer); this.unsubscribe?.(); this.clearWebsiteView(); },
  onUnload() { this.onHide(); },
  refresh(handoff = null) { this.clearWebsiteView(); ui.safely(() => {
    const catalog = getCatalog(), current = context.read(catalog);
    if (this.scopeKey && this.scopeKey !== current.scopeKey) this.setData({ scope: 'mine', query: '', rows: [], count: 0 });
    this.scopeKey = current.scopeKey; this.current = current;
    if (typeof handoff === 'string') this.setData({ scope: 'library', query: handoff });
    const plan = current.plans.find(p => p.id === current.planId), phase = typeof current.readStatus === 'string' ? current.readStatus : current.readStatus?.phase;
    this.setData({ term: current.term, termIndex: current.term === 'spring' ? 1 : 0, readOnly: current.readOnly, ready: current.ready,
      plans: current.plans.map(p => ({ id: p.id, name: p.name })), planNames: current.plans.map(p => p.name),
      planIndex: Math.max(0, current.plans.findIndex(p => p.id === current.planId)), hasAcademic: Boolean(current.hasAcademic), planning: current.planning === true,
      sourceLabel: current.readOnly ? (current.hasAcademic && !current.planning ? '网站教务课表' : plan?.name || '网站选课方案') : '本机课表',
      readMessage: current.readOnly && !current.ready ? (current.readError ? '网站课程读取失败，可重新读取。' : '网站课程尚未读取。') :
        current.readOnly && ['stale', 'error'].includes(phase) ? '显示上次读取的课程，最新内容暂时无法读取。' : '', missing: current.missing || 0 });
    if (this.data.scope === 'library') this.search(); else { this.keepResults(personalRows(catalog, current)); }
  }); },
  selectScope(e) { const scope = e.currentTarget.dataset.scope; if (!['mine', 'library'].includes(scope)) return; this.setData({ scope }); this.refresh(); },
  scopeTabChange(e) { this.selectScope({ currentTarget: { dataset: { scope: e.detail.value } } }); },
  input(e) { clearTimeout(this.timer); this.setData({ query: e.detail.value });
    if (e.detail.trigger === 'clear') return this.search();
    this.timer = setTimeout(() => this.search(), 160); },
  clearSearch() { clearTimeout(this.timer); this.setData({ query: '' }); this.search(); },
  submit(e) { this.setData({query:e.detail.value});this.search(); },
  termChange(e) { const index = Number(e.detail.value); if (![0, 1].includes(index)) return; context.setQuery({ term: index === 0 ? 'fall' : 'spring' }); this.refresh(); },
  planChange(e) { const plan = this.data.plans[Number(e.detail.value)]; if (!this.data.readOnly || !plan) return; context.setQuery({ planId: plan.id, planning: true }); this.refresh(); },
  modeChange(e) { const mode = e.currentTarget.dataset.mode; if (!this.data.hasAcademic || !['academic', 'planning'].includes(mode)) return; context.setQuery({ planning: mode === 'planning' }); this.refresh(); },
  search() { clearTimeout(this.timer); ui.safely(() => {
    this.setData({ scope: 'library' });
    const c = getCatalog(), input = this.data.query, query = normalize(input), term = this.data.term;
    const matching = c.sections.filter(s => s.term === term);
    const counts = new Map(), teachers = new Map(), matchedCourses = new Set();
    for (const s of matching) {
      counts.set(s.courseId, (counts.get(s.courseId) || 0) + 1);
      if (!teachers.has(s.courseId)) teachers.set(s.courseId, new Set());
      if (s.teacher) teachers.get(s.courseId).add(s.teacher);
      if (query && normalize([s.title, s.courseId, s.teacher, s.classNames].join(' ')).includes(query)) matchedCourses.add(s.courseId);
    }
    const tokens = input.trim().split(/\s+/u).map(normalize).filter(Boolean);
    const results = c.courses.filter(course => course.terms.includes(term))
      .map(course => { const names = [...(teachers.get(course.id) || [])], matched = query ? names.filter(name => tokens.some(token => normalize(name).includes(token))) : [];
        return { id: course.id, courseId: course.id, courseCode: course.id, kind: 'catalog', title: course.title, college: course.college, credits: creditLabel(course.credits),
          category: course.category, sectionCount: counts.get(course.id) || 0, teacherLabel: (matched.length ? matched : names).join('、') || '教师待确认',
          score: Math.max(scoreCourseSearch({ ...course, teachers: names }, input), matchedCourses.has(course.id) ? 200 : -1) }; })
      .filter(course => !query || course.score >= 0).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'zh-CN'));
    this.keepResults(results);
  }); },
  keepResults(results) { const key=JSON.stringify([this.scopeKey,this.data.term,this.data.scope,this.data.query,this.current?.planId,this.current?.planning]);
    if(key!==this.resultKey){this.visible=40;this.scrollTop=0;this.resultKey=key;wx.pageScrollTo?.({scrollTop:0,duration:0});}
    this.results=results;this.visible=Math.max(40,this.visible || 40);this.render(); },
  render() { this.setData({ rows: this.results.slice(0, this.visible), count: this.results.length, more: this.visible < this.results.length }); },
  more() { if (this.results) { this.visible += 40; this.render(); } },
  onReachBottom() { if (this.data.more) this.more(); },
  open(e) { const row = (this.results || []).find(value => value.id === e.currentTarget.dataset.id); if (!row) return;
    if (row.kind === 'website') wx.navigateTo({ url: '/pages/cloud-detail/index?id=' + encodeURIComponent(row.meetingId) + '&term=' + this.data.term +
      '&plan=' + encodeURIComponent(this.current.planId || '') + '&planning=' + (this.current.planning ? '1' : '0') });
    else ui.detail(row.courseId, this.data.term, this.data.scope === 'mine' ? row.meetingId : undefined); },
  account() { wx.navigateTo({ url: '/pages/account/index' }); },
  local() { const term = this.data.term; account.useLocal(); context.setQuery({ term }); this.refresh(); },
  library() { this.setData({ scope: 'library', query: '' }); this.refresh(); }
});

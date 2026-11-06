const { getCatalog } = require('../../lib/catalog');
const domain = require('../../lib/domain');
const store = require('../../lib/store');
const ui = require('../../lib/ui');
const viewContext = require('../../lib/view-context');
const account = require('../../lib/account');
Page({
  data: { query: '', rows: [], selected: '', sections: [], termLabel: '', resultCount: 0, more: false, importedClass: '', allImported:false },
  onShow() { ui.safely(() => {
    const context = viewContext.read(getCatalog());
    if (this.term && this.term !== context.term) this.setData({ selected: '', sections: [], importedClass:'', allImported:false });
    this.term = context.term; this.setData({ termLabel: ui.termLabel(this.term) }); this.search();
    if(this.data.selected){const c=getCatalog(),ids=domain.classSectionIds(c.schedules,this.term,this.data.selected),state=store.load(c);this.setData({allImported:ids.length>0 && ids.every(id=>state.sectionIds.includes(id))});}
  }); },
  input(e) { this.setData({ query: e.detail.value, selected: '', sections: [],importedClass:'',allImported:false }); this.search(); },
  search() { ui.safely(() => {
    const c = getCatalog(), q = domain.normalize(this.data.query);
    const names = [...new Set(c.schedules.filter(m => m.term === this.term).flatMap(m => domain.splitClasses(m.classNames)))];
    this.results = names.filter(name => domain.normalize(name).includes(q)).sort((a, b) => a.localeCompare(b, 'zh-CN'));
    this.visible = 40; this.render();
  }); },
  render() { this.setData({ rows: this.results.slice(0, this.visible), resultCount: this.results.length, more: this.visible < this.results.length }); },
  more() { this.visible += 40; this.render(); },
  choose(e) { ui.safely(() => {
    const name = e.currentTarget.dataset.name, c = getCatalog();
    const ids = domain.classSectionIds(c.schedules, this.term, name);
    const saved=store.load(c);
    this.setData({ selected: ids.length?name:'', importedClass:'', allImported:ids.length>0 && ids.every(id=>saved.sectionIds.includes(id)),sections: ids.map((id,index) => { const s = c.sectionById.get(id); return {
      id: s.id, title: s.title, teacher: s.teacher, expanded:index===0,summary:[...new Set(s.meetings.map(m=>domain.WEEKDAYS[m.weekday-1]+' '+m.periods.join('、')+'节'))].join(' · '),meetings: s.meetings.map(domain.meetingView) }; }) });
  }); },
  changeClass(){this.setData({selected:'',sections:[],importedClass:'',allImported:false});wx.pageScrollTo?.({scrollTop:0,duration:0});},
  toggleSection(e){const id=e.currentTarget.dataset.id;this.setData({sections:this.data.sections.map(section=>section.id===id?{...section,expanded:!section.expanded}:section)});},
  importClass() { ui.safely(() => {
    const c = getCatalog(), name = this.data.selected;
    const ids = domain.classSectionIds(c.schedules, this.term, name);
    if (!name || !ids.length) throw new Error('请先选择一个具体班级。');
    const state = store.load(c), existing = c.schedules.filter(m => state.sectionIds.includes(m.sectionId));
    const proposed = c.schedules.filter(m => ids.includes(m.sectionId) && !state.sectionIds.includes(m.sectionId));
    const conflictFound = proposed.some((m, i) => existing.some(n => domain.conflict(m, n)) ||
      proposed.slice(i + 1).some(n => m.sectionId !== n.sectionId && domain.conflict(m, n)));
    const term = this.term;
    wx.showModal({ title: '导入到本机课表？', content: name + '的' + ids.length + '个教学班及全部时段将合并到本机' + ui.termLabel(term) + '课表，已有课程保留。公共课表可能不含个人选修课，请逐门核对。' + (conflictFound ? '存在上课时间冲突，确认后会一并保留。' : ''), confirmText: '导入',
      success: r => { if (r.confirm) ui.safely(() => {
        if (!ids.every(id => c.sectionById.has(id))) throw new Error('教学班已变化，请重新选择。');
        const current = store.load(c);
        store.save({ ...current, catalogId: c.catalogId, term, sectionIds: [...new Set([...current.sectionIds, ...ids])] });
        viewContext.clear();
        this.setData({ importedClass: name,allImported:true });
        wx.showToast({ title: '已导入课表', icon: 'success' });
      }); } });
  }); },
  viewLocal() { account.useLocal(); viewContext.clear(); wx.switchTab({ url: '/pages/timetable/index' }); }
});

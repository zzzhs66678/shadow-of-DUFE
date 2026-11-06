const planner = require('../../lib/planner');
const domain = require('../../lib/domain');
const { getCatalog } = require('../../lib/catalog');
const store = require('../../lib/store');
const ui = require('../../lib/ui');
const account = require('../../lib/account');
const cloudView = require('../../lib/cloud-view');
const viewContext = require('../../lib/view-context');
function empty(kind = 'task') { return { id: '', kind, title: '', notes: '', date: domain.chinaDate(), completed: false,
  courseId: '', location: '', startTime: '12:00', endTime: '13:00', repeat: 'none', repeatUntil: '' }; }
function makeId() { return 'mini-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12); }
function isPending(item,today,time) { return item.kind==='task' ? !item.completed : item.repeat==='weekly' ?
  (!item.repeatUntil || item.repeatUntil>=today) : !item.date || item.date>today || (item.date===today && (!item.endTime || item.endTime>=time)); }
function emptyCopy(kind,filter) {
  const noun=kind==='task'?'作业':kind==='event'?'日程':kind==='exam'?'考试':'安排';
  const pendingTitle=kind==='task'?'暂无待完成作业':kind==='event'?'暂无近期日程':kind==='exam'?'暂无近期考试':'暂无待办或近期安排';
  return {addKind:kind==='event'?'event':'task',emptyTitle:filter==='pending' ? pendingTitle : '还没有'+noun,
    emptyDescription:kind==='task'?'记下作业和截止日期':kind==='event'?'记下活动、约定或要做的事':'把作业和要做的事记在这里'};
}
Page({
  data: { rows: [], filter: 'pending', kindFilter:'all',editing: false, draft: empty(), dirty: false, courses: [], courseIndex: 0,focusedRow:null,keyboardHeight:0 },
  onLoad(options) { this.initialKind = ['event', 'task'].includes(options.kind) ? options.kind : '';
    this.focusKind=['event','task','exam'].includes(options.focusKind)?options.focusKind:'';this.focusId=ui.queryValue(options.focusId); },
  onShow() { this.unsubscribe?.();this.unsubscribe=account.subscribe(()=>this.refresh());this.refresh(); if (this.initialKind && !this.data.readOnly) { this.openDraft(empty(this.initialKind)); this.initialKind = ''; } },
  onHide() { this.unsubscribe?.();if(this.data.readOnly){this.allRows=[];this.setData({rows:[],draft:empty(),editing:false,focusedRow:null});} },
  refresh() { ui.safely(() => {
    const c=getCatalog(),context=viewContext.read(c),today=domain.chinaDate();
    if(this.scopeKey!==undefined && this.scopeKey!==context.scopeKey){this.focusKind='';this.focusId='';this.focusConsumed=true;this.setData({focusedRow:null,rows:[],editing:false,dirty:false,draft:empty()});this.allRows=[];}
    this.scopeKey=context.scopeKey;
    this.setData({readOnly:context.readOnly,ready:context.ready,readStatus:context.readStatus,readError:context.readError,
      ...emptyCopy(this.data.kindFilter,this.data.filter)});
    if(context.readOnly){
      const state=context.state,rows=state ? [
        ...state.assignments.map(t=>({...t,kind:'task',date:t.dueDate})),
        ...(context.academic?.exams || []).map(e=>({...e,kind:'exam',date:e.date || '',title:e.courseName || e.courseCode,
          location:e.location || [e.campus,e.building,e.room].filter(Boolean).join(' · ') || '考场待定',
          notes:[e.seat ? '座位 '+e.seat : '',e.examNumber ? '考号 '+e.examNumber : ''].filter(Boolean).join(' · ')})),
        ...state.activities.map(e=>({...e,kind:'event',date:e.date || '',
          startTime:e.startTime || ['08:00','09:55','13:00','18:15'][e.block-1],
          endTime:e.endTime || ['09:35','11:30','15:25','20:40'][e.block-1]}))] : [];
      this.courseOptions=[];
      this.setData({examNotice:cloudView.examSummary(context).examNotice,courses:[],editing:false,dirty:false,draft:empty()});
      this.renderRows(rows,c,today);this.protect();return;
    }
    const state = planner.load(), s = store.load(c);
    const courseIds = [...new Set(s.sectionIds.map(id => c.sectionById.get(id)?.courseId).filter(Boolean))];
    this.courseOptions = [{ id: '', title: '不关联课程' }, ...courseIds.map(id => ({ id, title: c.courseById.get(id)?.title || id }))];
    this.setData({ courses: this.courseOptions.map(i => i.title) });this.renderRows(state.items,c,today);
  }); },
  renderRows(items,c,today){
    const time=new Date(Date.now()+8*3600000).toISOString().slice(11,16);
    this.allRows=items.map(i=>({...i,rowKey:i.kind+':'+i.id,courseTitle:c.courseById.get(i.courseId)?.title || '',
      dueLabel:i.kind==='task' && !i.completed && i.date<today?'已逾期':i.date===today?'今天':i.date || '日期待定',
      timeLabel:[i.startTime,i.endTime].filter(Boolean).join('–'),
      repeatLabel:i.repeat==='weekly'?(this.data.readOnly?'每'+(domain.WEEKDAYS[(i.weekday || domain.weekdayOf(i.date))-1] || '周'):'每周重复至'+i.repeatUntil):''}));
    const rows=this.allRows.filter(i=>(this.data.kindFilter==='all' || i.kind===this.data.kindFilter) && (this.data.filter==='all' || isPending(i,today,time)))
      .sort((a,b)=>a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''));
    this.setData({rows:rows.map((i,index)=>({...i,groupStart:index===0 || rows[index-1].date!==i.date,groupLabel:i.repeat==='weekly'?'每周安排':i.date===today?'今天':i.date || '日期待定'}))});
    if(this.data.focusedRow){const current=this.allRows.find(i=>i.rowKey===this.data.focusedRow.rowKey);this.setData({focusedRow:current || null});}
    if(this.focusKind && this.focusId && !this.focusConsumed){const record=this.allRows.find(i=>i.kind===this.focusKind && i.id===this.focusId);
      if(record){this.focusConsumed=true;this.setData({focusedRow:record});}}
  },
  kindTabChange(e) { this.kindChange({ currentTarget: { dataset: { kind: e.detail.value } } }); },
  kindChange(e){if(['all','event','task','exam'].includes(e.currentTarget.dataset.kind)){this.setData({kindFilter:e.currentTarget.dataset.kind});this.refresh();}},
  account(){wx.navigateTo({url:'/pages/account/index'});},
  openRow(e){const record=(this.allRows || []).find(i=>i.rowKey===e.currentTarget.dataset.key);if(record)this.setData({focusedRow:record});},
  closeRow(){this.setData({focusedRow:null});},
  onPageScroll(e){this.scrollTop=e.scrollTop;},
  keyboardChange(e){const height=Number(e.detail.height);if(Number.isFinite(height) && height>=0 && height<=600)this.setData({keyboardHeight:height});},
  filterChange(e) { this.setData({ filter: e.currentTarget.dataset.filter }); this.refresh(); },
  begin(e) {
    if(this.data.readOnly)return;
    const selected=e.currentTarget.dataset.kind || this.data.addKind;
    const kind = selected === 'event' ? 'event' : 'task';
    const start = () => this.openDraft(empty(kind)); this.guardDiscard(start);
  },
  edit(e) { if(this.data.readOnly)return;ui.safely(() => { const item = planner.load().items.find(i => i.id === e.currentTarget.dataset.id); if (!item) throw new Error('内容已变化，请刷新列表。');
    this.guardDiscard(() => this.openDraft({ ...item })); }); },
  openDraft(draft) { if(this.data.readOnly)return;this.listScrollTop=this.scrollTop || 0;this.baseline = JSON.stringify(draft); this.setData({ editing: true, draft, dirty: false,focusedRow:null,keyboardHeight:0,
    courseIndex: Math.max(0, (this.courseOptions || []).findIndex(i => i.id === draft.courseId)) }); },
  field(e) { if(this.data.readOnly)return;const name = e.currentTarget.dataset.field; if (!['title', 'notes', 'date', 'location', 'startTime', 'endTime', 'repeatUntil'].includes(name)) return;
    const draft = { ...this.data.draft, [name]: e.detail.value }; this.setData({ draft, dirty: JSON.stringify(draft) !== this.baseline }); this.protect(); },
  courseChange(e) { if(this.data.readOnly)return;const index = Number(e.detail.value), course = this.courseOptions[index]; if (!course) return;
    const draft = { ...this.data.draft, courseId: course.id }; this.setData({ courseIndex: index, draft, dirty: JSON.stringify(draft) !== this.baseline }); this.protect(); },
  repeatChange(e) { if(this.data.readOnly)return;const draft = { ...this.data.draft, repeat: e.detail.value ? 'weekly' : 'none' }; this.setData({ draft, dirty: JSON.stringify(draft) !== this.baseline }); this.protect(); },
  protect() { if (this.data.dirty && wx.enableAlertBeforeUnload) wx.enableAlertBeforeUnload({ message: '日程或作业尚未保存。' });
    else if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload(); },
  guardDiscard(action) { if (!this.data.editing || !this.data.dirty) { action(); return; }
    wx.showModal({ title: '放弃未保存的修改？', content: '已经保存的内容会保留。', success: r => { if (r.confirm) { this.setData({ dirty: false }); this.protect(); action(); } } }); },
  restorePosition(){wx.pageScrollTo?.({scrollTop:this.listScrollTop || 0,duration:0});},
  cancel() { this.guardDiscard(() => { this.setData({ editing: false, dirty: false,keyboardHeight:0 }); this.protect();this.restorePosition(); }); },
  save() { if(this.data.readOnly)return;ui.safely(() => { const draft = { ...this.data.draft, title: this.data.draft.title.trim(), id: this.data.draft.id || makeId() };
    planner.upsert(draft);
    const today=domain.chinaDate(),time=new Date(Date.now()+8*3600000).toISOString().slice(11,16);
    const hiddenByKind=this.data.kindFilter!=='all' && this.data.kindFilter!==draft.kind;
    const hiddenByStatus=this.data.filter==='pending' && !isPending(draft,today,time);
    const showDetail=Boolean(this.data.draft.id) || hiddenByKind || hiddenByStatus;
    this.setData({ editing:false,dirty:false,keyboardHeight:0,
      kindFilter:hiddenByKind ? draft.kind : this.data.kindFilter,
      filter:hiddenByStatus ? 'all' : this.data.filter });
    this.protect(); this.refresh();this.setData({focusedRow:showDetail ? this.allRows.find(i=>i.id===draft.id && i.kind===draft.kind) || null : null});
    if(showDetail)this.restorePosition();
    else {const index=this.data.rows.findIndex(i=>i.id===draft.id && i.kind===draft.kind);
      const reveal=()=>{if(index>=0)wx.pageScrollTo?.({selector:'#pl-row-'+index,duration:0});else this.restorePosition();};
      if(wx.nextTick)wx.nextTick(reveal);else reveal();}
    wx.showToast({ title: '已保存', icon: 'success' }); }); },
  toggle(e) { if(this.data.readOnly)return;ui.safely(() => { planner.toggle(e.currentTarget.dataset.id); this.refresh(); }); },
  remove(e) { if(this.data.readOnly)return;const id = e.currentTarget.dataset.id; wx.showModal({ title: '删除这项内容？', content: '删除后无法恢复；每周重复日程会一起删除。',
    success: r => { if (r.confirm && !this.data.readOnly) ui.safely(() => { planner.remove(id);if(this.data.draft.id===id){this.setData({editing:false,dirty:false,draft:empty()});this.protect();} this.refresh(); }); } }); },
  onUnload() { this.unsubscribe?.();if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload(); }
});

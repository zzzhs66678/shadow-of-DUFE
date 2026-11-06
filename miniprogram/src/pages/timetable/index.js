const { getCatalog } = require('../../lib/catalog');
const store = require('../../lib/store');
const domain = require('../../lib/domain');
const ui = require('../../lib/ui');
const viewContext = require('../../lib/view-context');
const account = require('../../lib/account');
function currentWeek(settings, maximumWeek) {
  if (settings.mode !== 'auto') return domain.teachingWeek(settings);
  const start = domain.dateNumber(settings.startDate);
  if (!Number.isFinite(start)) return domain.teachingWeek(settings);
  const week = Math.floor((domain.dateNumber(domain.chinaDate()) - start) / 604800000) + 1;
  if (week < 1) return { week: null, label: '尚未开学' };
  if (week > maximumWeek) return { week: null, label: '已超出本学期课表周次' };
  return { week, label: '按开学日期计算' };
}
const { boardSegments, calendarDays } = require('./grid-model');
Page({
  data: { days: domain.WEEKDAYS, weekDays: domain.WEEKDAYS.slice(0, 5), dayHeaders: [], showFullWeek: false, weekday: 1, weeks: Array.from({ length: 18 }, (_, i) => '第' + (i + 1) + '周'), weekIndex: 0, meetings: [], grid: [], view: 'week', missing: 0, partial: 0, selectedCount: 0, term: 'fall', termLabel: '上学期', plans: [], planNames: [], readOnly: false, ready: true, academicYear: '', contextOpen:false,overlapMeetings:[],boardLessons:[],weekendMeetings:[],periodRows:[] },
  onShow() { this.unsubscribe?.();this.unsubscribe=account.subscribe(()=>this.loadContext());this.loadContext(); },
  onHide() { this.unsubscribe?.();if(this.data.readOnly){this.selectedMeetings=[];this.setData({grid:[],meetings:[],boardLessons:[],weekendMeetings:[],overlapMeetings:[],contextOpen:false,selectedCount:0,plans:[],planNames:[],planLabel:'',currentPlanId:'',academicYear:'',missing:0,partial:0});} },
  onUnload() { this.onHide(); },
  loadContext() { ui.safely(() => {
    const c=getCatalog(),ctx=viewContext.read(c),scope=ctx.scopeKey;
    if(this.scope !== scope){this.scope=scope;this.queryPlan=null;this.queryTerm=null;this.planning=false;this.hasWeekSelection=false;this.contextTerm=null;}
    this.selectedMeetings=[];this.setData({meetings:[],grid:[],boardLessons:[],weekendMeetings:[],overlapMeetings:[],selectedCount:0});
    const current=ctx.weekInfo || currentWeek(ctx.settings,ctx.maximumWeek);
    this.planning=ctx.resolvedPlanning;
    const initialWeek=Math.max(0,(ctx.queryWeek || current.week || ctx.settings.week || 1)-1),weekIndex=Math.min(initialWeek,ctx.maximumWeek-1);
    this.contextTerm=ctx.term;
    const selectedPlan=ctx.plans.find(p=>p.id===ctx.planId),planningView=!ctx.hasAcademic || this.planning;
    this.setData({term:ctx.term,termLabel:ui.termLabel(ctx.term),weekIndex,
      readOnly:ctx.readOnly,ready:ctx.ready,plans:ctx.plans.map(p=>({id:p.id,name:p.name,count:new Set(p.meetings.map(m=>m.sectionId)).size})),planNames:ctx.plans.map(p=>p.name),planIndex:Math.max(0,ctx.plans.findIndex(p=>p.id===ctx.planId)),
      hasAcademic:ctx.hasAcademic,planning:this.planning,currentPlanId:ctx.resolvedPlanId || ctx.planId || '',planLabel:ctx.hasAcademic && !this.planning?'教务课表':selectedPlan?.name || '我的课表',sourceLabel:ctx.readOnly?'网站':'本机',termIndex:ctx.term==='spring'?1:0,terms:['上学期','下学期'],
      weeks:Array.from({length:ctx.maximumWeek},(_,i)=>'第'+(i+1)+'周'),
      canReturnToday:ctx.settings.mode==='auto' && currentWeek(ctx.settings,ctx.maximumWeek).week!==null,
      academicYear:ctx.academicYear || '',notice:!ctx.ready?(ctx.readStatus==='loading'?'正在读取网站课表…':'网站课表尚未读取。'):ctx.readStatus==='stale'?'显示上次读取的课表，当前连接未成功。':current.week?'':current.label+'，可选择周次查看。',
      missing:planningView?ctx.missing:0,partial:planningView?selectedPlan?.partialSectionIds?.length || 0:0});this.refresh();
  }); },
  refresh() { ui.safely(() => {
    const c = getCatalog(),ctx=viewContext.read(c);
    this.selectedMeetings = ctx.meetings;
    const active=this.selectedMeetings.filter(m=>m.term===this.data.term && m.weeks.includes(this.data.weekIndex+1));
    const dates=calendarDays(ctx.settings,this.data.weekIndex+1,ctx.maximumWeek);
    const visibleDays = dates.filter(day => day.weekday <= 5 || this.data.showFullWeek || this.selectedMeetings.some(m => m.term === this.data.term && m.weekday === day.weekday));
    const boardDays=dates.slice(0,this.data.showFullWeek?7:5);
    const maximumPeriod=Math.max(10,...active.flatMap(m=>m.periods));
    this.setData({ meetings: active.filter(m=>m.weekday===this.data.weekday).sort((a,b)=>a.periods[0]-b.periods[0]).map(domain.meetingView),
      selectedCount: ctx.sectionCount,activeCount:active.length,
      weekDays: visibleDays.map(day => day.label),dayHeaders:boardDays,
      boardLessons:boardSegments(active,boardDays),boardHeight:maximumPeriod*44,periodRows:Array.from({length:maximumPeriod},(_,i)=>i+1),
      weekendMeetings:this.data.showFullWeek?[]:active.filter(m=>m.weekday>=6).sort((a,b)=>a.weekday-b.weekday || a.periods[0]-b.periods[0]).map(domain.meetingView),
      grid: domain.weekGrid(this.selectedMeetings, this.data.weekIndex + 1, this.data.term,ctx.maximumWeek).map(row => ({ ...row, time: c.periods[row.block - 1]?.time || '', days: row.days.filter(day => visibleDays.some(visible => visible.weekday === day.weekday)).map(day=>({...day,conflict:day.meetings.some((first,index)=>day.meetings.slice(index+1).some(second=>domain.conflict(first,second)))})) })) });
  }); },
  weekChange(e) { const index=Number(e.detail.value);if(!Number.isInteger(index) || index<0 || index>=this.data.weeks.length)return;this.hasWeekSelection=true;viewContext.setQuery({week:index+1});this.setData({ weekIndex:index }); this.refresh(); },
  shiftWeek(e) { const step=Number(e.currentTarget.dataset.step),next = this.data.weekIndex + step; if ([-1,1].includes(step) && next >= 0 && next < this.data.weeks.length) { this.hasWeekSelection=true;viewContext.setQuery({week:next+1});this.setData({ weekIndex: next }); this.refresh(); } },
  today() { ui.safely(()=>{const ctx=viewContext.read(getCatalog()),current=currentWeek(ctx.settings,ctx.maximumWeek);
    if(ctx.settings.mode!=='auto' || !current.week)return;
    viewContext.setQuery({date:domain.chinaDate()});this.setData({weekday:domain.weekdayOf(domain.chinaDate())});this.loadContext();}); },
  account() { wx.navigateTo({url:'/pages/account/index'}); },
  toggleContext() { this.setData({contextOpen:!this.data.contextOpen}); },
  closeContext() { this.setData({contextOpen:false}); },
  closeOverlap() { this.setData({overlapMeetings:[]}); },
  openBoard(e) { const segment=this.data.boardLessons[Number(e.currentTarget.dataset.index)];if(!segment)return;
    if(segment.meetingIds.length===1)this.open({currentTarget:{dataset:{id:segment.meetingIds[0]}}});
    else this.setData({overlapMeetings:this.selectedMeetings.filter(m=>segment.meetingIds.includes(m.id)).map(domain.meetingView)}); },
  planChange(e) { const plan=this.data.plans[Number(e.detail.value)];if(!this.data.readOnly || !plan)return;this.queryPlan=plan.id;this.planning=true;viewContext.setQuery({planId:plan.id,planning:true});this.loadContext(); },
  selectPlan(e) { const plan=this.data.plans.find(p=>p.id===e.currentTarget.dataset.plan);if(!this.data.readOnly || !plan)return;this.queryPlan=plan.id;this.planning=true;viewContext.setQuery({planId:plan.id,planning:true});this.loadContext(); },
  termChange(e) { const value=Number(e.detail.value);if(!this.data.readOnly || ![0,1].includes(value))return;this.queryTerm=value===1?'spring':'fall';viewContext.setQuery({term:this.queryTerm});this.loadContext(); },
  modeChange(e) { const mode=e.currentTarget.dataset.mode;if(!this.data.hasAcademic || !['academic','planning'].includes(mode))return;this.planning=mode==='planning';viewContext.setQuery({planning:this.planning});this.loadContext(); },
  toggleWeekends() { this.setData({ showFullWeek: !this.data.showFullWeek }); this.refresh(); },
  dayChange(e) { const weekday=Number(e.currentTarget.dataset.day);if(!Number.isInteger(weekday) || weekday<1 || weekday>7)return;this.setData({ weekday }); this.refresh(); },
  viewChange(e) { const view = e.currentTarget.dataset.view; if (['week', 'day'].includes(view)) this.setData({ view }); },
  settings() { wx.navigateTo({ url: this.data.readOnly ? '/pages/account/index' : '/pages/settings/index' }); },
  classes() { if(!this.data.readOnly)wx.navigateTo({ url: '/pages/classes/index' }); },
  courses() { require('../../lib/course-entry').setQuery(''); wx.switchTab({ url: '/pages/courses/index' }); },
  open(e) { const m = (this.selectedMeetings || []).find(m => m.id === e.currentTarget.dataset.id); if (!m)return;
    if(this.data.readOnly)wx.navigateTo({url:'/pages/cloud-detail/index?id='+encodeURIComponent(m.id)+'&term='+this.data.term+'&plan='+encodeURIComponent(this.data.currentPlanId||'')+'&planning='+(this.planning?'1':'0')});
    else ui.detail(m.courseId,m.term,m.id); },
  remove(e) {
    if(this.data.readOnly)return;
    const id = e.currentTarget.dataset.section;
    wx.showModal({ title: '移除教学班？', content: '该教学班的所有上课时段都会从本机课表移除。',
      success: r => { if (r.confirm) ui.safely(() => { store.removeSection(getCatalog(), id); this.refresh(); }); } });
  }
});

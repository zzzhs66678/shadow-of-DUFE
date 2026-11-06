const {getCatalog}=require('../../lib/catalog');
const context=require('../../lib/view-context');
const ui=require('../../lib/ui');
const domain=require('../../lib/domain');
const account=require('../../lib/account');
function creditLabel(value){return (typeof value==='string'&&value.trim())||Number.isFinite(value)?String(value)+'学分':'';}
Page({data:{meeting:null,sections:[],sourceLabel:'',termLabel:'',courseCode:'',credits:'',sectionCount:0,meetingCount:0},onLoad(options){this.id=ui.queryValue(options.id);this.ticket=account.context();this.expanded=new Set();
    this.options={useQuery:false,...(['fall','spring'].includes(options.term)?{term:options.term}:{}),...(ui.queryValue(options.plan)?{planId:ui.queryValue(options.plan)}:{}),...(options.planning!==undefined?{planning:options.planning==='1'}:{})};},
  onHide(){this.unsubscribe?.();this.current=null;this.setData({meeting:null,sections:[],sourceLabel:'',courseCode:'',credits:'',sectionCount:0,meetingCount:0});},
  onShow(){this.unsubscribe?.();this.unsubscribe=account.subscribe(()=>this.refresh());this.refresh();},
  onUnload(){this.onHide();},
  refresh(){this.setData({meeting:null,sections:[],sourceLabel:'',courseCode:'',credits:'',sectionCount:0,meetingCount:0});this.current=null;
    ui.safely(()=>{const owner=account.context();if(!owner||owner.userId!==this.ticket?.userId||owner.epoch!==this.ticket.epoch)return;
      const ctx=context.read(getCatalog(),this.options),meeting=ctx.readOnly?ctx.meetings.find(m=>m.id===this.id):null;if(!meeting)return;
      this.current=ctx;
      if(!this.didFocus){this.expanded.add(meeting.sectionId);this.didFocus=true;}
      const academic=meeting.origin==='academic';
      const exact=ctx.meetings.filter(m=>m.term===meeting.term && (academic ? m.origin==='academic' && (meeting.courseCode ? m.courseCode===meeting.courseCode : m.courseId===meeting.courseId) : m.origin!=='academic' && m.courseId===meeting.courseId));
      const groups=domain.groupSections(exact).sort((a,b)=>Number(b.id===meeting.sectionId)-Number(a.id===meeting.sectionId));
      const metadata=academic?ctx.academic?.sections?.find(s=>s.id===meeting.sectionId):getCatalog().courseById.get(meeting.courseId);
      const sections=groups.map(s=>{const own=s.meetings.find(m=>m.sectionCode),teacherLabel=[...new Set(s.meetings.map(m=>m.teacher).filter(Boolean))].join('、')||'教师待确认';
        return {...s,teacherLabel,sectionCode:own?.sectionCode||'',classLabel:academic?'':s.classNames,
          expanded:this.expanded.has(s.id),focused:s.id===meeting.sectionId,meetings:s.meetings.map(m=>({...domain.meetingView(m),focused:m.id===this.id})),
          summary:[...new Set(s.meetings.map(m=>domain.WEEKDAYS[m.weekday-1]+' '+m.periods.join('、')+'节'))].join(' · ')};});
      this.setData({meeting:domain.meetingView(meeting),sections,sourceLabel:academic?'网站教务课表':'网站选课方案',termLabel:ui.termLabel(meeting.term),
        courseCode:academic?meeting.courseCode||'':meeting.courseId,credits:creditLabel(metadata?.credits),sectionCount:sections.length,meetingCount:exact.length});
    });},
  toggleSection(e){const id=e.currentTarget.dataset.id;if(!this.data.sections.some(s=>s.id===id))return;
    if(this.expanded.has(id))this.expanded.delete(id);else this.expanded.add(id);this.refresh();},
  timetable(){if(!this.current||!this.data.meeting)return;const owner=account.context();if(owner?.userId!==this.ticket?.userId||owner?.epoch!==this.ticket?.epoch)return;
    context.setQuery({term:this.current.term,...(this.current.planId?{planId:this.current.planId}:{}),planning:this.current.planning===true});wx.switchTab({url:'/pages/timetable/index'});}
});

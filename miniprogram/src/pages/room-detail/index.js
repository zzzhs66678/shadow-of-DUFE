const { getCatalog } = require('../../lib/catalog');
const domain = require('../../lib/domain');
const ui = require('../../lib/ui');
const { boardSegments } = require('../timetable/grid-model');
Page({
  data:{building:'',room:'',days:[],weeks:Array.from({length:18},(_,i)=>'第'+(i+1)+'周'),weekIndex:0,termLabel:'',view:'week',weekday:1,boardLessons:[],dayHeaders:[],periodRows:[],overlapMeetings:[],queryValid:true},
  onLoad(options){this.term=options.term==='spring'?'spring':'fall';const week=Number(options.week),date=ui.queryValue(options.date),weekday=Number(options.weekday);
    this.setData({building:ui.queryValue(options.building),room:ui.queryValue(options.room),weekIndex:Number.isInteger(week) && week>=1 && week<=18?week-1:0,
      termLabel:ui.termLabel(this.term),queryDate:Number.isFinite(domain.dateNumber(date))?date:'',weekday:Number.isInteger(weekday) && weekday>=1 && weekday<=7?weekday:Number.isFinite(domain.dateNumber(date))?domain.weekdayOf(date):domain.weekdayOf(domain.chinaDate()),
      manual:options.manual==='1',queryValid:options.queryValid!=='0'});this.refresh();},
  refresh(){const c=getCatalog();this.meetings=c.schedules.filter(m=>m.building===this.data.building && m.room===this.data.room && m.term===this.term && m.weeks.includes(this.data.weekIndex+1));
    const dayHeaders=domain.WEEKDAYS.map((label,index)=>({label,weekday:index+1})),maximumPeriod=Math.max(10,...this.meetings.flatMap(m=>m.periods));
    this.setData({dayHeaders,boardLessons:boardSegments(this.meetings,dayHeaders),boardHeight:maximumPeriod*44,periodRows:Array.from({length:maximumPeriod},(_,i)=>i+1),
      days:dayHeaders.map(day=>({...day,meetings:this.meetings.filter(m=>m.weekday===day.weekday).sort((a,b)=>a.periods[0]-b.periods[0]).map(domain.meetingView)})),
      dayMeetings:this.meetings.filter(m=>m.weekday===this.data.weekday).sort((a,b)=>a.periods[0]-b.periods[0]).map(domain.meetingView)});},
  weekChange(e){const week=Number(e.detail.value);if(!Number.isInteger(week) || week<0 || week>=18)return;this.setData({weekIndex:week,manual:true});this.refresh();},
  viewChange(e){if(['week','day'].includes(e.currentTarget.dataset.view))this.setData({view:e.currentTarget.dataset.view});},
  dayChange(e){const day=Number(e.currentTarget.dataset.day);if(day<1 || day>7 || !Number.isInteger(day))return;this.setData({weekday:day});this.refresh();},
  openBoard(e){const segment=this.data.boardLessons[Number(e.currentTarget.dataset.index)];if(!segment)return;
    if(segment.meetingIds.length===1)this.open({currentTarget:{dataset:{id:segment.meetingIds[0]}}});
    else this.setData({overlapMeetings:this.meetings.filter(m=>segment.meetingIds.includes(m.id)).map(domain.meetingView)});},
  closeOverlap(){this.setData({overlapMeetings:[]});},
  open(e){const meeting=this.meetings.find(m=>m.id===e.currentTarget.dataset.id);if(meeting)ui.detail(meeting.courseId,meeting.term,meeting.id);}
});

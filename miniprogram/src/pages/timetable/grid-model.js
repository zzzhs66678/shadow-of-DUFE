const domain = require('../../lib/domain');
function courseTone(meeting) {
  const id = String(meeting.courseCode || meeting.courseId || meeting.sectionId || meeting.id);
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return ['wine', 'sage', 'slate', 'ochre'][hash % 4];
}
function calendarDays(settings, week, maximumWeek = 30, now = new Date()) {
  const start = domain.dateNumber(settings.startDate), today = domain.chinaDate(now);
  const current = settings.mode === 'auto' && Number.isFinite(start) ? Math.floor((domain.dateNumber(today) - start) / 604800000) + 1 : null;
  const confirmed = settings.mode === 'auto' && Number.isFinite(start) && Number.isInteger(week) && week >= 1 && week <= maximumWeek;
  return domain.WEEKDAYS.map((label, index) => {
    const date = confirmed && domain.weekdayOf(settings.startDate) === 1 ? new Date(start + ((week - 1) * 7 + index) * 86400000).toISOString().slice(0, 10) : '';
    return { label, weekday: index + 1, dateLabel: date ? Number(date.slice(5, 7)) + '/' + Number(date.slice(8)) : '',
      today: confirmed && week === current && index + 1 === domain.weekdayOf(today) };
  });
}
function boardSegments(meetings, visibleDays) {
  const segments=[];
  visibleDays.forEach((day,column)=>{
    const runs=[];
    meetings.filter(m=>m.weekday===day.weekday).forEach(m=>{
      const periods=[...new Set(m.periods)].sort((a,b)=>a-b);
      for(let i=0;i<periods.length;i++){
        const first=periods[i];let last=first;
        while(periods[i+1]===last+1)last=periods[++i];
        runs.push({first,last,meeting:m});
      }
    });
    runs.sort((a,b)=>a.first-b.first || a.last-b.last);
    const groups=[];
    for(const run of runs){const previous=groups[groups.length-1];
      if(previous && run.first<=previous.last){previous.last=Math.max(previous.last,run.last);previous.runs.push(run);}
      else groups.push({first:run.first,last:run.last,runs:[run]});
    }
    for(const group of groups){
      const records=[...new Map(group.runs.map(run=>[run.meeting.id,run.meeting])).values()];
      const first=domain.meetingView(records[0]),index=segments.length,buildingParts=(first.building || '').split(' · ');
      segments.push({index,first:group.first,last:group.last,meetingIds:records.map(m=>m.id),title:first.title,
        location:[buildingParts[buildingParts.length-1],first.room].filter(Boolean).join(' ') || '地点待确认',
        conflict:records.length>1,short:group.first===group.last,origin:first.origin,tone:courseTone(records[0]),
        top:(group.first-1)*44,left:column*100/visibleDays.length,width:100/visibleDays.length,height:(group.last-group.first+1)*44});
    }
  });
  return segments;
}
module.exports = { boardSegments, calendarDays };

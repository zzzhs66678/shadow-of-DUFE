const { getCatalog } = require('../../lib/catalog');
const domain = require('../../lib/domain');
const ui = require('../../lib/ui');
const account = require('../../lib/account');
const viewContext = require('../../lib/view-context');
const { roomFloor, roomRows, clockSelection } = require('./room-model');
function queryKey(context) {
  return JSON.stringify([context.scopeKey,context.term,context.queryWeek,context.queryDate,
    context.settings.mode,context.settings.week,context.settings.startDate]);
}
Page({
  data:{terms:['上学期','下学期'],termIndex:0,weeks:Array.from({length:18},(_,i)=>'第'+(i+1)+'周'),weekIndex:0,
    days:domain.WEEKDAYS,dayIndex:0,buildings:[],buildingIndex:1,blocks:[],blockIndex:0,rows:[],count:0,more:false,
    date:domain.chinaDate(),floor:'',floors:[],floorRows:[],advanced:false,queryValid:true,queryMode:'manual',blockMode:'manual'},
  onShow(){this.unsubscribe?.();this.unsubscribe=account.subscribe(()=>this.initialize());this.initialize();},
  onHide(){this.unsubscribe?.();},onUnload(){this.unsubscribe?.();},
  initialize(){ui.safely(()=>{const c=getCatalog(),ctx=viewContext.read(c),entry=viewContext.takeRoomEntry();this.context=ctx;
    if(!this.initialized || this.queryKey!==queryKey(ctx)){const current=domain.teachingWeek(ctx.settings),automatic=clockSelection(c.periods,new Date());
      const date=ctx.settings.mode==='auto'?ctx.queryDate || '':'',first=!this.initialized;
      this.setData({termIndex:ctx.term==='spring'?1:0,date,
        dayIndex:date?domain.weekdayOf(date)-1:first?domain.weekdayOf(domain.chinaDate())-1:this.data.dayIndex,
        weekIndex:(ctx.queryWeek || current.week || ctx.settings.week || 1)-1,
        queryMode:date?'calendar':'manual',...(first?{blockIndex:automatic.index,blockMode:automatic.mode,floor:''}:{})});
      this.initialized=true;this.queryKey=queryKey(ctx);}
    this.setData({sourceLabel:ctx.readOnly?'网站学期':'本机学期'});
    this.setData({buildings:['全部教学楼',...c.buildings],buildingOptions:c.buildings.map((label,index)=>({label,index:index+1})),blocks:c.periods.map(p=>p.short+' · '+p.time),
      periodOptions:c.periods.map((p,index)=>({index,label:p.time?.split('–')[0] || p.short,time:p.time,short:p.short}))});
    if(entry){const buildingIndex=c.buildings.indexOf(entry.building)+1;if(buildingIndex>0)this.setData({buildingIndex,floor:entry.room?roomFloor(entry.room):'',
      ...entry.block?{blockIndex:entry.block-1,blockMode:'manual'}:{},...entry.week?{weekIndex:entry.week-1}: {},...entry.date?{date:entry.date,dayIndex:domain.weekdayOf(entry.date)-1,queryMode:'calendar'}: {}});}
    this.search();if(entry?.room){const room=this.results.find(r=>r.building===entry.building && r.room===entry.room);if(room)this.open({currentTarget:{dataset:{id:room.id}}});}});},
  change(e){const field=e.currentTarget.dataset.field,value=Number(e.detail.value);if(!['termIndex','weekIndex','dayIndex','buildingIndex','blockIndex'].includes(field) || !Number.isInteger(value) || value<0)return;
    this.setData({[field]:value,...field==='buildingIndex'?{floor:''}:{},...['weekIndex','dayIndex','termIndex'].includes(field)?{queryMode:'manual',date:''}:{},...field==='blockIndex'?{blockMode:'manual'}:{}});
    if(field==='termIndex'){this.updateQuery({term:value===0?'fall':'spring'});this.setData({weekIndex:(this.context.queryWeek || this.context.settings.week || 1)-1});}
    if(field==='weekIndex')this.updateQuery({week:value+1});this.search();},
  updateQuery(changes){viewContext.setQuery(changes);this.context=viewContext.read(getCatalog());this.queryKey=queryKey(this.context);},
  selectBlock(e){this.change({currentTarget:{dataset:{field:'blockIndex'}},detail:{value:e.currentTarget.dataset.index}});},
  blockTabChange(e){this.selectBlock({currentTarget:{dataset:{index:e.detail.value}}});},
  selectBuilding(e){this.change({currentTarget:{dataset:{field:'buildingIndex'}},detail:{value:e.currentTarget.dataset.index}});},
  buildingTabChange(e){this.selectBuilding({currentTarget:{dataset:{index:e.detail.value}}});},
  selectFloor(e){this.setData({floor:String(e.currentTarget.dataset.floor)});this.render();},
  dateChange(e){if(!Number.isFinite(domain.dateNumber(e.detail.value)))return;this.updateQuery({date:e.detail.value});this.setData({date:e.detail.value,dayIndex:domain.weekdayOf(e.detail.value)-1,queryMode:'calendar'});this.search();},
  today(){const automatic=clockSelection(getCatalog().periods,new Date());this.updateQuery({date:domain.chinaDate()});this.setData({date:this.context.settings.mode==='auto'?domain.chinaDate():'',dayIndex:domain.weekdayOf(domain.chinaDate())-1,
    queryMode:this.context.settings.mode==='auto'?'calendar':'manual',blockIndex:automatic.index,blockMode:automatic.mode});this.search();},
  toggleAdvanced(){this.setData({advanced:!this.data.advanced});},
  search(){ui.safely(()=>{const c=getCatalog(),d=this.data,term=d.termIndex===0?'fall':'spring';let week=d.weekIndex+1,queryValid=week>=1 && week<=18;
    if(d.queryMode==='calendar'){
      const settings=this.context?.term===term?this.context.settings:null,start=domain.dateNumber(settings?.startDate);
      week=Number.isFinite(start)?Math.floor((domain.dateNumber(d.date)-start)/604800000)+1:null;
      queryValid=Number.isInteger(week) && week>=1 && week<=18;if(queryValid)this.setData({weekIndex:week-1});
    }
    const building=d.buildingIndex?d.buildings[d.buildingIndex]:'';
    const all=roomRows(c,{term,week,weekday:d.dayIndex+1,block:d.blockIndex+1,queryValid});
    this.results=all.filter(room=>!building || room.building===building);
    const floors=[...new Set(this.results.map(r=>r.floor))].sort((a,b)=>a==='?'?1:b==='?'?-1:Number(b)-Number(a));
    const fallback=floors.includes('1')?'1':floors[floors.length-1] || '';
    const floor=floors.includes(d.floor)?d.floor:fallback;
    this.setData({queryValid:queryValid,selectedPeriodTime:c.periods[d.blockIndex]?.time || '',dateLabel:d.date?d.date.slice(5):'手动周',queryLabel:d.queryMode==='calendar'?d.date+' · 第'+(queryValid?week:'?')+'周':'手动第'+week+'周 · '+d.days[d.dayIndex],
      buildingLabel:building || '全部教学楼',floor,
      buildingOptions:c.buildings.map((name,index)=>({index:index+1,name,label:name+' '+(queryValid?all.filter(r=>r.building===name && r.free===true).length:'—')})),
      floorRailHeight:Math.min(360,Math.max(120,floors.length*60)),
      floors:floors.map((value,index)=>{const rows=this.results.filter(r=>r.floor===value),count=rows.filter(r=>r.free===true).length;
        return {value,anchor:'rm-floor-'+index,label:value==='?'?'未标注':value+'F',count,total:rows.length,ratio:queryValid&&rows.length?Math.round(count/rows.length*100):0,
          ariaLabel:(value==='?'?'未标注楼层':value+'层')+'，'+(queryValid?count+'间无已知排课，共'+rows.length+'间教室':'日期未确认')};}),
      count:this.results.filter(r=>r.free===true).length});this.visible=40;this.render();});},
  render(){const selected=this.results.filter(r=>r.floor===this.data.floor);this.setData({rows:this.results.slice(0,this.visible),floorRows:selected,
    floorCount:selected.filter(r=>r.free===true).length,floorTotal:selected.length,
    floorScrollTarget:(this.data.floors || []).find(row=>row.value===this.data.floor)?.anchor || '',more:this.visible<this.results.length});},
  more(){this.visible+=40;this.render();},onReachBottom(){},
  open(e){const room=this.results.find(r=>r.id===e.currentTarget.dataset.id);if(room)wx.navigateTo({url:'/pages/room-detail/index?building='+encodeURIComponent(room.building)+'&room='+encodeURIComponent(room.room)+
    '&term='+(this.data.termIndex===0?'fall':'spring')+'&week='+(this.data.weekIndex+1)+'&date='+this.data.date+'&weekday='+(this.data.dayIndex+1)+'&manual='+(this.data.queryMode==='manual'?'1':'0')+'&queryValid='+(this.data.queryValid?'1':'0')});}
});

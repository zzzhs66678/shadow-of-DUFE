const { getCatalog } = require('../../lib/catalog');
const store = require('../../lib/store');
const planner = require('../../lib/planner');
const campus = require('../../lib/campus-links');
const ui = require('../../lib/ui');
const account=require('../../lib/account');
const viewContext=require('../../lib/view-context');
Page({
  data: { count: 0, tasks: 0, events: 0, termLabel: '',identityTitle:'未登录',identityCaption:'本机内容可直接使用',saveTitle:'保存在本机',saveCaption:'',ready:true },
  onShow() {this.unsubscribe?.();this.unsubscribe=account.subscribe(()=>this.refresh());this.refresh();},
  onHide(){this.unsubscribe?.();if(this.data.readOnly)this.setData({user:null,count:0,tasks:0,events:0,identityTitle:'未登录',identityCaption:'',saveCaption:'',saveTitle:'',ready:false});},
  onUnload(){this.onHide();},
  refresh(){this.setData({user:null,count:0,tasks:0,events:0,identityTitle:'未登录',identityCaption:'',saveCaption:'',ready:false});ui.safely(()=>{const c=getCatalog(),ctx=viewContext.read(c,{useQuery:false});this.setData({user:account.current()?.user||null,readOnly:ctx.readOnly,
    count:ctx.readOnly?ctx.sectionCount:store.load(c).sectionIds.filter(id=>c.sectionById.has(id)).length,termLabel:ui.termLabel(ctx.term),ready:ctx.ready});
    if(ctx.readOnly)this.setData({tasks:ctx.state?.assignments.filter(t=>!t.completed).length||0,events:ctx.state?.activities.length||0});
    else{const p=planner.load();this.setData({tasks:p.items.filter(i=>i.kind==='task'&&!i.completed).length,events:p.items.filter(i=>i.kind==='event').length});}
    const user=account.current()?.user,profile=ctx.readOnly?ctx.state?.profile:null,major=profile?c.majors.find(m=>m.id===profile.majorId):null;
    this.setData({identityTitle:user?(user.displayName || user.username):'未登录',identityCaption:profile?[major?.name,profile.entranceYear?profile.entranceYear+'级':'',profile.className].filter(Boolean).join(' · ') || '网站账号 '+user.username:user?'网站账号 '+user.username:'本机内容可直接使用',
      saveTitle:ctx.readOnly?ctx.readStatus==='loading'?'正在读取网站内容…':ctx.readStatus==='error'?'网站内容读取未完成':ctx.readStatus==='stale'?'当前显示上次读取内容':ctx.emptyWebsiteState?'网站尚未保存内容':ctx.ready?'已读取网站内容':'网站内容尚未读取':'保存在本机',
      saveCaption:ctx.readOnly?ctx.readStatus==='error'||ctx.readStatus==='stale'?ctx.readError:'网站内容供查看，编辑请在官网完成。':'课表、日程和作业保存在此设备。'});
  });},
  account(){wx.navigateTo({url:'/pages/account/index'});},
  settings() { wx.navigateTo({ url: '/pages/settings/index' }); },
  planner() { wx.navigateTo({ url: '/pages/planner/index' }); },
  timetable() { wx.switchTab({ url: '/pages/timetable/index' }); },
  classes() { wx.navigateTo({ url: '/pages/classes/index' }); },
  about() { wx.navigateTo({ url: '/pages/about/index' }); },
  copy(e) { campus.copy(e.currentTarget.dataset.key); }
});

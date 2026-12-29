// Schematic facades. Only numeric geometry and fixed artwork enter the SVG.
// Each occupied room lights exactly one window, ordered by the room directory.
export type Pane = "free" | "busy" | "unknown" | "later";
export type Storey = { floor: string; panes: Pane[] };

// Prefer a floor with the most choices when opening the drawing. An explicit
// floor selection stays put, including when the time filter empties it.
export function planFloors(rows: Storey[], preferred: string) {
  const levels = rows.map(({floor, panes}) => ({
    floor,
    count: panes.every(p => p === "unknown") ? null : panes.filter(p => p === "free").length,
    number: Number(floor) || Infinity,
  }));
  const options = levels.filter(level => level.count);
  const current = levels.find(level => level.floor === preferred)
    ?? [...options].sort((a,b) => (b.count ?? 0) - (a.count ?? 0) || a.number - b.number)[0]
    ?? levels.find(level => level.floor === "1") ?? levels[levels.length - 1];
  const distance = (n: number) => Number.isFinite(current.number) ? Math.abs(n - current.number) : n;
  const nearby = !current.count ? options.sort((a,b) => distance(a.number) - distance(b.number)
    || (b.count ?? 0) - (a.count ?? 0) || a.number - b.number)[0] : undefined;
  return { levels, current, nearby };
}

const designs = [
  { name: "之远楼", base: "#b2a291", light: "#dfd1b9", trim: "#756a63", pitch: 52, top: 105 },
  { name: "笃行楼", base: "#97a3a4", light: "#d3d1c4", trim: "#596874", pitch: 68, top: 117 },
  { name: "书音楼", base: "#a35f48", light: "#ce8c68", trim: "#703d33", pitch: 68, top: 124 },
  { name: "播慧楼", base: "#99a6a4", light: "#dddbca", trim: "#526b70", pitch: 75, top: 122 },
  { name: "砺金楼", base: "#c4b49c", light: "#ede1c8", trim: "#6d6961", pitch: 92, top: 172 },
];
const repeat = (n: number, make: (i: number) => string) => Array.from({length: n}, (_,i) => make(i)).join("");
const rect = (x:number,y:number,w:number,h:number,fill:string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const path = (d:string, fill:string) => `<path d="${d}" fill="${fill}"/>`;
const lines = (d:string, stroke:string, w=1) =>
  `<path d="${d}" stroke="${stroke}" stroke-width="${w}" fill="none"/>`;
const at = (x:number,y:number,art:string,scale=1) =>
  `<g transform="translate(${x} ${y}) scale(${scale})">${art}</g>`;
const type = (x:number,y:number,label:string,size:number,color:string) =>
  `<text x="${x}" y="${y}" text-anchor="middle" font-family="SimSun,serif" font-size="${size}" font-weight="bold" fill="${color}">${label}</text>`;

function pine(x:number,y:number,s:number,color:string) {
  const leaves = repeat(12,i=>{
    const w=6+i*2.3, a=i*8-110;
    return path(`M0 ${a-14}q${-w*.42} 12 ${-w} 18l${w*.46} -2 -7 5 ${w*.85} -5 ${w*.7} 5 -6 -6 9 3Q5 ${a+1} 0 ${a-14}`,color);
  });
  return at(x,y,rect(-2,-95,4,95,color)+leaves,s);
}

function surroundings(h:number,slot:number) {
  const [sky,haze,sun] = [
    ["#acc5c8","#f0dcbb","#fff0c8"],["#97b7c5","#f1e6cf","#fff6dc"],
    ["#819cab","#f3c8a0","#ffebba"],["#253650","#ae8580","#ffedc8"],
  ][slot] ?? ["#526778","#c9bba6","#f4dfb3"];
  const night = slot === 3;
  return `<defs>
    <linearGradient id="dufeSky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="${haze}"/></linearGradient>
    <radialGradient id="dufeGlow"><stop stop-color="#ffde8b" stop-opacity=".6"/><stop offset="1" stop-color="#ffde8b" stop-opacity="0"/></radialGradient>
    <linearGradient id="dufeLamp" x2=".2" y2="1"><stop stop-color="#fff7c7"/><stop offset=".48" stop-color="#ffdb82"/><stop offset="1" stop-color="#e8a446"/></linearGradient>
    <pattern id="dufeBrick" width="18" height="10" patternUnits="userSpaceOnUse"><path d="M0 0H18M0 5H18M6 0V5M15 5V10" fill="none" stroke="#62372c" opacity=".42"/></pattern>
    <pattern id="dufeHatch" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 4L4 0" stroke="#252426" stroke-width=".8" opacity=".32"/></pattern>
    <pattern id="dufePaper" width="149" height="91" patternUnits="userSpaceOnUse">${repeat(100,i=>rect((i*77)%149,(i*i*43+i*17)%91,1+i%3,1,i%2?"#000":"#fff"))}</pattern>
  </defs>` + rect(0,0,760,h,"url(#dufeSky)") +
    (night?repeat(48,i=>rect((i*173)%760,(i*37)%137,1.5,1.5,"#ffffff88")):"")+
    (night?`<circle cx="624" cy="51" r="78" fill="url(#dufeGlow)" opacity=".42"/>`:"")+
    `<circle cx="${[149,250,523,624][slot]??624}" cy="51" r="${night?21:26}" fill="${sun}"/>`+
    (night?lines("M40 81h92m-55 -4h75M455 42h105m-55 -4h18","#f3decd44",2):
    lines("M-10 54H98l11 -4h82m-151 9h126M270 36h88l15 -3h51M541 76h58l12 -6h115M622 82h138","#fff6df88",3)+
    lines("M453 51q7 -2 13 5q3 -7 12 -8m13 9q6 -2 10 4q4 -6 9 -6","#405666",1.8))+
    at(0,h,path("M0 -225L47 -244 80 -239 160 -286 226 -245 503 -207 653 -232 699 -262 760 -239V0H0Z","#70848a")+
    path("M0 -205L55 -212 113 -194 205 -216 475 -185 600 -202 641 -196 725 -223 760 -216V0H0Z","#53686d")+
    repeat(21,i=>pine(i*39,-69-(i*7)%19,.35+(i%4)*.07,"#32494c"))+
    rect(0,-52,760,52,"#92887a")+rect(0,-50,760,50,"url(#dufeHatch)")+
    lines("M0 -47H760M0 -22H760M130 -50L52 0M630 -50L710 0M265 -50L235 0M495 -50L525 0","#c2b19b",2));
}

function roof(id:number,y:number) {
  const {base,light,trim,name}=designs[id];
  let art="";
  if(id===0) {
    art=rect(153,-18,454,18,trim)+rect(172,-14,416,14,base)+rect(315,-45,130,45,base)+
      rect(308,-50,144,6,light)+rect(331,-37,98,30,trim)+type(380,-15,"D U F E",19,"#f9e9bf")+
      repeat(6,i=>rect(192+i*18,-12,10,8,"#44525b")+rect(468+i*18,-12,10,8,"#44525b"));
  } else if(id===1) {
    art=rect(157,-34,439,34,trim)+rect(164,-30,420,28,base)+rect(151,-39,451,6,light)+
      repeat(23,i=>rect(175+i*17,-24,11,18,"#3a5260"))+rect(252,-55,94,23,light)+rect(270,-60,42,5,trim);
  } else if(id===2) {
    art=path("M91 0L139 -36H590L665 0Z","#665855")+path("M96 -4L139 -36H253L222 -4Z","#846e61")+
      rect(155,-48,42,13,trim)+rect(515,-48,42,13,trim)+rect(484,-47,6,16,light);
  } else if(id===3) {
    art=rect(111,-38,302,36,base)+rect(105,-43,317,6,light)+repeat(14,i=>rect(121+i*20,-29,15,25,"#455c62"))+
      rect(477,-23,113,22,trim)+rect(491,-28,34,5,light);
  } else {
    art=path("M80 2L128 -56H630L680 2Z","#9d4935")+
      repeat(50,i=>lines(`M${129+i*10} -54L${84+i*11.8} 0`,"#c77a52",2))+
      rect(116,-59,527,6,"#743932")+path("M284 0L380 -76L476 0Z","#7b382a")+
      path("M297 0L380 -64L463 0Z",light)+path("M313 0L380 -51L447 0Z",base)+
      type(380,-12,name,20,"#63332a");
  }
  return at(0,y,art+rect(88,-7,584,9,light)+rect(94,2,572,5,trim));
}

function portico(id:number,y:number) {
  const {name,trim,base,light}=designs[id];
  let front=rect(96,0,568,71,base)+rect(96,0,568,9,trim)+rect(91,-3,578,5,light)+
    repeat(2,i=>at(107+i*407,15,rect(0,0,139,44,"#314451")+
      repeat(8,k=>rect(k*18,0,3,44,trim))+rect(0,12,139,3,trim)))+
    rect(274,12,212,59,"#253949")+repeat(9,i=>rect(278+25*i,17,3,49,"#acaaa0"))+
    rect(274,27,212,3,light);
  if(id===0) {
    for(const x of [90,511])front+=at(x,14,rect(0,0,159,56,"#b2a293")+rect(0,1,159,8,"#e1d1bc")+
      rect(14,15,131,31,"#415564")+repeat(12,i=>rect(16+i*11,15,2,31,"#998d80"))+
      rect(0,9,12,47,light)+rect(146,9,13,47,light)+path("M0 0Q11 -29 24 0Z","#3f596a"));
  }
  if(id===4)front+=repeat(2,i=>at(247+i*243,2,path("M0 0H24V51L12 41L0 51Z","#304964")+type(12,26,"◆",15,"#dfc58a")));
  if(id===0||id===2){
    front+=path("M246 4Q380 -16 514 4V24Q380 7 246 24Z",light)+
      path("M246 24Q380 7 514 24V29Q380 12 246 29Z",trim);
  }else front+=rect(264,0,232,23,light)+rect(264,23,232,5,trim);
  front+=type(380,id===0||id===2?13:19,name.split("").join("  "),18,"#6d372c");
  for(const x of [262,291,459,488])front+=rect(x,24,11,45,trim)+rect(x,24,7,45,light);
  return at(0,y,front+repeat(5,i=>rect(267-i*11,67+i*5,226+i*22,5,i%2?"#8c8277":"#d1c5ae")));
}

function bay(id:number,panes:Pane[],i:number,pitch:number) {
  const {base,trim,light}=designs[id];
  const width=id===3?270:id===2?452:502;
  const step=Math.min(id===3?118:id===4?37:id===2?61:54,width/Math.max(1,panes.length));
  const w=Math.floor(step*(id === 1 ? .63 : .77)),h=Math.floor(pitch*(id === 1 ? .72 : .59)),y=Math.floor((pitch-h)/2);
  const start=380-step*panes.length/2;
  let art=rect(96,0,568,pitch,base)+rect(96,0,568,pitch,"url(#dufeHatch)")+
    rect(116,0,528,pitch,base)+rect(96,0,568,5,trim)+rect(96,pitch-4,568,4,light);
  if(id===2)art+=rect(96,4,568,pitch-5,"url(#dufeBrick)");
  if(id===1||id===3)art+=rect(118,8,524,pitch-16,trim);
  if(id===0)art+=rect(114,0,6,pitch,light)+rect(640,0,6,pitch,light);
  if(id===3) {
    for(const x of [107,516])art+=at(x,0,path(`M0 0Q70 14 137 0V${pitch-5}Q70 ${pitch+9} 0 ${pitch-5}Z`,"#395362")+
      repeat(9,j=>rect(4+j*16,5,3,pitch-4,"#83969a"))+
      lines(`M0 0Q70 16 137 0M0 ${pitch*.52}q70 16 137 0`,light,4));
  }
  if(id===4)art+=rect(101,0,10,pitch,light)+rect(649,0,10,pitch,light);
  panes.forEach((status,j)=>{
    const x=Math.round(start+step*j+(step-w)/2);
    const on=status==="busy",off=status==="free" || status==="later";
    const glass=on?"url(#dufeLamp)":off?"#263f4b":"#99958a";
    const mullion=on?"#855e3a":"#80989c";
    let window=on ? `<ellipse cx="${w/2}" cy="${h/2}" rx="${w*.92}" ry="${h*.9}" fill="url(#dufeGlow)"/>` : "";
    window+=rect(-2,-2,w+4,h+4,trim)+rect(0,0,w,h,"#192e3a")+rect(2,3,w-4,h-5,glass);
    if(off)window+=path(`M2 3H${w-2}L2 ${h-4}Z`,"#3a5964");
    if(status==="later")window+=rect(2,3,w-4,Math.floor(h*.32)-3,"#ffda83");
    if(on)window+=rect(2,3,w-4,3,"#fff1b9")+rect(2,h-7,w-4,5,"#d89140");
    window+=rect(1,Math.floor(h*.32),w-2,2,mullion)+rect(Math.floor(w/2)-1,3,2,h-4,mullion);
    if(w>50)window+=rect(Math.floor(w/4),3,2,h-4,mullion)+rect(Math.floor(w*3/4),3,2,h-4,mullion);
    if(!on&&!off)window+=lines(`M3 ${h-3}L${w-3} 3`,"#ede7d6",2);
    window+=rect(-2,h+2,w+4,3,light);
    art+=at(x,y,window);
    art+=`<rect data-pane="${i}-${j}" x="${x-3}" y="${y-3}" width="${w+6}" height="${h+6}" fill="none" stroke="none" stroke-width="4"/>`;
  });
  if(id!==3&&start>182){
    for(const x of [130,760-start+12]){
      art+=rect(x,10,start-142,pitch-20,"url(#dufeHatch)")+
        repeat(3,k=>rect(x+5,15+k*5,start-152,2,trim));
    }
  }
  return at(0,i*pitch,art);
}

export function elevation(name:string, rows:Storey[], slot:number) {
  const id=Math.max(0,designs.findIndex(d=>d.name===name));
  const {pitch,top}=designs[id];
  const foot=top+rows.length*pitch, height=foot+128;
  const front=rows.map(({panes},i)=>bay(id,panes,i,pitch)).join("");
  const ground=repeat(2,k=>at(k?760:0,foot+86,`<g transform="scale(${k?-1:1} 1)">`+
    pine(48,-11,1.12,"#293f43")+pine(89,-6,.9,"#254443")+pine(13,-4,.7,"#192f36")+
    path("M0 -20L19 -34 43 -21 58 -30 83 -14 107 -26 132 -17 166 -21 178 -11 206 -17 221 -6 221 2H0Z","#314b44")+
    rect(0,0,226,7,"#d5c6ae")+rect(0,7,226,4,"#777065")+
    (slot===3?`<circle cx="145" cy="-72" r="30" fill="url(#dufeGlow)"/>`:"")+
    at(145,-5,rect(-2,-85,4,84,"#253741")+path("M-8 -85L-11 -105H11L8 -85Z","#263844")+
      path("M-6 -89L-7 -102H7L6 -89Z",slot===3?"#ffda7c":"#f1ebda")+
      path("M-14 -106L0 -116L14 -106Z","#253741")+rect(-5,-12,10,13,"#253741"),.69)+"</g>"));
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 ${height}" aria-hidden="true">`+
    surroundings(height,slot)+roof(id,top)+at(0,top,front)+portico(id,foot)+
    (slot===3?rect(0,top-8,760,height-top+8,"#10203831")+
      path(`M302 ${foot+27}h156v40H302Z`,"#ffd98755")+
      `<ellipse cx="380" cy="${foot+83}" rx="157" ry="49" fill="url(#dufeGlow)" opacity=".58"/>`:"")+ground+
    // The small bench and campus cat belong to the foreground, outside the data rows.
    at(65,foot+105,rect(0,-22,62,4,"#6e4935")+rect(0,-16,62,4,"#80573e")+
      rect(0,-10,63,4,"#533f31")+lines("M6 -22V1M55 -22V1","#24373c",3))+
    at(598,foot+106,path("M-9 0Q-13 -15 -3 -20L-5 -29L0 -25 7 -26 12 -31 11 -20Q10 -16 5 -16Q15 -9 13 0Z","#263539")+
      lines("M10 -1Q31 1 25 -12Q21 -16 22 -20","#263539",3)+rect(0,-22,2,2,"#ffe7a8")+rect(6,-22,2,2,"#ffe7a8"))+
    `<rect width="760" height="${height}" fill="url(#dufePaper)" opacity=".11"/></svg>`;
  return {svg,top,pitch,height};
}

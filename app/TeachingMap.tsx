"use client";

import { useEffect, useRef, useState } from "react";
import { teachingHalls } from "./teaching-halls";
import styles from "./teaching-map.module.css";

export type MapOptions = {
  destination: string;
  origin?: string;
  rooms?: {
    time: string;
    available: Record<string, number | null>;
    choose: (name: string) => void;
  };
};

const names = [...teachingHalls, "南门", "东门"];
const images = ["zhiyuan", "duxing", "shuyin", "bohui", "lijin"];
const captions = [
  "南门中轴尽头，正门前有一排弧形台阶。",
  "之远楼北面，四面楼翼围着一方内院。",
  "南门东南侧，红砖楼前有一排白柱。",
  "梅园南面，北侧两扇弧窗里是旋转楼梯。",
  "东门东北侧，沿黑色栏杆下坡到萨里。",
];
// Illustration bounds are independent of the street junctions below.
const buildings = [[125, 282, 119], [124, 131, 124], [302, 504, 138], [298, 108, 130], [565, 104, 161]];
const junctions = [
  [125,294],[125,148],[228,478],[247,120],[565,117],[125,444],[484,223],
  [125,336],[219,262],[211,148],[252,148],[484,148],[484,117],[247,148],
  [220,449],[125,402],[220,382],[41,241],[58,148],[337,120],
];
// Schematic only. Each polyline is used for both the printed road and its highlight.
const streets: [number, number, ...number[][]][] = [
  [0,7],[7,15],[15,5],[5,14,[157,449],[181,460]],[14,2,[220,478]],
  [14,16],[16,15,[184,400],[157,402]],[16,10,[248,351],[252,327]],
  [10,13],[13,9],[9,1],[1,18],[18,17,[58,176],[42,211]],
  [17,7,[48,276],[64,305],[88,325]],[7,8,[161,328],[193,306],[211,286]],
  [8,9,[222,228],[217,195],[211,174]],[10,11],[11,6],[13,3],[3,19],
  [19,12],[12,11],[12,4],
];
const network = junctions.map(() => new Map<number, { path: number[][]; length: number }>());
const road = streets.map(([a, b, ...via]) => {
  const path = [junctions[a], ...via, junctions[b]];
  const length = path.slice(1).reduce((sum, [x,y], i) => sum + Math.hypot(x-path[i][0],y-path[i][1]), 0);
  network[a].set(b, { path, length });
  network[b].set(a, { path: path.slice().reverse(), length });
  return "M" + path.join(" ");
}).join("");

function route(from: number, to: number) {
  const queue = [{ node: from, length: 0, line: "M" + junctions[from] }];
  const seen = new Set<number>();
  while (queue.length) {
    queue.sort((a, b) => b.length - a.length);
    const { node, length, line } = queue.pop()!;
    if (node === to) return line;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const [next, edge] of network[node]) {
      if (!seen.has(next)) queue.push({ node: next, length: length + edge.length, line: line + " " + edge.path.slice(1).join(" ") });
    }
  }
  return "";
}

export default function TeachingMap({ origin, destination, rooms, onClose }: MapOptions & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [to, setTo] = useState(names.indexOf(destination));
  const [from, setFrom] = useState(origin && names.includes(origin) ? names.indexOf(origin) : 5);
  const line = rooms || from === to ? "" : route(from, to);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    dialog.showModal();
    return () => {
      dialog.close();
      document.documentElement.style.overflow = previous;
    };
  }, []);
  function choose(i: number) {
    if (rooms) {
      rooms.choose(names[i]);
      onClose();
      return;
    }
    if (from === i && from !== to) setFrom(to);
    setTo(i);
  }
  return (
    <dialog className={styles.sheet} ref={ref} aria-label={rooms ? "空教室地图" : "找教学楼"}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={styles.content}>
        <header>
          <h2>{rooms ? "校园地图" : "找教学楼"}</h2>
          <button type="button" aria-label="关闭地图" onClick={onClose}>×</button>
        </header>
        {rooms ? <p className={styles.when}>{rooms.time}</p> :
          <div className={styles.trip}>
            <select aria-label="出发地" value={from} onChange={(event) => setFrom(Number(event.target.value))}>
              {names.map((name, i) => <option key={name} value={i}>{name}</option>)}
            </select>
            <span aria-hidden="true">→</span>
            <select aria-label="目的地" value={to} onChange={(event) => choose(Number(event.target.value))}>
              {teachingHalls.map((name, i) => <option key={name} value={i}>{name}</option>)}
            </select>
          </div>}
        <div className={styles.plan}>
          <svg viewBox="0 -24 680 554" aria-hidden="true">
            <defs>
              <pattern id="campusHatch" width="6" height="6" patternUnits="userSpaceOnUse">
                <path d="M0 6L6 0" stroke="#b3b19b" strokeWidth="1" opacity=".38" />
              </pattern>
              <path id="campusStreets" d={road + "M-5 148H58V-30M211 148V-30M337 120V-30M484 -30V117M484 223L700 315M565 117H700M388 148V-30M220 449V540M125 444L-10 541M247 120V-30M247 148V254H252M125 402Q30 401 -20 337M484 148H660M600 117V196H484"} />
            </defs>
            <path fill="#e6e6d9" d="M0 -24H680V321L484 223 431 248Q370 219 337 248Q280 301 355 530H170L157 475 125 451 0 530Z" />
            <g fill="url(#campusHatch)" stroke="#c1beaf" strokeWidth="1.5">
              <path d="M0 171H33L21 266L45 323H0Z M277 165H365V214H277Z M70 349H99V383H70Z M179 349H210V373H179Z M510 163H577V184H510Z M368 165H424V196H368Z" />
              <path d="M397 8H472V104H397Z M397 56H472 M435 8V104" /><circle cx="435" cy="56" r="14"/>
            </g>
            <g fill="none" stroke="#fbfaf5" strokeLinecap="round" strokeLinejoin="round">
              <path strokeWidth="5" d="M17 -30V355L60 427H125M41 247H208L250 302M250 234H350L376 150M388 148V230M485 206H627M330 309L229 416M15 42H130M100 444V530" />
              <use href="#campusStreets" stroke="#cdcbbd" strokeWidth="15" />
              <use href="#campusStreets" strokeWidth="12" />
            </g>
            <g fill="#625f52" fontSize="21" textAnchor="middle">
              <text x="123" y="485">南门</text><text x="482" y="261">东门</text>
              <text x="156" y="360">银<tspan x="156" dy="21">杏</tspan><tspan x="156" dy="21">路</tspan></text>
            </g>
            <g transform="translate(598 383)" fill="#655f58" textAnchor="middle">
              <text y="-32" fontSize="20">北</text><path d="M0 -23L-10 14L0 8Z"/><path d="M0 -23L10 14L0 8Z" fill="#b4ad9c"/>
            </g>
            <text x="619" y="472" textAnchor="end" fontSize="21" letterSpacing="3" fill="#766e60">尖山街校区</text>
            {line && <g strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="#a52325">
              <path d={line} />
              <circle cx={junctions[from][0]} cy={junctions[from][1]} r="8" fill="#fbfaf5" />
              <circle cx={junctions[to][0]} cy={junctions[to][1]} r="10" fill="#a52325" stroke="#fbfaf5" strokeWidth="3" />
            </g>}
          </svg>
          {buildings.map(([x,y,w], i) => {
            const name = names[i];
            const count = rooms?.available[name];
            return <button type="button" key={name} className={styles.hall} aria-pressed={to === i}
              aria-label={rooms ? name + (count == null ? "，暂无数据" : "，" + count + " 间空闲") : name}
              onClick={() => choose(i)} style={{ left: x / 6.8 + "%", top: (y + 24) / 5.54 + "%", width: w / 6.8 + "%" }}>
              <span>{name}{rooms && <b>{count ?? "—"}</b>}</span>
              <img alt="" src={"/images/teaching-map/" + images[i] + ".webp"} />
            </button>;
          })}
        </div>
        <footer aria-live="polite">
          {rooms ? (Object.values(rooms.available).some(value => value != null) ? "数字为空闲间数，点楼名切换教学楼。" : "该时段暂无空闲数据。")
            : <><strong>{names[to]}</strong>{from === to ? "在同一栋楼内，无需换楼。" : captions[to]}
              {from !== to && <small>路线示意，以现场通行为准。</small>}</>}
        </footer>
      </div>
    </dialog>
  );
}

"use client";

import { useRef, type PointerEvent } from "react";
import { elevation, planFloors, type Pane } from "./hall-elevation";
import styles from "./hall-lights.module.css";

type Props = {
  building: string;
  time: string;
  both: boolean;
  canExtend: boolean;
  extend: (checked: boolean) => void;
  slot: number;
  floors: [string, string[]][];
  preferred: string;
  showAll: boolean;
  toggleAll: () => void;
  status: (room: string) => Pane;
  nextClass: (room: string) => string;
  selectFloor: (floor: string) => void;
  selectRoom: (room: string) => void;
  close: () => void;
};

const floorName = (floor: string) => floor === "?" ? "未标楼层" : floor + " 层";

export default function HallLights({
  building, time, both, canExtend, extend, slot, floors, preferred, showAll,
  toggleAll, status, nextClass, selectFloor, selectRoom,
}: Props) {
  const art = useRef<HTMLDivElement>(null);
  const rows = floors.map(([floor, rooms]) => ({floor, panes: rooms.map(status)}));
  const {svg, height, top, pitch} = elevation(building, rows, slot);
  const {levels, current, nearby} = planFloors(rows, preferred);
  const index = levels.indexOf(current);
  const rooms = floors[index][1];
  const all = showAll || current.count == null;
  const count = current.count == null ? "暂无数据" : current.count + (both ? " 间两节都空" : " 间空闲");

  const details = useRef<HTMLDivElement>(null);
  const tooltip = useRef<HTMLSpanElement>(null);
  const groups = new Map<string, number[]>();
  const labelFor = (room: string, state: Pane) =>
    state === "free" ? nextClass(room) : {busy:"本节有课",unknown:"暂无数据",later:"下节有课"}[state];
  rooms.forEach((room, column) => {
    const state = rows[index].panes[column];
    if (!all && state !== "free") return;
    const label = labelFor(room, state);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(column);
  });

  function highlight(column?: number, row = index) {
    const drawing = art.current;
    drawing?.querySelector("[data-focus]")?.removeAttribute("data-focus");
    if (column !== undefined) {
      drawing?.querySelector(`[data-pane="${row}-${column}"]`)?.setAttribute("data-focus", "");
    }
  }

  function preview(event: PointerEvent<HTMLButtonElement>, row: number) {
    const tip = tooltip.current;
    if (!tip || !art.current || event.pointerType !== "mouse") return;
    const bounds = art.current.getBoundingClientRect();
    const panes = art.current.querySelectorAll<SVGRectElement>(`[data-pane^="${row}-"]`);
    for (const [column, pane] of Array.from(panes).entries()) {
      const box = pane.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right) continue;
      const room = floors[row][1][column];
      const label = labelFor(room, rows[row].panes[column]);
      tip.textContent = room + " · " + label;
      tip.hidden = false;
      const center = box.left + box.width / 2 - bounds.left;
      const x = Math.max(tip.offsetWidth/2, Math.min(bounds.width - tip.offsetWidth/2, center));
      tip.style.left = x + "px";
      tip.style.setProperty("--arrow", (center - x) + "px");
      tip.style.bottom = 100 - (top + pitch * row) / height * 100 + "%";
      highlight(column, row);
      return;
    }
    clearPreview();
  }

  function pickFloor(floor: string) {
    clearPreview();
    selectFloor(floor);
    // Leave the selected row in sight while bringing the first rooms above the bottom nav.
    if (window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() => {
        const box = details.current?.getBoundingClientRect();
        if (!box) return;
        const delta = Math.min(box.bottom, box.top + 230) + 80 - window.innerHeight;
        if (delta > 0) window.scrollBy({top: delta, behavior: "instant"});
      });
    }
  }

  function clearPreview() {
    if (tooltip.current) tooltip.current.hidden = true;
    highlight();
  }

  return (
    <section className={styles.spread} aria-label="教学楼排课分布">
      <div>
        <div className={styles.figure}>
          {/* Only fixed artwork, numeric positions and room states enter this SVG. */}
          <div className={styles.art} ref={art} dangerouslySetInnerHTML={{__html: svg}} />
          {levels.map(({floor, count: n}, i) =>
            <button type="button" key={floor} className={styles.storey}
              style={{top: (top + pitch*i)*100/height+"%", height: pitch*100/height+"%"}}
              onPointerMove={e => preview(e, i)} onPointerLeave={clearPreview}
              onClick={() => pickFloor(floor)} aria-pressed={current.floor === floor}
              aria-label={floorName(floor)+(n == null ? "，暂无数据" : "，空闲 "+n+" 间")}>
              <span>{floor==="?"?"?":floor+"F"}</span><b>{n ?? "—"}</b>
            </button>
          )}
          <span aria-hidden="true" hidden className={styles.tooltip} ref={tooltip} />
        </div>
        <div className={styles.key}>
          <span><i />有课</span><span><i />{both ? "两节空" : "空闲"}</span>
          {both && <span><i className={styles.later} />下节有课</span>}
          {rows.some(row => row.panes.includes("unknown")) && <span><i className={styles.unknown} />未知</span>}
          <span>{both ? "右栏 · 两节都空" : "右栏 · 空闲间数"}</span>
        </div>
      </div>
      <div className={styles.details} ref={details}>
        <div className={styles.byline}>
          <span>{time}</span>
          {slot < 3 && <label><input type="checkbox" checked={both} disabled={!canExtend}
            onChange={event => extend(event.target.checked)} />下节也空</label>}
        </div>
        <div className={styles.summary}>
          <h2 aria-live="polite">
            <select value={current.floor} aria-label="切换楼层" onChange={e => selectFloor(e.target.value)}>
              {levels.map(level => <option key={level.floor} value={level.floor}>{building} · {floorName(level.floor)}</option>)}
            </select>
            <small>{count}</small>
          </h2>
          {current.count != null && current.count < rooms.length && <button type="button" onClick={toggleAll}>
            {all ? "只看空闲" : "全部教室"}
          </button>}
        </div>
        {!current.count && <div className={styles.empty}>
          {current.count == null ? "这个时段没有可核对的课表。" :
            nearby ? "本层暂无符合条件的教室。" : both ? "本楼没有连续两节空闲的教室。" : "本楼这一节没有空教室。"}
          {nearby ? <button type="button" onClick={() => selectFloor(nearby.floor)}>
            去 {floorName(nearby.floor)}看 {nearby.count} 间
          </button> : both && current.count != null && <button type="button" onClick={() => extend(false)}>只看本节</button>}
        </div>}
        {[...groups].sort(([,a],[,b]) => {
          const rank = {free: 0, later: 1, busy: 2, unknown: 3};
          return rank[rows[index].panes[a[0]]] - rank[rows[index].panes[b[0]]];
        }).map(([label, columns]) => (
          <div className={styles.group} key={label}>
            <h3>{label}</h3>
            <div className={styles.rooms}>
              {columns.map(column => {
                const room = rooms[column];
                const state = rows[index].panes[column];
                return <button key={room} type="button" data-state={state} id={`elevation-${building}-${room}`}
                  aria-label={`${room}，${label}，查看一周课表`}
                  onMouseEnter={() => highlight(column)} onMouseLeave={() => highlight()}
                  onFocus={() => highlight(column)} onBlur={() => highlight()} onClick={() => selectRoom(room)}>
                  <strong>{room}</strong>
                </button>;
              })}
            </div>
          </div>
        ))}
        <p>点楼层选教室，点房号看周课表。窗格按房号排列，仅反映排课。</p>
      </div>
    </section>
  );
}

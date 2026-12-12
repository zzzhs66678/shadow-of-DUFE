"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { occupiesRoomBlock } from "./room-occupancy";
import styles from "./room-week-schedule.module.css";

export type WeekScheduleLesson = {
  id: string;
  title: string;
  teacher?: string;
  location?: string;
  /** Monday is 1; Sunday is 7, matching the course catalogue. */
  weekday: number;
  block: number;
  periods?: readonly number[];
  timeText: string;
  sectionText?: string;
};

export type WeekSchedulePeriod = { block: number; short: string; time: string };

export type RoomWeekScheduleProps = {
  building: string;
  room: string;
  date: string;
  week: number | null;
  selectedWeekday: number;
  periods: WeekSchedulePeriod[];
  favorite: boolean;
  onBack: () => void;
  onToggleFavorite: () => void;
  onLesson?: (id: string) => void;
  feedbackAction?: ReactNode;
  /** Only this room's meetings active in the selected teaching week. */
  lessons: WeekScheduleLesson[];
};

const weekdays = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

export default function RoomWeekSchedule({
  building,
  room,
  date,
  week,
  selectedWeekday,
  periods,
  favorite,
  onBack,
  onToggleFavorite,
  onLesson,
  feedbackAction,
  lessons,
}: RoomWeekScheduleProps) {
  return (
    <section
      className={styles.schedule}
      id="room-week-schedule"
      aria-labelledby="room-week-title"
    >
      <div className={styles.actions}>
        <button type="button" onClick={onBack}>← 返回空教室</button>
        <button type="button" onClick={onToggleFavorite}>
          {favorite ? "★ 已收藏" : "☆ 设为常用"}
        </button>
        {feedbackAction}
      </div>
      <header className={styles.heading}>
        <div>
          <span>教室一周课表</span>
          <h2 id="room-week-title">{building} {room}</h2>
          <p className={styles.weekContext}>
            <time dateTime={date}>{date}</time>
            <span>{week === null ? "非教学周" : `第 ${week} 教学周`}</span>
            {week !== null && <b>{lessons.length} 条课程安排</b>}
          </p>
        </div>
      </header>

      {week === null ? (
        <p className={styles.outsideTerm}>
          这天不在本学期内，请返回空教室页换个日期。
        </p>
      ) : (
        <WeekScheduleBoard
          id="room-week-board"
          regionLabel={`${building}${room}第 ${week} 教学周全部课程`}
          selectedWeekday={selectedWeekday}
          selectedDayLabel="所选日期"
          periods={periods}
          lessons={lessons}
          onLesson={onLesson}
          lessonIdPrefix="room-lesson"
        />
      )}

      <p className={styles.disclaimer}>
        仅反映已收录课程，不代表教室开放或预约状态。
      </p>
    </section>
  );
}

type WeekScheduleBoardProps = {
  id: string;
  regionLabel: string;
  selectedWeekday?: number;
  selectedDayLabel?: string;
  periods: WeekSchedulePeriod[];
  lessons: WeekScheduleLesson[];
  onLesson?: (id: string, trigger: HTMLButtonElement) => void;
  lessonIdPrefix?: string;
};

export function WeekScheduleBoard({
  id,
  regionLabel,
  selectedWeekday,
  selectedDayLabel,
  periods,
  lessons,
  onLesson,
  lessonIdPrefix = id,
}: WeekScheduleBoardProps) {
  const [showFullWeek, setShowFullWeek] = useState(false);
  const sortedLessons = [...lessons].sort(
    (left, right) =>
      left.weekday - right.weekday ||
      left.block - right.block ||
      left.title.localeCompare(right.title, "zh-CN") ||
      left.id.localeCompare(right.id),
  );
  // The caller has already filtered by the selected teaching week's exact
  // effective weeks. Never use another week's meetings to reveal a weekend.
  const compactWeekdays = weekdays
    .map((label, index) => ({ label, weekday: index + 1 }))
    .filter(
      ({ weekday }) =>
        weekday <= 5 ||
        weekday === selectedWeekday ||
        sortedLessons.some((lesson) => lesson.weekday === weekday),
    );
  const visibleWeekdays = showFullWeek
    ? weekdays.map((label, index) => ({ label, weekday: index + 1 }))
    : compactWeekdays;

  return (
    <div className={styles.schedule}>
      {(compactWeekdays.length < 7 || showFullWeek) && (
        <div className={styles.viewControls}>
          <button
            type="button"
            className={styles.weekToggle}
            aria-controls={id}
            aria-expanded={showFullWeek}
            onClick={() => setShowFullWeek((value) => !value)}
          >
            {showFullWeek ? "收起空白周末" : "查看全周"}
          </button>
        </div>
      )}
      {sortedLessons.length === 0 && (
        <p className={styles.noLessons}>本周暂无已收录课程。</p>
      )}
      <div
        className={styles.boardViewport}
        role="region"
        aria-label={regionLabel}
        tabIndex={0}
      >
        <div
          id={id}
          className={styles.board}
          style={{ "--room-day-count": visibleWeekdays.length } as CSSProperties}
          role="table"
          aria-rowcount={periods.length + 1}
          aria-colcount={visibleWeekdays.length + 1}
        >
          <div className={styles.headerRow} role="row">
            <span className={styles.corner} role="columnheader">节次</span>
            {visibleWeekdays.map(({ label, weekday }) => (
              <span
                className={weekday === selectedWeekday ? styles.selectedDay : ""}
                key={label}
                role="columnheader"
              >
                {label}
                {weekday === selectedWeekday && <small>{selectedDayLabel}</small>}
              </span>
            ))}
          </div>

          {periods.map((period) => (
            <div className={styles.periodRow} key={period.block} role="row">
              <header role="rowheader">
                <strong>{period.short}</strong>
                <small>{period.time.split(/([–-])/).map((part, index) => (
                  index % 2 === 0 ? <span className={styles.clock} key={index}>{part}</span> : part
                ))}</small>
              </header>
              {visibleWeekdays.map(({ label, weekday }) => {
                const cellLessons = sortedLessons.filter(
                  (lesson) =>
                    lesson.weekday === weekday && occupiesRoomBlock(lesson, period.block),
                );
                return (
                  <div
                    className={`${styles.cell}${weekday === selectedWeekday ? ` ${styles.selectedCell}` : ""}`}
                    key={`${period.block}-${weekday}`}
                    role="cell"
                    aria-label={`${label}${period.short}，${cellLessons.length ? `${cellLessons.length} 条课程` : "无课程"}`}
                  >
                    {cellLessons.length ? (
                      cellLessons.map((lesson) => (
                        <article className={styles.lesson} key={lesson.id}>
                          {onLesson ? <button
                            type="button"
                            id={lesson.block === period.block
                              ? `${lessonIdPrefix}-${lesson.id}`
                              : `${lessonIdPrefix}-block-${period.block}-${lesson.id}`}
                            className={styles.lessonLink}
                            aria-haspopup="dialog"
                            aria-label={[`查看${lesson.title || "这门课"}的教学班`, lesson.teacher, lesson.sectionText].filter(Boolean).join("，")}
                            onClick={(event) => onLesson(lesson.id, event.currentTarget)}
                          >
                            <strong>{lesson.title || "课程名称未提供"}</strong>
                            <span>{lesson.location ?? (lesson.teacher || "教师未提供")}</span>
                            <small>{lesson.timeText || period.time}</small>
                            {lesson.sectionText && <small className={styles.sectionText}>{lesson.sectionText}</small>}
                          </button> : <>
                          <strong>{lesson.title || "课程名称未提供"}</strong>
                          <span>{lesson.location ?? (lesson.teacher || "教师未提供")}</span>
                          <small>{lesson.timeText || period.time}</small>
                          {lesson.sectionText && <small className={styles.sectionText}>{lesson.sectionText}</small>}
                          </>}
                        </article>
                      ))
                    ) : (
                      <span className={styles.emptyCell} aria-hidden="true">—</span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { WeekScheduleBoard, type WeekScheduleLesson, type WeekSchedulePeriod } from "../RoomWeekSchedule";
import { scheduleOccursInWeek, schoolWeek, teachingTerms, teachingWeekCount, type Term } from "../teaching-week";
import { catalogTeachingTerms } from "../../services/auth-api/src/catalog/teaching-terms.mjs";
import styles from "./teachers.module.css";

type TimetableTarget =
  | { teacherId: string; sourceName?: never }
  | { sourceName: string; teacherId?: never };

type TimetableMeeting = WeekScheduleLesson & {
  term: Term;
  termKey?: string;
  historical?: boolean;
  weeks: number[];
  courseId: string;
  sectionLabel: string;
  classNames?: string;
};

type TimetableData = {
  teacherId?: string;
  sourceName?: string;
  periods: WeekSchedulePeriod[];
  schedules: TimetableMeeting[];
};

const terms = (["fall", "spring"] as const).filter((term) => !catalogTeachingTerms[term].historical);
const weekOptions = Array.from({ length: teachingWeekCount }, (_, index) => index + 1);
const campusWeekday = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", weekday: "short" });
const calendarDate = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric" });
const dayMs = 86_400_000;
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function TeacherWeekSchedule({ id, teacherId, sourceName, name, college }: TimetableTarget & {
  id: string;
  name: string;
  college?: string;
}) {
  const [now] = useState(() => new Date());
  const currentTerm = !catalogTeachingTerms.spring.historical && schoolWeek(now, "spring").state !== "before" ? "spring" : "fall";
  const [term, setTerm] = useState<Term>(currentTerm);
  const termWeek = schoolWeek(now, term);
  const [week, setWeek] = useState(() => Math.max(1, termWeek.week));
  const [data, setData] = useState<TimetableData | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selectedMeeting, setSelectedMeeting] = useState<TimetableMeeting>();
  const detailDialog = useRef<HTMLDialogElement>(null);
  const lessonTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = detailDialog.current;
    if (selectedMeeting && dialog && !dialog.open) dialog.showModal();
  }, [selectedMeeting]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadSchedule() {
      try {
        const params = new URLSearchParams(teacherId !== undefined ? { teacherId } : { sourceName });
        const response = await fetch(`/api/teachers/timetable?${params}`, {
          credentials: "omit",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("teacher_schedule_unavailable");
        const result = await response.json() as TimetableData;
        if (controller.signal.aborted) return;
        if (result.teacherId !== teacherId || result.sourceName !== sourceName) {
          throw new Error("teacher_schedule_mismatch");
        }
        const schedules = result.schedules.filter((meeting) => terms.includes(meeting.term) && !meeting.historical &&
          (!meeting.termKey || meeting.termKey === catalogTeachingTerms[meeting.term].academicTermKey));
        const firstScheduledTerm = schedules[0]?.term;
        if (firstScheduledTerm && !schedules.some((meeting) => meeting.term === currentTerm)) {
          setTerm(firstScheduledTerm);
          setWeek(Math.max(1, schoolWeek(now, firstScheduledTerm).week));
        }
        setData({ ...result, schedules });
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }

    void loadSchedule();
    return () => controller.abort();
  }, [teacherId, sourceName, revision, currentTerm, now]);

  const weekStart = Date.parse(teachingTerms[term].start) + (week - 1) * 7 * dayMs;
  const weekDateRange = `${calendarDate.format(weekStart)} 至 ${calendarDate.format(weekStart + 6 * dayMs)}`;
  const activeThisWeek = termWeek.state === "active" && termWeek.week === week;
  const termMeetings = data?.schedules.filter((meeting) => meeting.term === term) ?? [];
  const scheduledWeeks = new Set(termMeetings.flatMap((meeting) => meeting.weeks));
  const weekMeetings = termMeetings.filter((meeting) => scheduleOccursInWeek(meeting, week));
  const lessons = weekMeetings.map((meeting) => {
    const sameSlot = weekMeetings.some((other) => other.id !== meeting.id &&
      other.weekday === meeting.weekday && other.block === meeting.block &&
      other.title === meeting.title && other.location === meeting.location && other.timeText === meeting.timeText);
    const section = sameSlot || sourceName ? meeting.sectionLabel : "";
    const course = sameSlot && meeting.courseId ? `课号 ${meeting.courseId}` : "";
    return {
      ...meeting,
      teacher: name,
      location: meeting.location || "地点未标注",
      timeText: meeting.timeText.replace(/\s*(?:星期|周)[一二三四五六日天](?=\s|第|$)\s*/u, " ").trim(),
      sectionText: [course, section].filter(Boolean).join(" · "),
    };
  });

  return (
    <section id={id} className={styles.teacherSchedule} aria-labelledby={`${id}-title`}>
      <header className={styles.scheduleHeader}>
        <div>
          <h4 id={`${id}-title`}>{sourceName ? "一周排课记录" : "一周课表"}</h4>
          {Boolean(data?.schedules.length) && <p className={styles.scheduleDates}>{weekDateRange}</p>}
          {lessons.length > 0 && <p className={styles.scheduleDates}>点课程查看上课班级</p>}
        </div>
        {Boolean(data?.schedules.length) && <div className={styles.scheduleFilters}>
          {terms.length > 1 ? <label>学期
            <select value={term} onChange={(event) => {
              const season = event.target.value as Term;
              setTerm(season);
              setWeek(Math.max(1, schoolWeek(now, season).week));
            }}>
              {terms.map((season) => <option key={season} value={season}>{catalogTeachingTerms[season].label}</option>)}
            </select>
          </label> : <span className={styles.scheduleTerm}>{catalogTeachingTerms[term].label}</span>}
          <div className={styles.weekNavigation} role="group" aria-label="切换教学周">
            <button type="button" aria-label="上一教学周" disabled={week === 1} onClick={() => setWeek(week - 1)}>‹</button>
            <select aria-label="教学周" value={week} onChange={(event) => setWeek(Number(event.target.value))}>
              {weekOptions.map((number) => <option key={number} value={number}>第 {number} 周{scheduledWeeks.has(number) ? " · 有课" : ""}</option>)}
            </select>
            <button type="button" aria-label="下一教学周" disabled={week === teachingWeekCount} onClick={() => setWeek(week + 1)}>›</button>
          </div>
        </div>}
      </header>
      {sourceName && <p className={styles.sourceScheduleNote}>以下为公开课程目录中学院待核对的记录。</p>}
      {failed ? (
        <p role="alert">
          教师课表加载失败。 <button className={styles.scheduleAction} type="button" onClick={() => {
            setFailed(false);
            setRevision((value) => value + 1);
          }}>重新读取课表</button>
        </p>
      ) : !data ? (
        <p role="status">正在读取教师课表…</p>
      ) : data.schedules.length === 0 ? (
        <p>{sourceName ? "课程目录已收录此姓名，暂无本学期公开排课。" : "暂无已核对到这位老师的公开排课。"}</p>
      ) : termMeetings.length === 0 ? (
        <p>所选学期暂无公开排课。</p>
      ) : (
        <WeekScheduleBoard
          id={`${id}-board`}
          regionLabel={`${name}（${college ?? "学院待核对"}）第 ${week} 教学周课表`}
          selectedWeekday={activeThisWeek ? weekdays.indexOf(campusWeekday.format(now)) + 1 : undefined}
          selectedDayLabel="今天"
          periods={data.periods}
          lessons={lessons}
          onLesson={(meetingId, trigger) => {
            const meeting = weekMeetings.find((item) => item.id === meetingId);
            if (!meeting) return;
            lessonTrigger.current = trigger;
            setSelectedMeeting(meeting);
          }}
        />
      )}
      {selectedMeeting && (
        <dialog
          ref={detailDialog}
          className={styles.scheduleDialog}
          aria-labelledby={`${id}-lesson-title`}
          onClose={() => {
            setSelectedMeeting(undefined);
            lessonTrigger.current?.focus();
          }}
        >
          <header>
            <div>
              <p>教学班详情</p>
              <h2 id={`${id}-lesson-title`}>{selectedMeeting.title || "课程名称未提供"}</h2>
            </div>
            <form method="dialog"><button type="submit" autoFocus>关闭</button></form>
          </header>
          <dl>
            <dt>上课班级</dt><dd><strong>{selectedMeeting.classNames?.trim() || "班级未标注"}</strong></dd>
            <dt>课号 / 课序</dt><dd>{[selectedMeeting.courseId, selectedMeeting.sectionLabel].filter(Boolean).join(" · ") || "未标注"}</dd>
            <dt>任课教师</dt><dd>{name}（{college ?? "学院待核对"}）</dd>
            <dt>上课时间</dt><dd>{selectedMeeting.timeText || "未标注"}</dd>
            <dt>上课地点</dt><dd>{selectedMeeting.location || "未标注"}</dd>
          </dl>
        </dialog>
      )}
    </section>
  );
}

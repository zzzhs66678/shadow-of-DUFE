"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { loadPersonalCourseContext, type PersonalCourseContext } from "../personal-course-context";
import { PublicMasthead } from "../PublicMasthead";
import { safeCourseReturn, withCourseReturn } from "../discovery-navigation";
import { useCourseReturn } from "../CourseReturnLink";
import { TeacherWeekSchedule } from "./TeacherWeekSchedule";
import styles from "./teachers.module.css";

type TeacherSummary = {
  id: string;
  displayName: string;
  collegeName: string;
  courseCount: number;
  reviewCount: number;
  updatedAt: string;
};
type TeacherResponse = { items: TeacherSummary[]; nextCursor: string | null };
type SourceTeacher = { key: string; name: string };
type SourceResults = { items: SourceTeacher[]; status: "loading" | "ready" | "error" };
const sourcePageSize = 12;

function TeacherResult({ name, college, scheduleId, open, onSelect, review, children }: {
  name: string;
  college: string;
  scheduleId: string;
  open: boolean;
  onSelect: () => void;
  review?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.teacherResult}>
      <div className={styles.teacherRow}>
        <h3>
          <button className={styles.teacherName} type="button" aria-expanded={open}
            aria-controls={open ? scheduleId : undefined} onClick={onSelect}>
            <span>{name}<small>{college}</small></span>
            <i aria-hidden="true" />
          </button>
        </h3>
        {review}
      </div>
      {children}
    </div>
  );
}

type College = { key: string; name: string; teacherCount: number };

type TeacherExplorerProps = {
  initialQuery?: string;
  initialCollege?: string;
  embedded?: boolean;
  onSearchChange?: (search: { q: string; college: string }) => void;
};

export function TeacherExplorer({ initialQuery = "", initialCollege = "", embedded = false, onSearchChange }: TeacherExplorerProps) {
  const courseReturn = useCourseReturn();
  const [query, setQuery] = useState(initialQuery);
  const [college, setCollege] = useState(initialCollege.normalize("NFKC").trim().toLocaleLowerCase("zh-CN"));
  const [colleges, setColleges] = useState<College[]>([]);
  const [collegeStatus, setCollegeStatus] = useState<"loading" | "ready" | "error">("loading");
  const [items, setItems] = useState<TeacherSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [moreStatus, setMoreStatus] = useState<"idle" | "loading" | "error">("idle");
  const [revision, setRevision] = useState(0);
  const [openSchedule, setOpenSchedule] = useState<string | null>();
  const [source, setSource] = useState<SourceResults>(() => ({
    items: [], status: initialQuery.trim() && !initialCollege.trim() ? "loading" : "ready",
  }));
  const [sourceLimit, setSourceLimit] = useState(sourcePageSize);
  const [sourceRevision, setSourceRevision] = useState(0);
  const [personalContext, setPersonalContext] = useState<PersonalCourseContext | null>(null);
  const generation = useRef(0);
  const moreRequest = useRef<AbortController | null>(null);
  const sourceRequest = useRef<AbortController | null>(null);
  const onSearchChangeRef = useRef(onSearchChange);
  const instanceId = useId();
  const titleId = embedded ? `${instanceId}-teachers-title` : "teachers-title";
  const queryId = embedded ? `${instanceId}-teacher-name-query` : "teacher-name-query";
  const collegeId = embedded ? `${instanceId}-teacher-college` : "teacher-college";
  const directoryId = embedded ? `${instanceId}-directory-title` : "directory-title";
  const Root = embedded ? "section" : "main";
  const requestQuery = query.normalize("NFKC").trim();
  const hasFilter = Boolean(requestQuery || college);
  const singleSearchResult = status === "ready" && Boolean(requestQuery) && items.length === 1 && !nextCursor;
  const defaultSchedule = singleSearchResult ? items[0].id
    : status === "ready" && items.length === 0 && source.items.length === 1 ? `source:${source.items[0].key}`
      : null;
  const selectedSchedule = openSchedule === undefined ? defaultSchedule : openSchedule;
  const collegeName = colleges.find((item) => item.key === college)?.name ?? college;

  useEffect(() => {
    onSearchChangeRef.current = onSearchChange;
  }, [onSearchChange]);

  useEffect(() => {
    onSearchChangeRef.current?.({ q: requestQuery, college });
  }, [requestQuery, college]);

  useEffect(() => {
    if (embedded) return;
    const locationParams = new URLSearchParams();
    const returnTo = safeCourseReturn(new URLSearchParams(window.location.search).get("returnTo"));
    if (returnTo) locationParams.set("returnTo", returnTo);
    if (requestQuery) locationParams.set("q", requestQuery);
    if (college) locationParams.set("college", college);
    window.history.replaceState(null, "", `/teachers${locationParams.size ? `?${locationParams}` : ""}`);
  }, [embedded, requestQuery, college]);

  useEffect(() => {
    let live = true;
    void loadPersonalCourseContext().then((context) => {
      if (live) setPersonalContext(context);
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadColleges() {
      setCollegeStatus("loading");
      try {
        const response = await fetch("/api/teachers/colleges", {
          headers: { Accept: "application/json" }, signal: controller.signal,
        });
        if (!response.ok) throw new Error("colleges_unavailable");
        const payload = await response.json() as { items: College[] };
        if (controller.signal.aborted) return;
        setColleges(payload.items);
        setCollegeStatus("ready");
      } catch {
        if (!controller.signal.aborted) setCollegeStatus("error");
      }
    }
    void loadColleges();
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    const currentGeneration = ++generation.current;
    const controller = new AbortController();
    moreRequest.current?.abort();
    moreRequest.current = null;
    const timer = window.setTimeout(async () => {
      setItems([]);
      setNextCursor(null);
      setMoreStatus("idle");
      setStatus(hasFilter ? "loading" : "ready");
      if (!hasFilter) return;
      try {
        const params = new URLSearchParams({ limit: "30" });
        if (requestQuery) params.set("q", requestQuery);
        if (college) params.set("college", college);
        const response = await fetch(`/api/teachers?${params}`, {
          headers: { Accept: "application/json" }, signal: controller.signal,
        });
        if (!response.ok) throw new Error("teachers_unavailable");
        const payload = await response.json() as TeacherResponse;
        if (controller.signal.aborted || currentGeneration !== generation.current) return;
        setItems(payload.items);
        setNextCursor(payload.nextCursor);
        setStatus("ready");
      } catch {
        if (!controller.signal.aborted && currentGeneration === generation.current) setStatus("error");
      }
    }, requestQuery ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      moreRequest.current?.abort();
      moreRequest.current = null;
      if (currentGeneration === generation.current) generation.current += 1;
    };
  }, [requestQuery, college, hasFilter, revision]);

  useEffect(() => {
    if (!requestQuery || college) return;
    const controller = new AbortController();
    sourceRequest.current = controller;
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: requestQuery });
        const response = await fetch(`/api/teachers/timetable?${params}`, {
          headers: { Accept: "application/json" }, signal: controller.signal,
        });
        if (!response.ok) throw new Error("teacher_timetable_search_unavailable");
        const payload = await response.json() as { items: SourceTeacher[] };
        if (!controller.signal.aborted) setSource({ items: payload.items, status: "ready" });
      } catch {
        if (!controller.signal.aborted) setSource({ items: [], status: "error" });
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (sourceRequest.current === controller) sourceRequest.current = null;
    };
  }, [requestQuery, college, sourceRevision]);

  function changeFilters(nextQuery: string, nextCollege: string) {
    if (nextQuery.normalize("NFKC").trim() !== requestQuery || nextCollege !== college) {
      generation.current += 1;
      moreRequest.current?.abort();
      moreRequest.current = null;
      setItems([]);
      setNextCursor(null);
      setMoreStatus("idle");
      setOpenSchedule(undefined);
      sourceRequest.current?.abort();
      setSourceLimit(sourcePageSize);
      setSource({
        items: [],
        status: nextQuery.normalize("NFKC").trim() && !nextCollege ? "loading" : "ready",
      });
      setStatus("loading");
    }
    setQuery(nextQuery);
    setCollege(nextCollege);
  }

  async function loadMore() {
    if (!nextCursor || status !== "ready" || moreRequest.current) return;
    const currentGeneration = generation.current;
    const controller = new AbortController();
    moreRequest.current = controller;
    setMoreStatus("loading");
    try {
      const params = new URLSearchParams({ limit: "30", after: nextCursor });
      if (requestQuery) params.set("q", requestQuery);
      if (college) params.set("college", college);
      const response = await fetch(`/api/teachers?${params}`, {
        headers: { Accept: "application/json" }, signal: controller.signal,
      });
      if (!response.ok) throw new Error("teachers_unavailable");
      const payload = await response.json() as TeacherResponse;
      if (controller.signal.aborted || currentGeneration !== generation.current) return;
      setItems((current) => {
        const knownIds = new Set(current.map((teacher) => teacher.id));
        return [...current, ...payload.items.filter((teacher) => !knownIds.has(teacher.id))];
      });
      setNextCursor(payload.nextCursor);
      setMoreStatus("idle");
    } catch {
      if (!controller.signal.aborted && currentGeneration === generation.current) setMoreStatus("error");
    } finally {
      if (moreRequest.current === controller) moreRequest.current = null;
    }
  }

  return (
    <Root className={embedded ? styles.embedded : styles.page} id={embedded ? undefined : "main-content"}>
      {!embedded && <PublicMasthead navigationLabel="教师页导航" items={[
        { href: "/?view=catalog", label: "课程" },
        { href: "/teachers", label: "教师", current: true },
        { href: "/materials", label: "资料" },
        { href: "/?view=schedule", label: "我的课表", showOnMobile: false },
      ]} />}
      <section className={embedded ? styles.embeddedSearch : styles.hero} aria-labelledby={titleId}>
        {embedded ? <h2 id={titleId} className={styles.visuallyHidden}>教师评价</h2> : <div className={styles.heroCopy}>
          <h1 id={titleId}>教师评价</h1>
          <p>点老师姓名查看课表。同名教师请核对学院。</p>
        </div>}
        <div className={styles.searchField} role="search" aria-label="全校教师搜索">
          <label htmlFor={queryId}>全校姓名搜索</label>
          <input id={queryId} value={query} maxLength={64}
            onChange={(event) => changeFilters(event.target.value, "")}
            onKeyDown={(event) => { if (event.key === "Escape") changeFilters("", ""); }}
            autoComplete="off" type="search" placeholder="输入教师姓名…" />
          {query && <button type="button" onClick={() => changeFilters("", "")} aria-label="清空教师搜索">清空</button>}
        </div>
      </section>

      {Boolean(personalContext?.teacherNames.length) && (
        <section className={styles.personalContext} aria-label="本学期教师">
          <div><span>本学期教师</span><p>来自已导入课表；同名教师请核对学院。</p></div>
          <div>{personalContext?.teacherNames.map((name) => (
            <button type="button" key={name} onClick={() => changeFilters(name, "")}>{name}</button>
          ))}</div>
        </section>
      )}

      <section className={styles.results} aria-labelledby={directoryId}>
        <header className={styles.directoryHeader}>
          <h2 id={directoryId}>{hasFilter ? collegeName || "全校搜索" : "按学院找老师"}</h2>
          {hasFilter && <button type="button" onClick={() => changeFilters("", "")}>返回学院索引</button>}
        </header>
        {collegeStatus === "loading" && <p role="status">正在读取学院…</p>}
        {collegeStatus === "error" && <div className={styles.inlineEmpty} role="alert">学院加载失败，仍可搜索全校姓名。 <button type="button" onClick={() => setRevision((value) => value + 1)}>重新读取学院</button></div>}
        {!hasFilter && collegeStatus === "ready" && (
          colleges.length ? <div className={styles.collegeList}>
            {colleges.map((item) => <button type="button" key={item.key} onClick={() => changeFilters("", item.key)}>
              <span>{item.name}</span><small>{item.teacherCount} 位教师</small><span aria-hidden="true">→</span>
            </button>)}
          </div> : <div className={styles.inlineEmpty}><p>暂无教师档案，暂时无法评价。</p></div>
        )}
        {hasFilter && <>
          <div className={styles.directoryFilter}>
            <label htmlFor={collegeId}>学院</label>
            <select id={collegeId} value={college} onChange={(event) => changeFilters(query, event.target.value)}>
              <option value="">全部学院</option>
              {college && !colleges.some((item) => item.key === college) && <option value={college}>{collegeName}</option>}
              {colleges.map((item) => <option key={item.key} value={item.key}>{item.name}（{item.teacherCount}）</option>)}
            </select>
            <p role="status">{status === "loading" ? "正在查找教师…" : status === "error" ? "读取失败" : `已显示 ${items.length} 位教师${nextCursor ? "，可继续加载" : ""}${source.items.length ? ` · ${source.items.length} 个目录姓名待核对` : ""}`}</p>
          </div>
          {status === "error" && <div className={styles.state} role="alert"><b>教师档案加载失败。</b><p>搜索词与学院已保留。</p><button type="button" onClick={() => setRevision((value) => value + 1)}>重新读取</button></div>}
          {status === "ready" && items.length === 0 && source.status === "ready" && source.items.length === 0 &&
            <p className={styles.inlineEmpty}>没有找到对应教师。试试完整姓名或切换学院。</p>}
          {items.length > 0 && <div className={styles.teacherList} aria-busy={status === "loading"}>
            {items.map((teacher) => {
              const scheduleId = `${instanceId}-schedule-${teacher.id}`;
              const open = selectedSchedule === teacher.id;
              return (
                <TeacherResult key={teacher.id} name={teacher.displayName} college={teacher.collegeName}
                  scheduleId={scheduleId} open={open} onSelect={() => setOpenSchedule(open ? null : teacher.id)}
                  review={<Link className={styles.teacherLink} href={withCourseReturn(`/teachers/${teacher.id}`, courseReturn ?? undefined)}
                    aria-label={`阅读评价，${teacher.displayName}（${teacher.collegeName}）`}>
                    <span>{teacher.reviewCount ? `${teacher.reviewCount} 条评价` : "暂无评价"}</span>
                    <span aria-hidden="true">→</span>
                  </Link>}>
                  {open && <TeacherWeekSchedule id={scheduleId} teacherId={teacher.id} name={teacher.displayName} college={teacher.collegeName} />}
                </TeacherResult>
              );
            })}
          </div>}
          {moreStatus === "error" && <p role="status">更多教师加载失败，已显示的教师仍保留。</p>}
          {nextCursor && status === "ready" && <button className={styles.loadMore} type="button" onClick={() => void loadMore()} disabled={moreStatus === "loading"}>
            {moreStatus === "loading" ? "正在继续读取" : moreStatus === "error" ? "重新读取更多教师" : "继续查看教师"}
          </button>}
          {source.status === "loading" && items.length === 0 && status === "ready" && <p role="status">正在查找公开排课…</p>}
          {source.status === "error" && (
            <p className={styles.sourceScheduleNote} role="status">公开排课搜索暂时不可用。
              <button className={styles.scheduleAction} type="button" onClick={() => {
                setSource({ items: [], status: "loading" });
                setSourceRevision((value) => value + 1);
              }}>重新查找</button>
            </p>
          )}
          {source.items.length > 0 && <section className={styles.sourceResults} aria-labelledby={`${instanceId}-source-title`}>
            <h3 id={`${instanceId}-source-title`}>公开课程与排课</h3>
            <div className={styles.teacherList}>
              {source.items.slice(0, sourceLimit).map((entry) => {
                const key = `source:${entry.key}`;
                const scheduleId = `${instanceId}-schedule-source-${encodeURIComponent(entry.key)}`;
                const open = selectedSchedule === key;
                return (
                  <TeacherResult key={key} name={entry.name} college="学院待核对" scheduleId={scheduleId}
                    open={open} onSelect={() => setOpenSchedule(open ? null : key)}>
                    {open && <TeacherWeekSchedule id={scheduleId} sourceName={entry.key} name={entry.name} />}
                  </TeacherResult>
                );
              })}
            </div>
            {source.items.length > sourceLimit && <button className={styles.loadMore} type="button"
              onClick={() => setSourceLimit((limit) => limit + sourcePageSize)}>继续查看排课记录</button>}
          </section>}
        </>}
      </section>
    </Root>
  );
}

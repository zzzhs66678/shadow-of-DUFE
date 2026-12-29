"use client";

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  clearPersonalSyncMetadata,
  loadPersonalSyncMetadata,
  matchesPersonalSyncBase,
  mergeBootstrapPersonalState,
  mergeInitialPersonalState,
  mergePersonalStateThreeWay,
  savePersonalSyncMetadata,
  schedulePersonalSync,
  synchronizePersonalState,
  normalizeAcademicTrainingPlan,
  type AcademicSnapshot,
  type AcademicTrainingPlan,
  type PersonalSyncMetadata,
  type PersonalSyncState,
} from "./personal-sync";
import { FormField } from "./FormField";
import { loadPublishedCourseCore, loadPublishedCourseFull, loadPublishedMaterials } from "./published-catalog";
import { DataFeedback } from "./DataFeedback";
import { MomoMark } from "./community/MomoMark";
import { Whiteboard } from "./whiteboard/Whiteboard";
import { useModalFocus } from "./use-modal-focus";
import { activityTimes, activityTimeLabel, activityTimesOverlap, activityStart, activityBlock, activityOccursOn, activityListOrder, clockMinutes, eventWeekDate, validEventTimes, validEventDate } from "./personal-events";
import { TeacherRecordLink } from "./TeacherRecordLink";
import { TeachingSectionLinks } from "./TeachingSectionLinks";
import { authoritativeSchedules, isSameScheduledMeeting, mergePersonalSchedules, scheduledMeetingsOverlap as schedulesOverlap } from "./schedule-reconciliation";
import { academicCourseOptions } from "./academic-course-options";
import { calendarDraftChanged } from "./calendar-draft";
import { scheduleConflictDetails } from "./schedule-conflicts";
import { summarizeAcademicChanges, type AcademicImportBaseline, type AcademicChangeSummary } from "./academic-change-summary";
import { AcademicChangeReview, ScheduleConflictReview } from "./HubChangeDetails";
import { BuildingMapButton } from "./BuildingMapButton";
import { teachingHall } from "./teaching-halls";
import scheduleStyles from "./personal-timetable.module.css";
import academicStyles from "./academic-windows.module.css";
import courseStyles from "./course-center.module.css";
import { courseWorkspaceTabs, type CourseWorkspaceTab } from "./course-workspace";
import { useCourseWorkspace } from "./use-course-workspace";
import { scoreCourseSearch } from "./course-search";
import { discoveryKeys, localHref, pushDiscovery, readDiscovery, restoreDiscoveryPosition, roomContextUrl } from "./discovery-navigation";
import homeStyles from "./home-workspace.module.css";
import legacyHomeStyles from "./home-workspace-legacy.module.css";
import classSetupStyles from "./class-setup.module.css";
import shellStyles from "./campus-shell.module.css";
import { CampusWordmark } from "./CampusWordmark";
import meStyles from "./my-page.module.css";
import { CampusAlbum } from "./CampusAlbum";
import { CompetitionsGateway } from "./competitions/CompetitionsGateway";
import { WallEntry, WallOriginRestore } from "./community/WallEntry";
import roomFilterStyles from "./room-time-filter.module.css";
import { groupRoomsByFloor, roomFloor } from "./room-floors";
import { indexRoomSchedules, roomBlockUse } from "./room-occupancy";
import RoomWeekSchedule from "./RoomWeekSchedule";
import { scheduleOccursInWeek, schoolWeek, type Term } from "./teaching-week";
import {
  anonymousPersonalScope,
  isPersonalCloudBootstrapPending,
  migrateLegacyPersonalStorage,
  readPersonalStorage,
  removePersonalStorage,
  setPersonalCloudBootstrapPending,
  userPersonalScope,
  writePersonalStorage,
  type PersonalStorageScope,
} from "./personal-storage";

type View = "home" | "catalog" | "schedule" | "rooms" | "me";
type SearchKind = "all" | "course" | "material" | "teacher" | "room";
const HallLights = lazy(() => import("./HallLights").catch(() => ({
  default: function FloorFallback({close}: {close: () => void}) {
    return <button type="button" onClick={close}>未能载入楼层图，返回教室列表</button>;
  },
})));
const WorkspaceTeachers = lazy(() => import("./teachers/TeacherExplorer").then((module) => ({ default: module.TeacherExplorer })));
const WorkspaceMaterials = lazy(() => import("./materials/MaterialsExplorer").then((module) => ({ default: module.MaterialsExplorer })));
const COURSE_CATALOG_ID = /^course-v1:[0-9a-f]{64}$/u;

type Major = { id: string; college: string; name: string; aliases: string[] };
type Course = {
  id: string;
  title: string;
  college: string;
  category: string;
  property: string;
  credits: string;
  textbook: string;
  publisher: string;
  author: string;
  terms: string[];
  teachers: string[];
  spring?: Partial<Pick<Course, "title" | "college" | "category" | "property" | "credits">>;
};
type Schedule = {
  id: string;
  sectionId?: string;
  meetingIndex?: number;
  sourceRow?: string;
  term: Term;
  courseId: string;
  courseCode?: string;
  sectionCode?: string;
  title: string;
  teacher: string;
  teachers?: string[];
  sequence?: string;
  weekday: number;
  block: number;
  periods: number[];
  weeks?: number[];
  timeText: string;
  building: string;
  room: string;
  classNames: string;
  origin?: "catalog" | "academic";
};
type SiteData = {
  catalogId: string;
  disclaimer: string;
  periods: Array<{ block: number; label: string; short: string; time: string }>;
  buildings: string[];
  colleges: Array<{ name: string; majorIds: string[] }>;
  majors: Major[];
  courses: Course[];
  majorCourses: Array<{
    majorId: string;
    year: number;
    term: Term;
    courseId: string;
  }>;
  schedules: Schedule[];
  unscheduled?: Array<Pick<Schedule, "term" | "courseId" | "teacher">>;
  quality: { roomScheduleRows: number };
};
type CourseCorePayload = {
  version: 1;
  catalogId: string;
  disclaimer: string;
  periods: SiteData["periods"];
  buildings: string[];
  colleges: SiteData["colleges"];
  majors: Major[];
  quality: SiteData["quality"];
  courseTitles: Array<[courseId: string, title: string]>;
  dictionaries: {
    teachers: string[];
    timeTexts: string[];
    venues: string[];
    rooms: string[];
  };
  schedules: Array<
    [
      id: string,
      term: 0 | 1,
      courseIndex: number,
      teacherIndex: number,
      weekday: number,
      block: number,
      weeks: number[] | null,
      timeTextIndex: number,
      venueIndex: number,
      roomIndex: number,
      meetingTitle?: string,
    ]
  >;
};

function inflateCourseCore(payload: CourseCorePayload): SiteData {
  if (payload.version !== 1) throw new Error("unsupported course core version");
  if (!COURSE_CATALOG_ID.test(payload.catalogId)) {
    throw new Error("invalid course catalog identity");
  }
  const courses = payload.courseTitles.map(([id, title]) => ({
    id,
    title,
    college: "",
    category: "",
    property: "",
    credits: "",
    textbook: "",
    publisher: "",
    author: "",
    terms: [],
    teachers: [],
  }));
  const schedules = payload.schedules.map(
    ([
      id,
      encodedTerm,
      courseIndex,
      teacherIndex,
      weekday,
      block,
      weeks,
      timeTextIndex,
      venueIndex,
      roomIndex,
      meetingTitle,
    ]): Schedule => ({
      id,
      term: encodedTerm === 0 ? "fall" : "spring",
      courseId: courses[courseIndex]?.id ?? "",
      title: meetingTitle ?? courses[courseIndex]?.title ?? "课程",
      teacher: payload.dictionaries.teachers[teacherIndex] ?? "",
      weekday,
      block,
      periods: [],
      weeks: weeks ?? [],
      timeText: payload.dictionaries.timeTexts[timeTextIndex] ?? "",
      building: payload.dictionaries.venues[venueIndex] ?? "",
      room: payload.dictionaries.rooms[roomIndex] ?? "",
      classNames: "",
    }),
  );

  return {
    catalogId: payload.catalogId,
    disclaimer: payload.disclaimer,
    periods: payload.periods,
    buildings: payload.buildings,
    colleges: payload.colleges,
    majors: payload.majors,
    courses,
    majorCourses: [],
    schedules,
    quality: payload.quality,
  };
}
type Profile = {
  entranceYear: number;
  college: string;
  majorId: string;
  className: string;
};
type Plan = { id: string; name: string; scheduleIds: string[] };
type PersonalActivity = {
  id: string;
  title: string;
  weekday: number;
  block: number;
  startTime?: string;
  endTime?: string;
  date?: string;
  repeat?: "none" | "weekly";
  location: string;
  notes: string;
  color: "red" | "blue" | "green" | "amber";
};
type Assignment = {
  id: string;
  courseId: string;
  title: string;
  dueDate: string;
  notes: string;
  completed: boolean;
};
type SavedState = {
  profile: Profile | null;
  skipped: boolean;
  plans: Plan[];
  activePlanId: string;
  activities: PersonalActivity[];
  assignments: Assignment[];
  academicSnapshots: AcademicSnapshot[];
  trainingPlan: AcademicTrainingPlan | null;
  favoriteRooms: string[];
  recentRooms: string[];
};
type AccountDevice = {
  id: string;
  label: string;
  platform: string;
  firstSeenAt: string;
  lastSeenAt: string;
  active: boolean;
  current: boolean;
};
type AccountNameChange = {
  id: string;
  userId: string;
  requestedUsername: string | null;
  requestedDisplayName: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  reason: string | null;
  createdAt: string;
  reviewedAt: string | null;
};
type AccountState = {
  status: "loading" | "anonymous" | "authenticated";
  user: {
    id: string;
    username?: string | null;
    displayName: string | null;
    accountName?: string | null;
    nameMode?: "name" | "momo";
    nameModeChangedAt?: string | null;
    nameModeAvailableAt?: string | null;
    avatarUrl: string | null;
    email?: string | null;
    emailVerified?: boolean;
    schoolAccount?: string | null;
    schoolAccountVerified?: boolean;
    createdAt?: string;
    lastLoginAt?: string | null;
    status?: string;
    role?: "user" | "moderator" | "admin";
  } | null;
  session: { expiresAt: string; deviceId: string | null } | null;
  credentialsAvailable: boolean;
  passwordResetAvailable: boolean;
  emailVerificationAvailable: boolean;
  wechatAvailable: boolean;
};
type CloudSyncStatus = "local" | "syncing" | "synced" | "conflict" | "offline";
type CalendarEditorRequest =
  | { kind: "activity"; date?: string; weekday?: number; block?: number; id?: string }
  | { kind: "assignment"; courseId?: string; id?: string };
type SearchItem = {
  key: string;
  kind: Exclude<SearchKind, "all">;
  title: string;
  meta: string;
  course?: Course;
  material?: Material;
  teacher?: string;
  room?: string;
  building?: string;
};
type Material = {
  id: string;
  courseTitle: string;
  courseIds: string[];
  teachers?: string[];
  colleges?: string[];
  terms?: string[];
  years?: number[];
  tags?: string[];
  category: string;
  name: string;
  kind: string;
  extension: string;
  sizeBytes: number;
  catalogedAt?: string;
  description?: string;
  previewable: boolean;
  previewUrl: string;
  downloadUrl: string;
};
type MaterialManifest = {
  previewLimitBytes: number;
  materials: Material[];
};
type MaterialsLoadStatus = "idle" | "loading" | "ready" | "error";

const campusLinks = {
  library:
    "https://web.traceint.com/web/index.html#/pages/index/index?r=1785318814",
  campusCard:
    "https://sso.dufe.edu.cn/app.php/open_apps/person_card/index?sessionid=",
  ginkgo: "https://ginkgostu.dufe.edu.cn/notice/system",
  ginkgoPlugin: "https://github.com/zzzhs66678/DUFE-Ginkgo-Downloader/releases/download/v0.1.0/DUFE-Ginkgo-Downloader-v0.1.0.zip",
} as const;
const weekdayLabels = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const weekdayShort = ["一", "二", "三", "四", "五", "六", "日"];
const emptySavedState: SavedState = {
  profile: null,
  skipped: false,
  plans: [{ id: "default", name: "默认课表", scheduleIds: [] }],
  activePlanId: "default",
  activities: [],
  assignments: [],
  academicSnapshots: [],
  trainingPlan: null,
  favoriteRooms: [],
  recentRooms: [],
};

function normalizeSavedState(value: unknown): SavedState {
  const parsed =
    value && typeof value === "object"
      ? (value as Partial<SavedState>)
      : {};
  const plans =
    Array.isArray(parsed.plans) && parsed.plans.length > 0
      ? parsed.plans
      : emptySavedState.plans;
  const activePlanId = plans.some((plan) => plan.id === parsed.activePlanId)
    ? parsed.activePlanId!
    : plans[0].id;

  return {
    profile: parsed.profile ?? null,
    skipped: Boolean(parsed.skipped),
    plans: plans.map((plan) => ({
      ...plan,
      scheduleIds: Array.isArray(plan.scheduleIds) ? plan.scheduleIds : [],
    })),
    activePlanId,
    activities: Array.isArray(parsed.activities) ? parsed.activities : [],
    assignments: Array.isArray(parsed.assignments) ? parsed.assignments : [],
    academicSnapshots: Array.isArray(parsed.academicSnapshots)
      ? parsed.academicSnapshots
      : [],
    trainingPlan: normalizeAcademicTrainingPlan(parsed.trainingPlan),
    favoriteRooms: Array.isArray(parsed.favoriteRooms)
      ? parsed.favoriteRooms
      : [],
    recentRooms: Array.isArray(parsed.recentRooms) ? parsed.recentRooms : [],
  };
}

function hasMeaningfulSavedState(value: SavedState) {
  return Boolean(
    value.profile ||
      value.skipped ||
      value.plans.length > 1 ||
      value.plans.some((plan) => plan.scheduleIds.length > 0) ||
      value.activities.length > 0 ||
      value.assignments.length > 0 ||
      value.academicSnapshots.length > 0 ||
      value.trainingPlan !== null ||
      value.favoriteRooms.length > 0 ||
      value.recentRooms.length > 0,
  );
}

function toPersonalSyncState(
  saved: SavedState,
  preferredTerm: Term,
): PersonalSyncState {
  return {
    ...saved,
    preferredTerm,
    theme: "system",
  };
}

function fromPersonalSyncState(state: PersonalSyncState): SavedState {
  return {
    profile: state.profile,
    skipped: state.skipped,
    plans: state.plans,
    activePlanId: state.activePlanId,
    activities: state.activities,
    assignments: state.assignments,
    academicSnapshots: state.academicSnapshots,
    trainingPlan: state.trainingPlan,
    favoriteRooms: state.favoriteRooms,
    recentRooms: state.recentRooms,
  };
}

function todayISO() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}

function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "大小未标注";
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function currentBlock() {
  const minutes = new Date().getHours() * 60 + new Date().getMinutes();
  if (minutes < 9 * 60 + 35) return 1;
  if (minutes < 11 * 60 + 30) return 2;
  if (minutes < 15 * 60 + 25) return 3;
  return 4;
}

function scheduleWeeksLabel(schedule: Schedule) {
  const weeks = [...new Set(schedule.weeks ?? [])].sort((a, b) => a - b);
  if (!weeks.length) return "周次未标注";
  const ranges: Array<[number, number]> = [];
  for (const week of weeks) {
    const last = ranges[ranges.length - 1];
    if (last && week === last[1] + 1) last[1] = week;
    else ranges.push([week, week]);
  }
  return `${ranges
    .map(([start, end]) => (start === end ? start : `${start}-${end}`))
    .join("、")}周`;
}

function schedulesFromAcademicSnapshot(
  snapshot: AcademicSnapshot | undefined,
): Schedule[] {
  if (!snapshot) return [];
  return snapshot.sections.flatMap((section) =>
    section.meetings.map((meeting, meetingIndex) => ({
      id: meeting.id,
      sectionId: section.id,
      meetingIndex,
      sourceRow: `${section.courseCode}:${section.sectionCode}`,
      term: snapshot.term,
      courseId: `academic:${section.courseCode}:${section.sectionCode}`,
      courseCode: section.courseCode,
      sectionCode: section.sectionCode,
      title: section.courseName,
      teacher: section.teachers.join(" / "),
      weekday: meeting.weekday,
      block: meeting.block,
      periods: meeting.periods,
      weeks: meeting.weeks,
      timeText: meeting.timeText,
      building: [meeting.campus, meeting.building]
        .filter(Boolean)
        .join(" · "),
      room: meeting.room,
      classNames: section.sectionCode,
      origin: "academic" as const,
    })),
  );
}

function academicMeetingCount(snapshot: AcademicSnapshot) {
  return snapshot.sections.reduce(
    (count, section) => count + section.meetings.length,
    0,
  );
}

function shanghaiClock(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    time: `${value("hour")}:${value("minute")}`,
  };
}

function upcomingAcademicExams(
  snapshot: AcademicSnapshot | undefined,
  now = new Date(),
) {
  if (snapshot?.examStatus) return [];
  const current = shanghaiClock(now);
  return [...(snapshot?.exams ?? [])]
    .filter(
      (exam) =>
        !exam.date ||
        exam.date > current.date ||
        (exam.date === current.date &&
          (!exam.endTime || exam.endTime >= current.time)),
    )
    .sort((left, right) =>
      `${left.date || "9999-12-31"}T${left.startTime || "23:59"}`.localeCompare(
        `${right.date || "9999-12-31"}T${right.startTime || "23:59"}`,
      ),
    );
}

function latestAcademicSnapshot(
  snapshots: AcademicSnapshot[],
  term: Term,
) {
  return snapshots
    .filter((snapshot) => snapshot.term === term)
    .sort(
      (left, right) =>
        right.academicYear.localeCompare(left.academicYear) ||
        Date.parse(right.importedAt) - Date.parse(left.importedAt),
    )[0];
}

function compactAcademicYear(value: string) {
  const match = value.match(/^20(\d{2})-20(\d{2})$/u);
  return match ? `${match[1]}–${match[2]}` : value;
}

function normalize(value: string) {
  return value.toLocaleLowerCase("zh-CN").replace(/[\s·•—_\-（）()]/g, "");
}

function normalizeCourseCode(value: string) {
  return value.trim().toLocaleUpperCase("zh-CN");
}

function formatPlanCredits(value: number | null) {
  if (value === null) return "学分未标注";
  return `${Number.isInteger(value) ? value : value.toFixed(1)} 学分`;
}

function splitClasses(value: string) {
  return value
    .split(/[、，,；;]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function daysUntil(date: string) {
  const today = new Date(`${todayISO()}T00:00:00`);
  const target = new Date(`${date}T00:00:00`);
  return Math.ceil((target.getTime() - today.getTime()) / 86_400_000);
}

function dateISO(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}

function dateAtOffset(offset: number) {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return date;
}

function weekdayNumber(date: Date) {
  return date.getDay() || 7;
}

function courseMark(title: string) {
  const clean = title.replace(/[（(].*?[）)]/g, "").replace(/[“”"《》]/g, "");
  return clean.slice(0, 2).toUpperCase();
}

function viewFromLocation(): View {
  if (typeof window === "undefined") return "home";
  const value = new URL(window.location.href).searchParams.get("view");
  return ["home", "catalog", "schedule", "rooms", "me"].includes(value ?? "")
    ? (value as View)
    : "home";
}

function Wordmark() {
  return (
    <div className="wordmark" aria-label="东财之影">
      <svg viewBox="0 0 72 72" role="img" aria-label="展开的书与坐标">
        <path d="M11 16c11 0 19 3 25 9v34c-6-6-14-9-25-9V16Z" />
        <path d="M61 16c-11 0-19 3-25 9v34c6-6 14-9 25-9V16Z" />
        <circle cx="54" cy="12" r="6" />
        <path
          className="mark-line"
          d="M36 25v34M18 26c6 .5 11 2 15 5M54 26c-6 .5-11 2-15 5"
        />
      </svg>
      <div>
        <strong>
          东财
          <br />
          之影
        </strong>
        <span>课表 · 教室 · 资料</span>
      </div>
    </div>
  );
}

type UiIconName = "home" | "schedule" | "rooms" | "catalog" | "search" | "user";

function UiIcon({ name }: { name: UiIconName }) {
  const paths: Record<UiIconName, React.ReactNode> = {
    home: (
      <>
        <path d="M3.5 9.5 10 4l6.5 5.5" />
        <path d="M5.5 8.5v7.5h9V8.5" />
        <path d="M8.5 16v-4h3v4" />
      </>
    ),
    schedule: (
      <>
        <rect x="3.5" y="4.5" width="13" height="12" rx="2" />
        <path d="M6.5 3v3M13.5 3v3M3.5 8h13M7.5 11h1M11.5 11h1M7.5 14h1M11.5 14h1" />
      </>
    ),
    rooms: (
      <>
        <path d="M4 17V5.5L10 3l6 2.5V17" />
        <path d="M2.5 17h15M7 7h1M12 7h1M7 10h1M12 10h1M8.5 17v-4h3v4" />
      </>
    ),
    catalog: (
      <>
        <path d="M4 4.5h5a2 2 0 0 1 2 2V17H6a2 2 0 0 1-2-2Z" />
        <path d="M16 4.5h-3a2 2 0 0 0-2 2V17h3a2 2 0 0 0 2-2Z" />
      </>
    ),
    search: (
      <>
        <circle cx="9" cy="9" r="5" />
        <path d="m13 13 4 4" />
      </>
    ),
    user: (
      <>
        <circle cx="10" cy="7" r="3" />
        <path d="M4.5 17c.6-3 2.4-4.5 5.5-4.5s4.9 1.5 5.5 4.5" />
      </>
    ),
  };

  return (
    <svg
      className="ui-icon"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}

function CampusTimeMark() {
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const dayProgress = Math.max(0, Math.min(1, (minutes - 360) / 960));
  const displayTime = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);

  return (
    <aside
      className="campus-time-mark"
      style={
        {
          "--day-progress": dayProgress,
          "--sun-x": `${4 + dayProgress * 92}%`,
        } as CSSProperties
      }
      aria-label={`校园时间 ${displayTime}`}
    >
      <div className="time-mark-head">
        <span>校园时间</span>
        <time dateTime={now.toISOString()}>{displayTime}</time>
      </div>
      <div className="time-mark-track" aria-hidden="true">
        <i />
      </div>
    </aside>
  );
}

function CampusAlmanac() {
  return <CampusAlbum />;
}

function KnowledgeTribute() {
  return (
    <section className="knowledge-tribute" aria-label="致敬知识分享">
      <figure className="tribute-photo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/alexandra-elbakyan.jpg"
          alt="Alexandra Elbakyan 在 2010 年 Humanity+ 峰会上"
          width="500"
          height="669"
          loading="lazy"
          decoding="async"
        />
        <figcaption>
          Apneet Jolly ·{" "}
          <a
            href="https://commons.wikimedia.org/wiki/File:Alexandra_Elbakyan_(cropped).jpg"
            target="_blank"
            rel="noreferrer"
          >
            CC BY 2.0
          </a>
        </figcaption>
      </figure>
      <div className="tribute-copy">
        <span>致敬 · Alexandra Elbakyan</span>
        <h2>希望每个人都能更容易地接近知识。</h2>
        <p>
          Sci-Hub 创办者。本站只收录可合法分享或已获授权的资料。
        </p>
      </div>
      <details className={meStyles.tributeLinks}>
        <summary>了解更多 <span aria-hidden="true">›</span></summary>
        <nav aria-label="了解 Alexandra Elbakyan">
          <a
            className="scihub-link"
            href="https://sci-hub.ru/"
            target="_blank"
            rel="noreferrer nofollow"
          >
            Sci-Hub ↗
          </a>
          <a
            href="https://www.nature.com/articles/540507a"
            target="_blank"
            rel="noreferrer"
          >
            Nature · 2016 年度人物 ↗
          </a>
          <a
            href="https://www.eff.org/deeplinks/2023/09/eff-award-winner-alexandra-asanova-elbakyan"
            target="_blank"
            rel="noreferrer"
          >
            EFF · 科学知识获取奖 ↗
          </a>
          <a
            href="https://elifesciences.org/articles/32822"
            target="_blank"
            rel="noreferrer"
          >
            eLife · 学术获取研究 ↗
          </a>
        </nav>
      </details>
    </section>
  );
}

function CreatorsCorner({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const dialogRef = useModalFocus<HTMLElement>(open, onClose);

  if (!open) return null;

  return (
    <div
      className="creators-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="creators-darkroom"
        role="dialog"
        aria-modal="true"
        aria-label="幕后"
      >
        <button
          className="creators-close"
          onClick={onClose}
          aria-label="关闭幕后"
        >
          <span aria-hidden="true">×</span>
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="creators-window"
          src="/images/backstage-night.jpg"
          alt="夜班车上，女孩托着脸望向窗外"
          width="1254"
          height="1254"
        />
        <div className="creators-dialogue">
          <p>“言之有理。<span>那首叫《青春无悔》的是谁唱的？”</span></p>
          <p>“老狼和叶蓓，高晓松的词曲。”</p>
          <p>“唱给我听一听好吗？”</p>
          <p>“嗯，现在车上有些人在休息，不太好吧，我把歌词给你看，呶，在这儿。”</p>
          <span className="creators-signature">zzz</span>
        </div>
      </section>
    </div>
  );
}

export function DufeHubV2() {
  const [data, setData] = useState<SiteData | null>(null);
  const [dataError, setDataError] = useState(false);
  useEffect(() => {
    let live = true;
    loadPublishedCourseCore<CourseCorePayload>()
      .then((payload) => live && setData(inflateCourseCore(payload)))
      .catch(() => live && setDataError(true));
    return () => {
      live = false;
    };
  }, []);
  if (dataError) {
    return (
      <main className="data-loading data-error" role="alert">
        <Wordmark />
        <div>
          <strong>课程数据没有加载成功</strong>
          <p>检查网络连接后重新加载页面。</p>
          <button onClick={() => window.location.reload()}>重新加载</button>
        </div>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="data-loading" aria-live="polite">
        <Wordmark />
        <div>
          <span>正在加载课程数据</span>
          <i />
        </div>
      </main>
    );
  }
  return <HubApp data={data} />;
}

type FullDataStatus = "idle" | "loading" | "ready" | "error";

function meetingTeachers(meeting: Schedule) {
  return meeting.teachers ?? (meeting.teacher ? [meeting.teacher] : []);
}

function coursesForTerm(catalog: SiteData, term: Term) {
  const names = new Map<string, Set<string>>();
  function record(courseId: string, teacher: string) {
    const teachers = names.get(courseId) ?? new Set<string>();
    teachers.add(teacher);
    names.set(courseId, teachers);
  }
  for (const meeting of catalog.schedules) {
    if (meeting.term !== term) continue;
    for (const teacher of meetingTeachers(meeting)) record(meeting.courseId, teacher);
  }
  for (const row of catalog.unscheduled ?? []) {
    if (row.term === term) record(row.courseId, row.teacher);
  }
  return catalog.courses.map((course) => ({
    ...course,
    ...(term === "spring" ? { ...course.spring, textbook: "", author: "", publisher: "" } : {}),
    teachers: [...(names.get(course.id) ?? [])],
  }));
}

function HubApp({ data: initialData }: { data: SiteData }) {
  const [catalog, setData] = useState(initialData);
  const [fullDataStatus, setFullDataStatus] =
    useState<FullDataStatus>("idle");
  const fullDataRequestRef = useRef<Promise<void> | null>(null);
  const [view, setView] = useState<View>("home");
  const [term, setTerm] = useState<Term>("fall");
  const data = useMemo(() => ({
    ...catalog,
    courses: coursesForTerm(catalog, term),
  }), [catalog, term]);
  const [previewScope, setPreviewScope] = useState("");
  const [saved, setSaved] = useState<SavedState>(emptySavedState);
  const [hydrated, setHydrated] = useState(false);
  const [personalReadStatus, setPersonalReadStatus] = useState<"loading" | "ready" | "error">("loading");
  const [personalCacheOwner, setPersonalCacheOwner] = useState("");
  const [personalScope, setPersonalScope] =
    useState<PersonalStorageScope>(anonymousPersonalScope);
  const [anonymousImportAvailable, setAnonymousImportAvailable] =
    useState(false);
  const [cloudUserId, setCloudUserId] = useState("");
  const [cloudSyncReady, setCloudSyncReady] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] =
    useState<CloudSyncStatus>("local");
  const [cloudSyncedAt, setCloudSyncedAt] = useState("");
  const [account, setAccount] = useState<AccountState>({
    status: "loading",
    user: null,
    session: null,
    credentialsAvailable: true,
    passwordResetAvailable: false,
    emailVerificationAvailable: false,
    wechatAvailable: false,
  });
  const [authRevision, setAuthRevision] = useState(0);
  useEffect(() => {
    window.dispatchEvent(new Event("dufesh:auth-changed"));
  }, [account.status, account.user?.id]);
  const [accountDevices, setAccountDevices] = useState<AccountDevice[]>([]);
  const [onboarding, setOnboarding] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [creatorsOpen, setCreatorsOpen] = useState(false);
  const personalOwner = `${personalScope.kind === "user" ? personalScope.userId : "anonymous"}:${account.user?.id ?? "anonymous"}`;
  const personalOwnerRef = useRef(personalOwner);
  const [academicImportOwner, setAcademicImportOwner] = useState("");
  const academicImportOpen = academicImportOwner === personalOwner;
  const setAcademicImportOpen = (open: boolean) => setAcademicImportOwner(open ? personalOwner : "");
  const [academicUpdates, setAcademicUpdates] = useState<{
    owner: string; schoolAccount: string; baselines: Record<string, AcademicImportBaseline>;
    summary: AcademicChangeSummary | null;
  } | null>(null);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [materialsStatus, setMaterialsStatus] =
    useState<MaterialsLoadStatus>("idle");
  const [query, setQuery] = useState("");
  const [searchKind, setSearchKind] = useState<SearchKind>("all");
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
  const [selectedMeetingId, setSelectedMeetingId] = useState("");
  const [college, setCollege] = useState("");
  const [majorId, setMajorId] = useState("");
  const [year, setYear] = useState(0);
  const [building, setBuilding] = useState(data.buildings[0]);
  const [date, setDate] = useState(todayISO);
  const [block, setBlock] = useState(currentBlock);
  const [selectedRoom, setSelectedRoom] = useState("");
  const [roomFloorChoice, setRoomFloorChoice] = useState("");
  const [coursePoolQuery, setCoursePoolQuery] = useState("");
  const [calendarSession, setCalendarSession] =
    useState<{ owner: string; request: CalendarEditorRequest } | null>(null);
  const calendarEditor = calendarSession?.owner === personalOwner ? calendarSession.request : null;
  const setCalendarEditor = (request: CalendarEditorRequest | null) =>
    setCalendarSession(request ? { owner: personalOwner, request } : null);
  const savedRef = useRef(saved);
  const termRef = useRef(term);
  const syncQueueRef = useRef<Promise<void>>(Promise.resolve());
  // A different tab can advance localStorage before this tab has seen its data.
  // Merge against the snapshot actually applied to this workspace.
  const syncBaseRef = useRef<PersonalSyncMetadata | null>(null);
  const personalSyncEpoch = useRef(0);
  const personalSyncControllers = useRef(new Set<AbortController>());
  const invalidatePersonalRequests = useCallback(() => {
    personalSyncEpoch.current += 1;
    syncBaseRef.current = null;
    personalSyncControllers.current.forEach((controller) => controller.abort());
    personalSyncControllers.current.clear();
  }, []);
  const materialsRequestRef = useRef<Promise<void> | null>(null);
  const [addFeedback, setAddFeedback] = useState("");

  useEffect(() => {
    personalOwnerRef.current = personalOwner;
    // Hidden immediately by the owner guards above; discard rather than resurrect
    // a previous account's open editor/summary if this account switches back later.
    queueMicrotask(() => {
      setCalendarSession((current) => current?.owner === personalOwner ? current : null);
      setAcademicUpdates((current) => current?.owner === personalOwner ? current : null);
      setAcademicImportOwner((current) => current === personalOwner ? current : "");
      setOnboarding(false);
    });
  }, [personalOwner]);

  const loadFullData = useCallback(() => {
    if (fullDataRequestRef.current) return fullDataRequestRef.current;
    setFullDataStatus("loading");
    const request = loadPublishedCourseFull<SiteData>(initialData.catalogId)
      .then((payload) => {
        if (
          !COURSE_CATALOG_ID.test(payload.catalogId) ||
          payload.catalogId !== initialData.catalogId
        ) {
          throw new Error("course catalog identity mismatch");
        }
        setData(payload);
        setSelectedCourse((current) =>
          current
            ? payload.courses.find((course) => course.id === current.id) ??
              current
            : null,
        );
        setFullDataStatus("ready");
      })
      .catch(() => {
        setFullDataStatus("error");
        fullDataRequestRef.current = null;
      });
    fullDataRequestRef.current = request;
    return request;
  }, [initialData.catalogId]);

  const loadMaterials = useCallback(() => {
    if (materialsRequestRef.current) return materialsRequestRef.current;
    setMaterialsStatus("loading");
    const request = loadPublishedMaterials<MaterialManifest>()
      .then((payload) => {
        setMaterials(payload.materials);
        setMaterialsStatus("ready");
      })
      .catch(() => {
        setMaterials([]);
        setMaterialsStatus("error");
        materialsRequestRef.current = null;
      });
    materialsRequestRef.current = request;
    return request;
  }, []);

  useEffect(() => {
    if (commandOpen || selectedCourse) {
      void loadMaterials();
      void loadFullData();
    }
  }, [commandOpen, loadFullData, loadMaterials, selectedCourse]);

  const courses = useMemo(
    () => new Map(data.courses.map((item) => [item.id, item])),
    [data.courses],
  );
  const schedules = useMemo(
    () => new Map(data.schedules.map((item) => [item.id, item])),
    [data.schedules],
  );
  const majors = useMemo(
    () => new Map(data.majors.map((item) => [item.id, item])),
    [data.majors],
  );
  const activePlan =
    saved.plans.find((plan) => plan.id === saved.activePlanId) ??
    saved.plans[0];
  const manualSchedules = useMemo(
    () =>
      (activePlan?.scheduleIds ?? [])
        .map((id) => schedules.get(id))
        .filter((item): item is Schedule => Boolean(item) && item?.term === term),
    [activePlan, schedules, term],
  );
  const academicSnapshot = useMemo(
    () => latestAcademicSnapshot(saved.academicSnapshots, term),
    [saved.academicSnapshots, term],
  );
  const fallAcademicSnapshot = useMemo(
    () => latestAcademicSnapshot(saved.academicSnapshots, "fall"),
    [saved.academicSnapshots],
  );
  const springAcademicSnapshot = useMemo(
    () => latestAcademicSnapshot(saved.academicSnapshots, "spring"),
    [saved.academicSnapshots],
  );
  const officialSchedules = useMemo(
    () => academicSnapshot ? schedulesFromAcademicSnapshot(academicSnapshot) : undefined,
    [academicSnapshot],
  );
  const activeSchedules = useMemo(
    () => authoritativeSchedules(officialSchedules, manualSchedules),
    [officialSchedules, manualSchedules],
  );
  const planningSchedules = useMemo(
    () => mergePersonalSchedules(officialSchedules ?? [], manualSchedules),
    [officialSchedules, manualSchedules],
  );
  const scheduleScope = `${personalScope.kind === "user" ? personalScope.userId : "anonymous"}:${term}:${academicSnapshot?.importedAt ?? "manual"}`;
  const showPlanning = !academicSnapshot || previewScope === scheduleScope;
  function setShowPlanning(value: boolean) {
    setPreviewScope(value ? scheduleScope : "");
  }
  const upcomingExams = useMemo(
    () => upcomingAcademicExams(academicSnapshot),
    [academicSnapshot],
  );

  function applyAcademicImport(result: {
    snapshot: AcademicSnapshot;
    trainingPlan: AcademicTrainingPlan | null;
    schoolAccount: string;
    warning?: AcademicImportWarning;
    warnings?: AcademicImportWarning[];
  }) {
    if (personalOwnerRef.current !== personalOwner) return;
    const { snapshot, trainingPlan, warning } = result;
    const importWarnings = [...new Set([
      ...(result.warnings ?? []),
      ...(warning ? [warning] : []),
    ])];
    setAcademicUpdates((current) => {
      const sameAccount = current?.owner === personalOwner && current.schoolAccount === result.schoolAccount;
      const baselines = sameAccount ? current.baselines : {};
      const key = JSON.stringify([snapshot.id, snapshot.academicYear, snapshot.term]);
      const baseline: AcademicImportBaseline = { owner: personalOwner, schoolAccount: result.schoolAccount,
        snapshot, trainingPlan, warnings: importWarnings };
      const summary = summarizeAcademicChanges(baselines[key] ?? null, baseline);
      return { owner: personalOwner, schoolAccount: result.schoolAccount, baselines: { ...baselines, [key]: baseline },
        summary: summary?.changes.length ? summary : sameAccount ? current.summary : null };
    });
    const previousSnapshot = saved.academicSnapshots.find(
      (item) => item.id === snapshot.id,
    );
    const effectiveSnapshot =
      snapshot.examStatus === "unavailable" &&
      previousSnapshot &&
      previousSnapshot.exams.length > 0
        ? {
            ...snapshot,
            exams: previousSnapshot.exams,
            examStatus: "stale" as const,
          }
        : snapshot;
    setSaved((state) => ({
      ...state,
      academicSnapshots: [
        ...state.academicSnapshots.filter((item) => item.id !== effectiveSnapshot.id),
        effectiveSnapshot,
      ]
        .sort((left, right) =>
          left.academicYear.localeCompare(right.academicYear),
        )
        .slice(-12),
      trainingPlan: trainingPlan ?? state.trainingPlan,
    }));
    setTerm(effectiveSnapshot.term);
    setPreviewScope("");
    setAcademicImportOpen(false);
    const details = [`${effectiveSnapshot.sections.length} 门课`];
    details.push(
      importWarnings.some((item) => item.startsWith("academic_exam_"))
        ? effectiveSnapshot.examStatus === "stale"
          ? "考试沿用上次数据"
          : "考试安排未同步"
        : `${effectiveSnapshot.exams.length} 项考试`,
    );
    if (trainingPlan) details.push(`培养方案 ${trainingPlan.courses.length} 门课程`);
    if (importWarnings.includes("academic_plan_not_found")) {
      details.push("当前账号没有可读取的培养方案");
    } else if (importWarnings.includes("academic_plan_format_changed")) {
      details.push("培养方案本次未更新");
    } else if (importWarnings.includes("academic_plan_unavailable")) {
      details.push("培养方案暂时未同步");
    }
    setAddFeedback(
      `${effectiveSnapshot.academicYear} ${effectiveSnapshot.termLabel}：${details.join("、")}`,
    );
    window.setTimeout(() => setAddFeedback(""), 4_500);
  }

  useEffect(() => {
    migrateLegacyPersonalStorage(localStorage);
    const restored = normalizeSavedState(
      readPersonalStorage(localStorage, anonymousPersonalScope),
    );
    queueMicrotask(() => {
      setPersonalScope(anonymousPersonalScope);
      setSaved(restored);
      savedRef.current = restored;
      setHydrated(true);
    });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const pending = personalScope.kind === "user" && personalCacheOwner !== personalScope.userId;
    if (pending && !hasMeaningfulSavedState(saved)) return;
    if (pending) setPersonalCloudBootstrapPending(localStorage, personalScope, true);
    writePersonalStorage(localStorage, personalScope, saved);
    if (!pending) setPersonalCloudBootstrapPending(localStorage, personalScope, false);
  }, [hydrated, personalScope, personalCacheOwner, saved]);

  useEffect(() => {
    savedRef.current = saved;
    termRef.current = term;
  }, [saved, term]);

  useEffect(() => {
    if (!hydrated) return;
    invalidatePersonalRequests();
    const controller = new AbortController();
    const epoch = personalSyncEpoch.current;
    const isCurrent = () => !controller.signal.aborted && personalSyncEpoch.current === epoch;
    const controllers = personalSyncControllers.current;
    controllers.add(controller);
    queueMicrotask(() => {
      if (!isCurrent()) return;
      setPersonalReadStatus("loading");
      setPersonalCacheOwner("");
      setCloudSyncReady(false);
    });

    void (async () => {
      try {
        const response = await fetch("/api/auth/session", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("session_status_unavailable");
        const session = (await response.json()) as {
          authenticated: boolean;
          user: {
            id: string;
            username?: string | null;
            displayName: string | null;
            avatarUrl: string | null;
            email?: string | null;
            emailVerified?: boolean;
            schoolAccount?: string | null;
            schoolAccountVerified?: boolean;
            createdAt?: string;
            lastLoginAt?: string | null;
            status?: string;
            role?: "user" | "moderator" | "admin";
          } | null;
          session?: { expiresAt: string; deviceId: string | null };
          login?: {
            credentialsAvailable?: boolean;
            passwordResetAvailable?: boolean;
            emailVerificationAvailable?: boolean;
            wechatAvailable?: boolean;
          };
        };
        if (!isCurrent()) return;
        if (!session.authenticated || !session.user?.id) {
          setPersonalReadStatus("ready");
          setCloudUserId("");
          setCloudSyncReady(false);
          setCloudSyncStatus("local");
          setCloudSyncedAt("");
          setAccountDevices([]);
          setAnonymousImportAvailable(false);
          setAccount({
            status: "anonymous",
            user: null,
            session: null,
            credentialsAvailable:
              session.login?.credentialsAvailable ?? false,
            passwordResetAvailable:
              session.login?.passwordResetAvailable ?? false,
            emailVerificationAvailable:
              session.login?.emailVerificationAvailable ?? false,
            wechatAvailable: session.login?.wechatAvailable ?? false,
          });
          return;
        }

        const userId = session.user.id;
        const userScope = userPersonalScope(userId);
        const rawAccountState = readPersonalStorage(localStorage, userScope);
        const completeAccountCache = rawAccountState !== null && !isPersonalCloudBootstrapPending(localStorage, userScope);
        const localAccountState = normalizeSavedState(rawAccountState);
        setPersonalCacheOwner(completeAccountCache ? userId : "");
        const anonymousState = normalizeSavedState(
          readPersonalStorage(localStorage, anonymousPersonalScope),
        );
        const canImportAnonymous = hasMeaningfulSavedState(anonymousState);
        const localAtStart = toPersonalSyncState(
          localAccountState,
          termRef.current,
        );
        setPersonalScope(userScope);
        setSaved(localAccountState);
        savedRef.current = localAccountState;
        setOnboarding(false);
        setAnonymousImportAvailable(canImportAnonymous);
        setCloudUserId(userId);
        setCloudSyncStatus("syncing");
        setAccount({
          status: "authenticated",
          user: session.user,
          session: session.session ?? null,
          credentialsAvailable:
            session.login?.credentialsAvailable ?? false,
          passwordResetAvailable:
            session.login?.passwordResetAvailable ?? false,
          emailVerificationAvailable:
            session.login?.emailVerificationAvailable ?? false,
          wechatAvailable: session.login?.wechatAvailable ?? false,
        });
        const devicesResponse = await fetch("/api/auth/devices", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (devicesResponse.ok) {
          const devicePayload = (await devicesResponse.json()) as {
            devices: AccountDevice[];
          };
          if (!isCurrent()) return;
          setAccountDevices(devicePayload.devices);
        }
        if (!isCurrent()) return;
        const result = await synchronizePersonalState({
          userId,
          localState: localAtStart,
          localStatePresent: completeAccountCache,
          priorMetadata: loadPersonalSyncMetadata(userId),
          signal: controller.signal,
        });
        if (!isCurrent()) return;
        if (!result) {
          setCloudSyncStatus("offline");
          setPersonalReadStatus("error");
          return;
        }
        const liveState = toPersonalSyncState(savedRef.current, termRef.current);
        const restored = completeAccountCache
          ? mergePersonalStateThreeWay(localAtStart, liveState, result.state)
          : { state: mergeBootstrapPersonalState(liveState, result.state), conflicts: [] };
        const pendingConflicts = [...result.metadata.pendingConflicts, ...restored.conflicts];
        const syncBase = { ...result.metadata, pendingConflicts };
        savePersonalSyncMetadata(syncBase);
        syncBaseRef.current = syncBase;
        setCloudSyncedAt(result.metadata.syncedAt);
        setCloudSyncStatus(pendingConflicts.length ? "conflict" : "synced");
        if (!pendingConflicts.length) {
          const restoredSaved = fromPersonalSyncState(restored.state);
          savedRef.current = restoredSaved;
          setSaved(restoredSaved);
          setTerm(restored.state.preferredTerm);
        }
        setCloudSyncReady(true);
        setPersonalCacheOwner(userId);
        setPersonalReadStatus("ready");
      } catch (error) {
        if (isCurrent() && (error as { name?: string }).name !== "AbortError") {
          setCloudSyncStatus("offline");
          setPersonalReadStatus("error");
          setAccount((current) =>
            current.status === "loading"
              ? {
                  status: "anonymous",
                  user: null,
                  session: null,
                  credentialsAvailable: true,
                  passwordResetAvailable: false,
                  emailVerificationAvailable: false,
                  wechatAvailable: false,
                }
              : current,
          );
          console.warn("个人数据暂未同步，将保留本机数据。");
        }
      }
    })();

    return () => {
      controller.abort();
      controllers.delete(controller);
    };
  }, [authRevision, hydrated, invalidatePersonalRequests]);

  useEffect(() => {
    if (!hydrated || !cloudSyncReady || !cloudUserId) return;
    const metadata = syncBaseRef.current;
    if (metadata?.userId !== cloudUserId || metadata.pendingConflicts.length) return;
    const pendingEdit = !matchesPersonalSyncBase(toPersonalSyncState(saved, term), metadata.baseState);
    const controller = new AbortController();
    const epoch = personalSyncEpoch.current;
    const isCurrent = () => !controller.signal.aborted && personalSyncEpoch.current === epoch;
    const controllers = personalSyncControllers.current;
    controllers.add(controller);

    schedulePersonalSync(controller.signal, pendingEdit, () => {
      const localAtStart = toPersonalSyncState(
        savedRef.current,
        termRef.current,
      );
      syncQueueRef.current = syncQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          if (!isCurrent()) return;
          if (pendingEdit) setCloudSyncStatus("syncing");
          const result = await synchronizePersonalState({
            userId: cloudUserId,
            localState: localAtStart,
            priorMetadata: syncBaseRef.current,
            signal: controller.signal,
          });
          if (!isCurrent()) return;
          if (!result) {
            controller.abort();
            setCloudSyncReady(false);
            setCloudSyncStatus("offline");
            return;
          }
          if (result.status !== "unchanged" || result.metadata.revision !== syncBaseRef.current?.revision) {
            savePersonalSyncMetadata(result.metadata);
          }
          syncBaseRef.current = result.metadata;
          setCloudSyncedAt(result.metadata.syncedAt);
          setCloudSyncStatus(
            result.status === "conflict" ? "conflict" : "synced",
          );
          if (result.status === "conflict") {
            controller.abort();
            return;
          }
          if (
            result.status !== "unchanged" &&
            JSON.stringify(
              toPersonalSyncState(savedRef.current, termRef.current),
            ) === JSON.stringify(localAtStart)
          ) {
            setSaved(fromPersonalSyncState(result.state));
            setTerm(result.state.preferredTerm);
          }
        });
      return syncQueueRef.current;
    }, () => {
      if (isCurrent()) setCloudSyncStatus("offline");
    });

    return () => {
      controller.abort();
      controllers.delete(controller);
    };
  }, [cloudSyncReady, cloudUserId, hydrated, saved, term]);

  useEffect(() => {
    document.documentElement.dataset.term = term;
  }, [term]);

  useEffect(() => {
    const syncView = () => {
      setView(viewFromLocation());
      const state = readDiscovery(window.location.search);
      setSelectedRoom(state.room);
      setSelectedCourse(catalog.courses.find((item) => item.id === state.course) ?? null);
      setSelectedMeetingId(state.meeting);
      if (state.building && data.buildings.includes(state.building)) setBuilding(state.building);
      if (state.date && validEventDate(state.date)) setDate(state.date);
      if (state.block) setBlock(state.block);
      setRoomFloorChoice(state.floor);
      const selected = schedules.get(state.meeting);
      const courseTerm = new URLSearchParams(window.location.search).get("course-term");
      if (selected && selected.courseId === state.course) setTerm(selected.term);
      else if (state.room) setTerm(state.term);
      else if (state.course && (courseTerm === "spring" || courseTerm === "fall")) setTerm(courseTerm);
    };
    const restore = () => { syncView(); restoreDiscoveryPosition(); };
    syncView();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [catalog.courses, data.buildings, schedules]);

  const closeCourse = useCallback(() => {
    if (window.history.state?.hubLayer === "course" && window.history.state?.hubParent) {
      window.history.back();
    } else {
      const url = new URL(window.location.href);
      url.searchParams.delete("course");
      url.searchParams.delete("course-term");
      url.searchParams.delete("meeting");
      window.history.replaceState(window.history.state, "", localHref(url));
      setSelectedCourse(null);
      setSelectedMeetingId("");
    }
  }, []);

  useEffect(() => {
    if (view === "catalog" || view === "schedule" || view === "rooms") {
      void loadFullData();
    }
  }, [loadFullData, view]);

  useEffect(() => {
    if (onboarding) void loadFullData();
  }, [loadFullData, onboarding]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        setCommandOpen(true);
      }
      if (event.key === "Escape" && !event.defaultPrevented) {
        setCommandOpen(false);
        if (new URLSearchParams(window.location.search).has("course")) closeCourse();
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [closeCourse]);

  const searchItems = useMemo(() => {
    const needle = normalize(query);
    if (!needle) return [] as SearchItem[];
    const items: Array<SearchItem & { score: number }> = [];
    for (const material of materials) {
      const title = normalize(material.name);
      const courseTitle = normalize(material.courseTitle);
      const haystack = normalize(
        [
          material.name,
          material.courseTitle,
          ...material.courseIds,
          ...(material.teachers ?? []),
          ...(material.tags ?? []),
          material.kind,
          material.extension,
        ].join(" "),
      );
      if (!haystack.includes(needle)) continue;
      items.push({
        key: `material-${material.id}`,
        kind: "material",
        title: material.name,
        meta: `${material.courseTitle} · ${material.kind} · ${formatFileSize(material.sizeBytes)}`,
        material,
        score:
          title === needle
            ? 0
            : title.includes(needle)
              ? 1
              : courseTitle === needle
                ? 2
                : 3,
      });
    }
    for (const course of data.courses) {
      const relevance = scoreCourseSearch(course, query);
      if (relevance < 0) continue;
      const score = (1000 - relevance) / 250;
      items.push({
        key: `course-${course.id}`,
        kind: "course",
        title: course.title,
        meta: `${course.id} · ${course.teachers.slice(0, 2).join(" / ") || course.college}`,
        course,
        score,
      });
    }
    const teacherSet = new Set<string>();
    const roomSet = new Set<string>();
    for (const schedule of data.schedules) {
      for (const teacher of meetingTeachers(schedule)) {
        if (!normalize(teacher).includes(needle) || teacherSet.has(teacher)) continue;
        teacherSet.add(teacher);
        items.push({
          key: `teacher-${teacher}`,
          kind: "teacher",
          title: teacher,
          meta: "查看教师档案、教学班与评价",
          teacher,
          score: normalize(teacher) === needle ? 0 : 2,
        });
      }
      const fullRoom = `${schedule.building}${schedule.room}`;
      if (normalize(fullRoom).includes(needle) && !roomSet.has(fullRoom)) {
        roomSet.add(fullRoom);
        items.push({
          key: `room-${fullRoom}`,
          kind: "room",
          title: fullRoom,
          meta: "查看今天哪些时段有课",
          room: schedule.room,
          building: schedule.building,
          score: 2,
        });
      }
    }
    return items
      .filter((item) => searchKind === "all" || item.kind === searchKind)
      .sort(
        (a, b) => a.score - b.score || a.title.localeCompare(b.title, "zh-CN"),
      )
      .slice(0, 18);
  }, [data.courses, data.schedules, materials, query, searchKind]);

  const currentWeek = schoolWeek(new Date(), term);
  const nowWeekday = new Date().getDay() || 7;
  const nowBlock = currentBlock();
  const nextClass = activeSchedules
    .filter(
      (item) =>
        item.term === term &&
        currentWeek.state === "active" &&
        scheduleOccursInWeek(item, currentWeek.week) &&
        (item.weekday > nowWeekday ||
          (item.weekday === nowWeekday && item.block >= nowBlock)),
    )
    .sort((a, b) => a.weekday - b.weekday || a.block - b.block)[0];

  function go(next: View) {
    setSelectedRoom("");
    setSelectedCourse(null);
    setSelectedMeetingId("");
    setView(next);
    const url = new URL(window.location.href);
    discoveryKeys.forEach((key) => url.searchParams.delete(key));
    if (next === "home") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    window.history.pushState({ view: next }, "", `${url.pathname}${url.search}${url.hash}`);
    window.scrollTo({
      top: 0,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  }

  function openCourse(course: Course, meetingId = "") {
    const url = new URL(window.location.href);
    url.searchParams.set("course", course.id);
    url.searchParams.set("course-term", term);
    if (meetingId) url.searchParams.set("meeting", meetingId);
    else url.searchParams.delete("meeting");
    pushDiscovery(url, "course");
    setSelectedMeetingId(meetingId);
    setSelectedCourse(course);
  }

  function changeRoom(key: string, destination?: { building: string; floor: string }) {
    if (!key && window.history.state?.hubLayer === "room" && window.history.state?.hubParent) {
      window.history.back();
      return;
    }
    const parent = roomContextUrl(window.location.href, {
      building: destination?.building ?? building, date, block,
      floor: destination?.floor ?? roomFloorChoice, term,
    });
    window.history.replaceState(window.history.state, "", localHref(parent));
    const url = new URL(parent);
    url.searchParams.delete("course");
    url.searchParams.delete("meeting");
    if (key) {
      url.searchParams.set("view", "rooms");
      url.searchParams.set("room", key);
      url.searchParams.set("room-building", key.split("|")[0]);
      url.searchParams.set("room-floor", roomFloor(key.split("|")[1]));
      pushDiscovery(url, "room");
    } else {
      url.searchParams.delete("room");
      window.history.replaceState({}, "", localHref(url));
    }
    setSelectedRoom(key);
  }

  function updateActivePlan(transform: (ids: string[]) => string[]) {
    setSaved((state) => ({
      ...state,
      plans: state.plans.map((plan) =>
        plan.id === state.activePlanId
          ? { ...plan, scheduleIds: transform(plan.scheduleIds) }
          : plan,
      ),
    }));
  }

  function addSchedules(ids: string[], label?: string) {
    const existing = new Set(activePlan?.scheduleIds ?? []);
    const uniqueIds = [...new Set(ids)];
    const additions = uniqueIds.filter((id) => {
      const candidate = schedules.get(id);
      return candidate && !existing.has(id) && !planningSchedules.some(
        (active) => isSameScheduledMeeting(candidate, active),
      );
    });
    if (additions.length) {
      updateActivePlan((current) => [...current, ...additions]);
      setShowPlanning(true);
    }
    const schedule = schedules.get(uniqueIds[0]);
    const title = label || schedule?.title || "课程";
    setAddFeedback(
      additions.length
        ? `${title}的 ${additions.length} 个时段已加入${academicSnapshot ? "选课方案" : "课表"}`
        : `${title} 已在${academicSnapshot ? "教务课表或选课方案" : "课表"}中`,
    );
    window.setTimeout(() => setAddFeedback(""), additions.length ? 1700 : 1300);
    if (additions.length && "vibrate" in navigator) navigator.vibrate(28);
  }

  function addSchedule(id: string) {
    addSchedules([id]);
  }

  function openSearch(kind: SearchKind = "all", searchQuery?: string) {
    setSearchKind(kind);
    if (searchQuery !== undefined) setQuery(searchQuery.trim());
    setCommandOpen(true);
  }

  function openOnboarding() {
    setOnboarding(true);
    void loadFullData();
  }

  function selectSearchItem(item: SearchItem) {
    setCommandOpen(false);
    if (item.material) {
      window.location.assign(`/materials/${encodeURIComponent(item.material.id)}`);
      return;
    }
    if (item.course) {
      openCourse(item.course);
      return;
    }
    if (item.teacher) {
      window.location.assign(`/teachers?q=${encodeURIComponent(item.teacher)}`);
      return;
    }
    if (item.room && item.building) {
      go("rooms");
      setBuilding(item.building);
      const floor = roomFloor(item.room);
      setRoomFloorChoice(floor);
      changeRoom(`${item.building}|${item.room}`, { building: item.building, floor });
    }
  }

  const nav: Array<{ id: View; label: string; icon: UiIconName }> = [
    { id: "schedule", label: "我的课表", icon: "schedule" },
    { id: "rooms", label: "空教室", icon: "rooms" },
    { id: "home", label: "今天", icon: "home" },
    { id: "catalog", label: "课程", icon: "catalog" },
    { id: "me", label: "我的", icon: "user" },
  ];
  const fullDataRequired =
    view === "catalog" || view === "schedule" || view === "rooms";

  return (
    <main className="site-shell hub-v2" id="main-content">
      <WallOriginRestore authenticated={account.status === "authenticated"} />
      <header className={`topbar hub-topbar ${shellStyles.header}`}>
        <button className="brand-button" onClick={() => go("home")} aria-label="返回东财之影首页">
          <CampusWordmark />
        </button>
        <nav aria-label="主导航">
          {nav.map((item) => (
            <button
              key={item.id}
              className={view === item.id ? "active" : ""}
              onClick={() => go(item.id)}
              aria-label={item.label}
              aria-current={view === item.id ? "page" : undefined}
            >
              <UiIcon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="hub-top-actions">
          <WallEntry view={view} compact />
          <button
            className="command-trigger"
            aria-label="搜索全站"
            onClick={() => openSearch()}
          >
            <UiIcon name="search" />
            <span>搜索全站</span>
            <kbd>⌘ K</kbd>
          </button>
          <div className="term-switch" role="group" aria-label="切换学期">
            <button
              className={term === "fall" ? "active" : ""}
              aria-pressed={term === "fall"}
              aria-label={`${compactAcademicYear(fallAcademicSnapshot?.academicYear ?? "2026-2027")} 秋`}
              onClick={() => setTerm("fall")}
              title={
                fallAcademicSnapshot
                  ? `${fallAcademicSnapshot.academicYear} ${fallAcademicSnapshot.termLabel}`
                  : "2026–2027 学年第一学期"
              }
            >
              <span>{compactAcademicYear(fallAcademicSnapshot?.academicYear ?? "2026-2027")} </span>秋
            </button>
            <button
              className={term === "spring" ? "active" : ""}
              aria-pressed={term === "spring"}
              aria-label={`${compactAcademicYear(springAcademicSnapshot?.academicYear ?? "2026-2027")} 春`}
              onClick={() => setTerm("spring")}
              title={
                springAcademicSnapshot
                  ? `${springAcademicSnapshot.academicYear} ${springAcademicSnapshot.termLabel}`
                  : "2026–2027 学年第二学期预选课表"
              }
            >
              <span>{compactAcademicYear(springAcademicSnapshot?.academicYear ?? "2026-2027")} </span>春
            </button>
          </div>
          <button
            className="profile-dot"
            onClick={() => go("me")}
            aria-label="我的"
          >
            {saved.profile
              ? courseMark(majors.get(saved.profile.majorId)?.name ?? "我")
              : "我"}
          </button>
        </div>
      </header>

      {view !== "home" && view !== "me" && (
        <ExamRail exams={upcomingExams} onOpen={() => go("schedule")} />
      )}

      {academicUpdates?.owner === personalOwner && academicUpdates.summary && (
        <AcademicChangeReview summary={academicUpdates.summary} />
      )}

      {view === "home" && (
        <HomePage
          data={data}
          saved={saved}
          activeSchedules={activeSchedules}
          nextClass={nextClass}
          week={currentWeek}
          term={term}
          academicSnapshot={academicSnapshot}
          upcomingExams={upcomingExams}
          onGo={go}
          onSearch={openSearch}
          onSetup={openOnboarding}
          personalReadStatus={personalReadStatus}
          onAcademicImport={() => setAcademicImportOpen(true)}
          workspaceMode={account.status !== "anonymous" || personalReadStatus !== "ready" || Boolean(
            saved.profile || saved.plans.length > 1 || saved.plans.some((plan) => plan.scheduleIds.length) ||
            saved.academicSnapshots.length || saved.trainingPlan || saved.activities.length || saved.assignments.length
          )}
          onEditCalendar={setCalendarEditor}
          onToggleAssignment={(id) =>
            setSaved((state) => ({
              ...state,
              assignments: state.assignments.map((item) =>
                item.id === id
                  ? { ...item, completed: !item.completed }
                  : item,
              ),
            }))
          }
          onDeleteCalendar={(kind, id) => {
            const activity = saved.activities.find((item) => item.id === id);
            if (kind === "activity" && !window.confirm(`删除日程“${activity?.title ?? ""}”？${activity?.repeat !== "none" ? "这会删除每周重复的整项日程。" : ""}`)) return;
            if (kind === "assignment" && !window.confirm(`删除作业“${saved.assignments.find((item) => item.id === id)?.title ?? ""}”？`)) return;
            setSaved((state) => ({
              ...state,
              activities:
                kind === "activity"
                  ? state.activities.filter((item) => item.id !== id)
                  : state.activities,
              assignments:
                kind === "assignment"
                  ? state.assignments.filter((item) => item.id !== id)
                  : state.assignments,
            }));
          }}
        />
      )}
      {fullDataRequired && fullDataStatus !== "ready" && (
        <div className="page-wrap deferred-data-page" role="status">
          <div className="quiet-empty">
            <b>
              {fullDataStatus === "error"
                ? "完整课程数据没有加载成功"
                : "正在打开完整课程库"}
            </b>
            <p>
              {fullDataStatus === "error"
                ? "检查网络后重试，今天页面仍可继续使用。"
                : "可以先看看今天的安排。"}
            </p>
            {fullDataStatus === "error" && (
              <div>
                <button onClick={() => void loadFullData()}>重新加载</button>
                <button onClick={() => go("home")}>回到今日</button>
              </div>
            )}
          </div>
        </div>
      )}
      {view === "catalog" && fullDataStatus === "ready" && (
        <CatalogPage
          data={data}
          term={term}
          college={college}
          setCollege={setCollege}
          majorId={majorId}
          setMajorId={setMajorId}
          year={year}
          setYear={setYear}
          courses={courses}
          activeSchedules={activeSchedules}
          academicSnapshot={academicSnapshot}
          trainingPlan={saved.trainingPlan}
          onCourse={openCourse}
          onAcademicImport={() => setAcademicImportOpen(true)}
        />
      )}
      {view === "schedule" && fullDataStatus === "ready" && (
        <SchedulePage
          key={term}
          data={data}
          term={term}
          saved={saved}
          setSaved={setSaved}
          activePlan={activePlan}
          activeSchedules={showPlanning ? planningSchedules : activeSchedules}
          showPlanning={showPlanning}
          onPlanningChange={setShowPlanning}
          academicSnapshot={academicSnapshot}
          trainingPlan={saved.trainingPlan}
          courses={courses}
          query={coursePoolQuery}
          setQuery={setCoursePoolQuery}
          onCourse={openCourse}
          onAdd={addSchedule}
          onRemove={(id) =>
            updateActivePlan((ids) => ids.filter((item) => item !== id))
          }
          onSetup={openOnboarding}
          onOpenCourses={() => go("catalog")}
          onEditCalendar={setCalendarEditor}
        />
      )}
      {view === "rooms" && fullDataStatus === "ready" && (
        <RoomsPage
          data={data}
          term={term}
          building={building}
          setBuilding={setBuilding}
          date={date}
          setDate={setDate}
          block={block}
          setBlock={setBlock}
          selectedRoom={selectedRoom}
          setSelectedRoom={changeRoom}
          floorChoice={roomFloorChoice}
          setFloorChoice={setRoomFloorChoice}
          onLesson={(id) => {
            const meeting = schedules.get(id);
            const course = meeting && courses.get(meeting.courseId);
            if (meeting && course) openCourse(course, meeting.id);
          }}
          saved={saved}
          setSaved={setSaved}
        />
      )}
      {view === "me" && (
        <MePage
          data={data}
          saved={saved}
          onClearLocal={() => {
            if (account.status === "authenticated" && account.user?.id) {
              invalidatePersonalRequests();
              clearPersonalSyncMetadata(account.user.id);
              removePersonalStorage(localStorage, userPersonalScope(account.user.id));
              // Never put an empty state through the cloud write effect. A fresh
              // bootstrap pulls the account's cloud state without a local base.
              window.location.reload();
              return;
            }
            setSaved(emptySavedState);
          }}
          onSetup={openOnboarding}
          academicSnapshot={academicSnapshot}
          trainingPlan={saved.trainingPlan}
          upcomingExams={upcomingExams}
          onOpenExams={() => go("schedule")}
          onOpenCourses={() => go("catalog")}
          account={account}
          devices={accountDevices}
          syncStatus={cloudSyncStatus}
          syncedAt={cloudSyncedAt}
          anonymousImportAvailable={anonymousImportAvailable}
          onLogin={() => {
            if (!account.wechatAvailable) return;
            window.location.assign(
              `/api/auth/wechat/start?returnTo=${encodeURIComponent(localHref(new URL(window.location.href)))}`,
            );
          }}
          onAuthChanged={() => {
            invalidatePersonalRequests();
            setAuthRevision((current) => current + 1);
          }}
          onLogout={async () => {
            const response = await fetch("/api/auth/logout", {
              method: "POST",
              credentials: "same-origin",
            });
            if (!response.ok) return;
            invalidatePersonalRequests();
            const signedOutUserId = cloudUserId || account.user?.id || "";
            if (signedOutUserId) {
              clearPersonalSyncMetadata(signedOutUserId);
              removePersonalStorage(
                localStorage,
                userPersonalScope(signedOutUserId),
              );
            }
            const anonymousState = normalizeSavedState(
              readPersonalStorage(localStorage, anonymousPersonalScope),
            );
            setPersonalScope(anonymousPersonalScope);
            setPersonalCacheOwner("");
            setPersonalReadStatus("ready");
            setSaved(anonymousState);
            savedRef.current = anonymousState;
            setOnboarding(false);
            setAnonymousImportAvailable(false);
            setCloudUserId("");
            setCloudSyncReady(false);
            setCloudSyncStatus("local");
            setCloudSyncedAt("");
            setAccountDevices([]);
            setAccount({
              status: "anonymous",
              user: null,
              session: null,
              credentialsAvailable: account.credentialsAvailable,
              passwordResetAvailable: account.passwordResetAvailable,
              emailVerificationAvailable: account.emailVerificationAvailable,
              wechatAvailable: account.wechatAvailable,
            });
          }}
          onRevokeDevice={async (deviceId) => {
            const response = await fetch("/api/auth/devices", {
              method: "DELETE",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ deviceId }),
            });
            if (!response.ok) return;
            const result = (await response.json()) as {
              currentSessionRevoked: boolean;
            };
            if (result.currentSessionRevoked) {
              invalidatePersonalRequests();
              const revokedUserId = cloudUserId || account.user?.id || "";
              if (revokedUserId) {
                clearPersonalSyncMetadata(revokedUserId);
                removePersonalStorage(
                  localStorage,
                  userPersonalScope(revokedUserId),
                );
              }
              window.location.reload();
              return;
            }
            setAccountDevices((current) =>
              current.filter((device) => device.id !== deviceId),
            );
          }}
          onDeleteAccount={async () => {
            const response = await fetch("/api/auth/account/delete", {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                confirmation: "DELETE_MY_ACCOUNT",
              }),
            });
            if (!response.ok) return false;
            invalidatePersonalRequests();
            const deletedUserId = cloudUserId || account.user?.id || "";
            if (deletedUserId) {
              clearPersonalSyncMetadata(deletedUserId);
              removePersonalStorage(
                localStorage,
                userPersonalScope(deletedUserId),
              );
            }
            const anonymousState = normalizeSavedState(
              readPersonalStorage(localStorage, anonymousPersonalScope),
            );
            setPersonalScope(anonymousPersonalScope);
            setPersonalCacheOwner("");
            setPersonalReadStatus("ready");
            setSaved(anonymousState);
            savedRef.current = anonymousState;
            setOnboarding(false);
            setAnonymousImportAvailable(false);
            setCloudUserId("");
            setCloudSyncReady(false);
            setCloudSyncStatus("local");
            setCloudSyncedAt("");
            setAccountDevices([]);
            setAccount({
              status: "anonymous",
              user: null,
              session: null,
              credentialsAvailable: account.credentialsAvailable,
              passwordResetAvailable: account.passwordResetAvailable,
              emailVerificationAvailable: account.emailVerificationAvailable,
              wechatAvailable: account.wechatAvailable,
            });
            return true;
          }}
          onImportAnonymousData={() => {
            if (!cloudUserId) return;
            const anonymousState = normalizeSavedState(
              readPersonalStorage(localStorage, anonymousPersonalScope),
            );
            const merged = mergeInitialPersonalState(
              toPersonalSyncState(anonymousState, term),
              toPersonalSyncState(savedRef.current, term),
            );
            const mergedSaved = fromPersonalSyncState(merged);
            setSaved(mergedSaved);
            savedRef.current = mergedSaved;
            setOnboarding(false);
            removePersonalStorage(localStorage, anonymousPersonalScope);
            setAnonymousImportAvailable(false);
          }}
          onKeepAnonymousDataSeparate={() => {
            setAnonymousImportAvailable(false);
            setOnboarding(false);
          }}
          onResolveSyncConflict={(choice) => {
            if (!cloudUserId) return;
            const metadata = syncBaseRef.current;
            if (metadata?.userId !== cloudUserId || !metadata.pendingConflicts.length) return;
            const resolved = { ...metadata, pendingConflicts: [] };
            savePersonalSyncMetadata(resolved);
            syncBaseRef.current = resolved;
            if (choice === "cloud") {
              setSaved(fromPersonalSyncState(metadata.baseState));
              setTerm(metadata.baseState.preferredTerm);
              setCloudSyncStatus("synced");
              return;
            }
            setCloudSyncStatus("syncing");
            setSaved((current) => ({ ...current }));
          }}
        />
      )}

      <footer className="hub-footer">
        <Wordmark />
        <div>
          <strong>学生自建 · 非官方</strong>
          <p>课程、教室和通知如有变动，以学校官方系统为准。</p>
        </div>
        <div className="footer-links">
          <a href="/privacy">隐私政策</a>
          <a href="/terms">用户协议</a>
          <a href="/account/delete">账号注销</a>
          <a
            href="https://ginkgostu.dufe.edu.cn/"
            target="_blank"
            rel="noreferrer"
          >
            白果云 ↗
          </a>
          <a href="https://jwc.dufe.edu.cn/" target="_blank" rel="noreferrer">
            教务处 ↗
          </a>
          <a
            href="https://beian.miit.gov.cn/"
            target="_blank"
            rel="noreferrer"
          >
            辽ICP备2026016653号-1
          </a>
        </div>
        <button
          className="backstage-ticket"
          onClick={() => setCreatorsOpen(true)}
          aria-haspopup="dialog"
        >
          幕后
        </button>
      </footer>

      <nav className="mobile-nav" aria-label="手机主导航">
        {nav.map((item) => (
          <button
            key={item.id}
            className={view === item.id ? "active" : ""}
            onClick={() => go(item.id)}
            aria-current={view === item.id ? "page" : undefined}
          >
            <b><UiIcon name={item.icon} /></b>
            <span>
              {item.label}
            </span>
          </button>
        ))}
      </nav>

      {commandOpen && (
        <SearchCommand
          query={query}
          setQuery={setQuery}
          kind={searchKind}
          setKind={setSearchKind}
          items={searchItems}
          loading={fullDataStatus === "idle" || fullDataStatus === "loading" || materialsStatus === "idle" || materialsStatus === "loading"}
          unavailable={fullDataStatus === "error" || materialsStatus === "error"}
          onRetry={() => { void loadFullData(); void loadMaterials(); }}
          onSelect={selectSearchItem}
          onClose={() => setCommandOpen(false)}
        />
      )}
      {selectedCourse && fullDataStatus !== "ready" && (
        <div
          className="modal-backdrop drawer-backdrop"
          onMouseDown={closeCourse}
        >
          <aside
            className="course-drawer"
            onMouseDown={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="course-data-loading-title"
          >
            <header>
              <span>课程号 {selectedCourse.id}</span>
              <button
                onClick={closeCourse}
                aria-label="关闭课程详情"
              >
                ×
              </button>
            </header>
            <div className="quiet-empty">
              <b id="course-data-loading-title">
                {fullDataStatus === "error"
                  ? "教学班数据没有加载成功"
                  : `正在打开${selectedCourse.title}`}
              </b>
              <p>
                {fullDataStatus === "error"
                  ? "检查网络后重试，课程详情不会使用不完整数据。"
                  : "正在加载上课安排…"}
              </p>
              {fullDataStatus === "error" && (
                <button onClick={() => void loadFullData()}>重新加载</button>
              )}
            </div>
          </aside>
        </div>
      )}
      {selectedCourse && fullDataStatus === "ready" && (
        <CourseDrawer
          key={`${selectedCourse.id}:${selectedMeetingId}`}
          selectedMeetingId={selectedMeetingId}
          fromRoom={Boolean(selectedRoom)}
          catalogId={data.catalogId}
          course={courses.get(selectedCourse.id) ?? selectedCourse}
          materials={materials.filter(
            (item) =>
              item.courseIds.includes(selectedCourse.id),
          )}
          materialsStatus={materialsStatus}
          offerings={data.schedules.filter(
            (item) => item.term === term && item.courseId === selectedCourse.id,
          )}
          activeIds={new Set(activePlan?.scheduleIds ?? [])}
          activeSchedules={planningSchedules}
          addTarget={academicSnapshot ? "选课方案" : "课表"}
          onAddMany={addSchedules}
          onClose={closeCourse}
        />
      )}
      {calendarEditor && (
        <CalendarEditor
          key={personalOwner}
          request={calendarEditor}
          saved={saved}
          setSaved={setSaved}
          courses={courses}
          activeSchedules={activeSchedules}
          onClose={() => setCalendarEditor(null)}
        />
      )}
      {addFeedback && (
        <div className="add-feedback" role="status">
          <i>✓</i>
          <span>{addFeedback}</span>
        </div>
      )}
      {onboarding && fullDataStatus !== "ready" && (
        <ClassSetupFrame onClose={() => setOnboarding(false)}>
          <div className={classSetupStyles.preview} role={fullDataStatus === "error" ? "alert" : "status"}>
            <strong>{fullDataStatus === "error" ? "班级信息暂时没能加载" : "正在读取班级信息…"}</strong>
            <p>{fullDataStatus === "error" ? "可以重试，或关闭后继续查资料、找空教室。" : "准备好后即可选择具体班级。你也可以随时关闭。"}</p>
          </div>
          {fullDataStatus === "error" && <div className={classSetupStyles.actions}>
            <button onClick={() => void loadFullData()}>重新加载</button>
            <button onClick={() => setOnboarding(false)}>先关闭</button>
          </div>}
        </ClassSetupFrame>
      )}
      {onboarding && fullDataStatus === "ready" && (
        <Onboarding
          key={personalOwner}
          data={data}
          initial={saved.profile}
          storageHint={account.status === "authenticated" ? "账号同步状态可在“我的”查看。" : "保存在当前浏览器，可随时在“我的”调整。"}
          onSkip={() => {
            setOnboarding(false);
          }}
          onSave={(profile) => {
            setSaved((state) => ({ ...state, profile, skipped: false }));
            setCollege(profile.college);
            setMajorId(profile.majorId);
            setOnboarding(false);
            setAddFeedback("班级信息已保存，课表保持原样。");
            window.setTimeout(() => setAddFeedback(""), 4500);
          }}
        />
      )}
      {academicImportOpen && (
        <AcademicImportDialog
          existing={academicSnapshot}
          onClose={() => setAcademicImportOpen(false)}
          onImported={applyAcademicImport}
        />
      )}
      <CreatorsCorner
        open={creatorsOpen}
        onClose={() => setCreatorsOpen(false)}
      />
    </main>
  );
}

function ExamRail({
  exams,
  onOpen,
}: {
  exams: ReturnType<typeof upcomingAcademicExams>;
  onOpen: () => void;
}) {
  const next = exams[0];
  if (!next) return null;
  const date = next.date
    ? new Intl.DateTimeFormat("zh-CN", {
        month: "numeric",
        day: "numeric",
        weekday: "short",
        timeZone: "Asia/Shanghai",
      }).format(new Date(`${next.date}T00:00:00+08:00`))
    : "日期待定";
  const time = [next.startTime, next.endTime].filter(Boolean).join("–");
  return (
    <section className={academicStyles.examRail} aria-label="下一场考试">
      <span>考试</span>
      <strong>{next.courseName || next.courseCode}</strong>
      <p>
        {date}
        {time ? ` · ${time}` : " · 时间待定"}
        {next.location ? ` · ${next.location}` : ""}
      </p>
      <button onClick={onOpen}>
        {exams.length > 1 ? `查看 ${exams.length} 场安排` : "查看安排"}
      </button>
    </section>
  );
}

function HomePage({
  data,
  saved,
  activeSchedules,
  nextClass,
  week,
  term,
  academicSnapshot,
  upcomingExams,
  onGo,
  onSearch,
  onSetup,
  personalReadStatus,
  onAcademicImport,
  workspaceMode,
  onEditCalendar,
  onToggleAssignment,
  onDeleteCalendar,
}: {
  data: SiteData;
  saved: SavedState;
  activeSchedules: Schedule[];
  nextClass?: Schedule;
  week: ReturnType<typeof schoolWeek>;
  term: Term;
  academicSnapshot?: AcademicSnapshot;
  upcomingExams: ReturnType<typeof upcomingAcademicExams>;
  onGo: (view: View) => void;
  onSearch: (kind?: SearchKind, query?: string) => void;
  onSetup: () => void;
  personalReadStatus: "loading" | "ready" | "error";
  onAcademicImport: () => void;
  workspaceMode: boolean;
  onEditCalendar: (request: CalendarEditorRequest) => void;
  onToggleAssignment: (id: string) => void;
  onDeleteCalendar: (
    kind: CalendarEditorRequest["kind"],
    id: string,
  ) => void;
}) {
  const profileMajor = data.majors.find(
    (item) => item.id === saved.profile?.majorId,
  );
  const hasTimetable = activeSchedules.some((item) => item.term === term) || Boolean(academicSnapshot);
  const hasScheduledCourses = activeSchedules.some((item) => item.term === term);
  const confirmedEmptyTimetable = academicSnapshot?.sections.length === 0;
  const today = weekdayNumber(new Date());
  const nowBlock = currentBlock();
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
  const todayCourses = activeSchedules
    .filter(
      (item) =>
        item.term === term && item.weekday === today &&
        week.state === "active" &&
        scheduleOccursInWeek(item, week.week),
    )
    .sort((a, b) => a.block - b.block);
  const todayActivities = saved.activities
    .filter((item) => activityOccursOn(item, todayISO()))
    .sort((a, b) => activityStart(a) - activityStart(b));
  const todayAssignments = saved.assignments.filter(
    (item) => !item.completed && item.dueDate === todayISO(),
  );
  const dateText = new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date());
  const weekText =
    week.state === "before"
      ? `距开学 ${week.days} 天`
      : week.state === "active"
        ? `第 ${week.week} 周`
        : "学期已结束";
  const nextAssignment = saved.assignments
    .filter((item) => !item.completed)
    .sort(
      (a, b) =>
        new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
    )[0];
  const assignmentCourse = nextAssignment
    ? data.courses.find((item) => item.id === nextAssignment.courseId)
    : undefined;
  const assignmentDays = nextAssignment
    ? daysUntil(nextAssignment.dueDate)
    : null;
  const todayAgenda = [
    ...todayCourses.map((item) => ({
      key: `course-${item.id}`,
      kind: "course" as const,
      order: activityStart(item),
      eyebrow: data.periods[item.block - 1]?.short || `第 ${item.block} 大节`,
      title: item.title,
      meta: `${item.building}${item.room} · ${item.teacher || "教师未标注"}`,
      item,
    })),
    ...todayActivities.map((item) => ({
      key: `activity-${item.id}`,
      kind: "activity" as const,
      order: activityStart(item),
      eyebrow: activityTimeLabel(item),
      title: item.title,
      meta: `${item.location || "未设置地点"} · 个人日程`,
      item,
    })),
    ...todayAssignments.map((item) => ({
      key: `assignment-${item.id}`,
      kind: "assignment" as const,
      order: 1440,
      eyebrow: "今天截止",
      title: item.title,
      meta: data.courses.find((course) => course.id === item.courseId)?.title ||
        "未关联课程",
      item,
    })),
  ].sort((a, b) => a.order - b.order);
  const upcomingAgenda = Array.from({ length: 7 }, (_, index) => {
    const date = dateAtOffset(index + 1);
    const iso = dateISO(date);
    const weekday = weekdayNumber(date);
    const dateWeek = schoolWeek(date, term);
    const classes = activeSchedules
      .filter(
        (item) =>
          item.weekday === weekday &&
          dateWeek.state === "active" &&
          scheduleOccursInWeek(item, dateWeek.week),
      )
      .map((item) => ({
        key: `future-course-${iso}-${item.id}`,
        kind: "course" as const,
        order: activityStart(item),
        title: item.title,
        meta: `${data.periods[item.block - 1]?.short} · ${item.building}${item.room}`,
        item,
      }));
    const activities = saved.activities
      .filter((item) => activityOccursOn(item, iso))
      .map((item) => ({
        key: `future-activity-${iso}-${item.id}`,
        kind: "activity" as const,
        order: activityStart(item),
        title: item.title,
        meta: `${activityTimeLabel(item)} · ${item.location || "个人日程"}`,
        item,
      }));
    const assignments = saved.assignments
      .filter((item) => !item.completed && item.dueDate === iso)
      .map((item) => ({
        key: `future-assignment-${item.id}`,
        kind: "assignment" as const,
        order: 1440,
        title: item.title,
        meta: `${data.courses.find((course) => course.id === item.courseId)?.title || "未关联课程"} · 截止`,
        item,
      }));
    return {
      iso,
      label: new Intl.DateTimeFormat("zh-CN", {
        month: "numeric",
        day: "numeric",
        weekday: "short",
      }).format(date),
      items: [...classes, ...activities, ...assignments].sort(
        (a, b) => a.order - b.order,
      ),
    };
  }).filter((group) => group.items.length);
  const primaryClass =
    todayCourses.find((item) => item.block >= nowBlock) ?? nextClass;
  const previousClass = primaryClass && todayCourses.includes(primaryClass)
    ? todayCourses.filter((item) => item.block < primaryClass.block).at(-1)
    : undefined;
  const nextThree = todayAgenda
    .filter((item) => item.kind === "assignment" ||
      clockMinutes(activityTimes(item.item)[1]) > new Date().getHours() * 60 + new Date().getMinutes())
    .slice(0, 3);
  const campusServices = (
    <nav className="campus-pins" aria-label="东财常用服务">
      <span>校园直达</span>
      <a href={campusLinks.library} target="_blank" rel="noreferrer"><i>座</i>我去图书馆 <em>↗</em></a>
      <a href={campusLinks.campusCard} target="_blank" rel="noreferrer"><i>码</i>校园码 <em>↗</em></a>
      <a href={campusLinks.ginkgo} target="_blank" rel="noreferrer"><i>果</i>白果云 <em>↗</em></a>
    </nav>
  );

  return (
    <div className={`page-wrap today-page focus-page focus-page-v5 ${legacyHomeStyles.workspace}`} data-has-timetable={hasTimetable} data-home-mode={workspaceMode ? "workspace" : "discovery"}>
      <header className="focus-head focus-head-v5">
        <div><span>{dateText}</span><h1>今天</h1></div>
        <button onClick={() => onSearch()} aria-label="全站搜索">
          <UiIcon name="search" />
        </button>
        <p>
          {academicSnapshot
            ? `${academicSnapshot.academicYear} ${academicSnapshot.termLabel}`
            : term === "fall"
              ? "上学期"
              : "下学期"} · {weekText}
          {saved.profile && (
            <small>
              {profileMajor?.name ?? "我的专业"} ·{" "}
              {saved.profile.className || `${saved.profile.entranceYear} 级`}
            </small>
          )}
        </p>
        <CampusTimeMark />
      </header>

      {campusServices}

      {personalReadStatus !== "ready" && hasTimetable && <p role="status">
        {personalReadStatus === "loading" ? "正在同步账号课表，先展示本机已保存的课程。" : "账号课表暂未同步，当前展示本机已保存的课程。请在“我的”核对同步状态。"}
      </p>}

      {academicSnapshot?.examStatus && (
        <section className={academicStyles.meExamSummary} aria-label="考试安排未同步">
          <div>
            <span>考试安排</span>
            <strong>
              {academicSnapshot.examStatus === "stale" ? "本次未更新" : "尚未同步"}
            </strong>
            <p>课表已保存；考试页未能确认，请在“课程”中重新更新。</p>
          </div>
          <button onClick={() => onGo("catalog")}>去更新</button>
        </section>
      )}

      {upcomingExams.length > 0 && (
        <section className={academicStyles.examNotice} aria-label="最近考试">
          <header>
            <div>
              <span>最近考试</span>
              <strong>{upcomingExams.length} 场已安排</strong>
            </div>
            <button onClick={() => onGo("schedule")}>全部安排 →</button>
          </header>
          <div>
            {upcomingExams.slice(0, 2).map((exam) => (
              <article key={exam.id}>
                <time dateTime={exam.date || undefined}>
                  <b>
                    {exam.date
                      ? new Intl.DateTimeFormat("zh-CN", {
                          month: "numeric",
                          day: "numeric",
                        }).format(new Date(`${exam.date}T00:00:00+08:00`))
                      : "待定"}
                  </b>
                  <small>
                    {[exam.startTime, exam.endTime]
                      .filter(Boolean)
                      .join("–") || "时间待定"}
                  </small>
                </time>
                <div>
                  <strong>{exam.courseName || exam.courseCode}</strong>
                  <p>
                    {exam.location ||
                      [exam.campus, exam.building, exam.room]
                        .filter(Boolean)
                        .join(" · ") ||
                      "考场待定"}
                  </p>
                </div>
                {(exam.seat || exam.examNumber) && (
                  <dl>
                    {exam.seat && (
                      <div>
                        <dt>座位</dt>
                        <dd>{exam.seat}</dd>
                      </div>
                    )}
                    {exam.examNumber && (
                      <div>
                        <dt>考号</dt>
                        <dd>{exam.examNumber}</dd>
                      </div>
                    )}
                  </dl>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="today-command-deck" aria-label="今日关键信息" data-has-agenda={nextThree.length > 0}>
        {personalReadStatus !== "ready" && !hasTimetable ? <article className="now-card" aria-live="polite">
          <h2>{personalReadStatus === "loading" ? "正在读取你的课表…" : "账号课表暂未同步"}</h2>
          <p>{personalReadStatus === "loading" ? "登录状态和云端课程读取完成后，会显示你的学习安排。" : "暂时无法读取课程，请在“我的”核对同步状态或刷新重试。"}</p>
        </article> : !workspaceMode && !hasTimetable ? (
          <article className={homeStyles.setupCard}>
            <div>
              <span className={homeStyles.setupMark} aria-hidden="true"><UiIcon name="schedule" /></span>
              <div><h2>添加你的课表</h2><p>导入本学期教务课表，或手动添加课程。</p></div>
            </div>
            <div className={homeStyles.setupActions}>
              <button onClick={onAcademicImport}>导入教务课表 <span aria-hidden="true">→</span></button>
              <button onClick={() => onGo("schedule")}>手动选课</button>
            </div>
            <small><button className={homeStyles.profileSetup} onClick={onSetup}>选择班级</button>仅保存班级信息，不会改变课表。</small>
          </article>
        ) : <article className="now-card">
          <header>
            <span>{primaryClass ? primaryClass.weekday === today ? "接下来" : `下一节课 · ${weekdayLabels[primaryClass.weekday % 7]}` : "此刻"}</span>
            <small>
              {primaryClass
                ? data.periods[primaryClass.block - 1]?.short
                : hasScheduledCourses || confirmedEmptyTimetable ? "课后时间" : "时段待定"}
            </small>
          </header>
          <div>
            <i aria-hidden="true">{primaryClass ? courseMark(primaryClass.title) : "课"}</i>
            <span>
              <h2>
                {primaryClass
                  ? primaryClass.title
                  : !hasTimetable ? "把课表导进来吧" : hasScheduledCourses || confirmedEmptyTimetable ? "今天没有后续课程" : "课程时段尚未安排"}
              </h2>
              {primaryClass && <p>
                {data.periods[primaryClass.block - 1]?.time} · {" "}
                <BuildingMapButton inline destination={primaryClass.building}
                  origin={previousClass && teachingHall(previousClass.building)}>
                  {primaryClass.building}{primaryClass.room}
                </BuildingMapButton>
              </p>}
              {!primaryClass && <p>{!hasTimetable ? "可以导入教务课表，也可以在课程中手动添加。" : !hasScheduledCourses && !confirmedEmptyTimetable ? "已导入课程尚未安排上课时段，可在课表中核对。" : "可以安排自习、记录作业，或查找空教室。"}</p>}
              {primaryClass && (
                <small>
                  {primaryClass.teacher || "教师未标注"} ·{" "}
                  {scheduleWeeksLabel(primaryClass)}
                </small>
              )}
            </span>
          </div>
          <footer>
            <button onClick={() => onGo(hasTimetable ? "schedule" : "catalog")}>{hasTimetable ? "打开课表" : "设置本学期课程"}</button>
            <button onClick={() => onGo("rooms")}>找空教室</button>
          </footer>
        </article>}

        {nextAssignment && <div className="today-side-stack">
          {nextAssignment && (
            <button
              className="assignment-glance"
              onClick={() =>
                onEditCalendar({ kind: "assignment", id: nextAssignment.id })
              }
            >
              <span>最近作业</span>
              <b>
                {assignmentDays !== null && assignmentDays < 0
                  ? `已逾期 ${Math.abs(assignmentDays)} 天`
                  : assignmentDays === 0
                    ? "今天截止"
                    : `${assignmentDays} 天后截止`}
              </b>
              <strong>{nextAssignment.title}</strong>
              <small>{assignmentCourse?.title || "未关联课程"} →</small>
            </button>
          )}
        </div>}

        {nextThree.length > 0 && <article className="agenda-glance">
          <header>
            <div>
              <span>今天余下</span>
              <b>{nextThree.length} 项</b>
            </div>
            <button onClick={() => onEditCalendar({ kind: "activity" })}>
              ＋ 日程
            </button>
          </header>
          <div>
            {nextThree.length ? (
              nextThree.map((item) => (
                <button
                  key={`glance-${item.key}`}
                  onClick={() =>
                    item.kind === "course"
                      ? onGo("schedule")
                      : onEditCalendar({ kind: item.kind, id: item.item.id })
                  }
                >
                  <time>{item.eyebrow}</time>
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.meta}</small>
                  </span>
                  <em>→</em>
                </button>
              ))
            ) : (
              <div className="agenda-glance-empty">
                <b>暂无安排</b>
              </div>
            )}
          </div>
        </article>}
      </section>


      {!workspaceMode && <Whiteboard compact />}

      {(workspaceMode || todayAgenda.length > 0) && <section className="focus-timeline unified-agenda">
        <header>
          <div>
            <span>今天</span>
            <b>{todayAgenda.length} 项安排</b>
          </div>
          <button onClick={() => onEditCalendar({ kind: "activity" })}>
            ＋ 添加日程
          </button>
        </header>
        <div>
          {todayAgenda.length ? (
            todayAgenda.map((agenda) => (
              <article
                key={agenda.key}
                className={`agenda-row ${agenda.kind} ${agenda.kind !== "assignment" && clockMinutes(activityTimes(agenda.item)[1]) <= nowMinutes ? "past" : ""}`}
              >
                <time>{agenda.eyebrow}</time>
                <span>
                  <em>{agenda.kind === "course" ? "课程" : agenda.kind === "activity" ? "日程" : "作业"}</em>
                  <strong>{agenda.title}</strong>
                  <small>{agenda.meta}</small>
                </span>
                {agenda.kind === "course" ? (
                  <button onClick={() => onGo("schedule")}>查看</button>
                ) : (
                  <div>
                    {agenda.kind === "assignment" && (
                      <button onClick={() => onToggleAssignment(agenda.item.id)}>
                        完成
                      </button>
                    )}
                    <button
                      onClick={() =>
                        onEditCalendar({
                          kind: agenda.kind,
                          id: agenda.item.id,
                        })
                      }
                    >
                      编辑
                    </button>
                    <button
                      className="danger"
                      onClick={() =>
                        onDeleteCalendar(agenda.kind, agenda.item.id)
                      }
                    >
                      删除
                    </button>
                  </div>
                )}
              </article>
            ))
          ) : (
            <div className="agenda-empty">
              <b>今天还没有安排</b>
              <button onClick={() => onEditCalendar({ kind: "activity" })}>
                添加日程
              </button>
            </div>
          )}
        </div>
      </section>}

      {(workspaceMode || upcomingAgenda.length > 0) && <section className="week-ahead">
        <header>
          <div>
            <span>接下来七天</span>
          </div>
          <button onClick={() => onGo("schedule")}>管理全部 →</button>
        </header>
        <div>
          {upcomingAgenda.length ? (
            upcomingAgenda.map((group) => (
              <article key={group.iso}>
                <time>{group.label}</time>
                <div>
                  {group.items.map((agenda) => (
                    <button
                      key={agenda.key}
                      onClick={() =>
                        agenda.kind === "course"
                          ? onGo("schedule")
                          : onEditCalendar({
                              kind: agenda.kind,
                              id: agenda.item.id,
                            })
                      }
                    >
                      <i>{agenda.kind === "course" ? "课" : agenda.kind === "activity" ? "程" : "交"}</i>
                      <span>
                        <strong>{agenda.title}</strong>
                        <small>{agenda.meta}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </article>
            ))
          ) : (
            <p>接下来七天还没有安排。</p>
          )}
        </div>
      </section>}


      {workspaceMode ? <>
        <section className="study-management">
          <header><h2>课表与日程</h2></header>
          <div>
            <button onClick={() => onGo("schedule")}><i aria-hidden="true">表</i><b>编辑我的课表</b></button>
            <button onClick={() => onEditCalendar({ kind: "activity" })}><i aria-hidden="true">程</i><b>添加个人日程</b></button>
            <button onClick={() => onEditCalendar({ kind: "assignment" })}><i aria-hidden="true">交</i><b>添加课程作业</b></button>
          </div>
          {!hasTimetable && personalReadStatus === "ready" && <button onClick={onSetup}>选择班级</button>}
        </section>
        <a className="today-community-note" href="/community">
          <span>课间有空再看</span><b>东财墙</b><em>同学们的讨论 →</em>
        </a>
      </> : <section className={homeStyles.personalTools} aria-label="日程与作业">
        <h2>日程与作业</h2>
        <button onClick={() => onEditCalendar({ kind: "activity" })}>＋ 添加日程</button>
        <button onClick={() => onEditCalendar({ kind: "assignment" })}>＋ 记录作业</button>
      </section>}


    </div>
  );
}

function CatalogPage({
  data,
  term,
  college,
  setCollege,
  majorId,
  setMajorId,
  year,
  setYear,
  courses,
  activeSchedules,
  academicSnapshot,
  trainingPlan,
  onCourse,
  onAcademicImport,
}: {
  data: SiteData;
  term: Term;
  college: string;
  setCollege: (v: string) => void;
  majorId: string;
  setMajorId: (v: string) => void;
  year: number;
  setYear: (v: number) => void;
  courses: Map<string, Course>;
  activeSchedules: Schedule[];
  academicSnapshot?: AcademicSnapshot;
  trainingPlan: AcademicTrainingPlan | null;
  onCourse: (c: Course) => void;
  onAcademicImport: () => void;
}) {
  const workspace = useCourseWorkspace(
    academicSnapshot || activeSchedules.length ? "mine" : "catalog",
  );
  const { tab: mode, query } = workspace.state;
  const [ranking, setRanking] = useState<"personal" | "all">("personal");
  const [planOpen, setPlanOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const selectTab = (tab: CourseWorkspaceTab) => {
    setPlanOpen(false);
    workspace.update({ tab }, true);
  };
  const collegeMajors = data.majors.filter(
    (item) => !college || item.college === college,
  );
  const selectedMajorIds = new Set(
    majorId
      ? [majorId]
      : collegeMajors.map((item) => item.id),
  );
  const relatedCourseIds = new Set(
    data.majorCourses
      .filter(
        (item) =>
          item.term === term &&
          (!year || item.year === year) &&
          (!college && !majorId ? true : selectedMajorIds.has(item.majorId)),
      )
      .map((item) => item.courseId),
  );
  const termCourseIds = new Set(
    data.majorCourses
      .filter((item) => item.term === term)
      .map((item) => item.courseId),
  );
  const academicCourseCodes = new Set(
    (academicSnapshot?.sections ?? []).map((section) =>
      normalizeCourseCode(section.courseCode),
    ),
  );
  const planCourseCodes = new Set(
    (trainingPlan?.courses ?? []).map((course) =>
      normalizeCourseCode(course.courseCode),
    ),
  );
  const catalogMatchesByCode = new Map<string, Course[]>();
  for (const course of data.courses) {
    const code = normalizeCourseCode(course.id);
    catalogMatchesByCode.set(code, [
      ...(catalogMatchesByCode.get(code) ?? []),
      course,
    ]);
  }
  const uniqueCatalogCourse = (courseCode: string) => {
    const matches = catalogMatchesByCode.get(normalizeCourseCode(courseCode));
    return matches?.length === 1 ? matches[0] : undefined;
  };
  const courseSearchScore = (course: Course) => {
    return scoreCourseSearch(course, query);
  };
  const catalogItems = data.courses
    .filter((course) => {
      const belongsToCurrentTerm =
        termCourseIds.has(course.id) || course.terms.includes(term);
      if (!belongsToCurrentTerm) return false;
      if ((college || majorId || year) && !relatedCourseIds.has(course.id)) {
        return false;
      }
      return courseSearchScore(course) >= 0;
    })
    .sort((left, right) => {
      const relevance = courseSearchScore(right) - courseSearchScore(left);
      if (relevance) return relevance;
      if (ranking === "personal") {
        const personalScore = (course: Course) => {
          const code = normalizeCourseCode(course.id);
          if (academicCourseCodes.has(code)) return 2;
          if (planCourseCodes.has(code)) return 1;
          return 0;
        };
        const personalized = personalScore(right) - personalScore(left);
        if (personalized) return personalized;
      }
      return left.title.localeCompare(right.title, "zh-CN");
    });
  const visibleCatalogItems = showAll
    ? catalogItems
    : catalogItems.slice(0, 24);
  const manualCourseGroups = new Map<string, Schedule[]>();
  for (const schedule of activeSchedules.filter(
    (item) => item.origin !== "academic",
  )) {
    manualCourseGroups.set(schedule.courseId, [
      ...(manualCourseGroups.get(schedule.courseId) ?? []),
      schedule,
    ]);
  }
  const currentPlanCourseCount = (trainingPlan?.courses ?? []).filter((course) =>
    academicCourseCodes.has(normalizeCourseCode(course.courseCode)),
  ).length;
  const importedAt = academicSnapshot
    ? new Intl.DateTimeFormat("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(academicSnapshot.importedAt))
    : "";
  return (
    <div className={`page-wrap catalog-page-v2 ${courseStyles.page}`}>
      <header className={courseStyles.hero}>
        <div className={courseStyles.heroCopy}>
          <span>{academicSnapshot?.termLabel || (term === "fall" ? "上学期" : "下学期")}</span>
          <h1>课程</h1>
        </div>
        <section className={courseStyles.importStatus} aria-label="教务数据状态">
          <span>{academicSnapshot ? "教务数据已导入" : "尚未导入教务数据"}</span>
          <strong>
            {academicSnapshot
              ? `${academicSnapshot.academicYear} ${academicSnapshot.termLabel}`
              : "本学期课表与考试"}
          </strong>
          <small>
            {academicSnapshot
              ? `${academicSnapshot.sections.length} 门课 · ${academicSnapshot.examStatus ? (academicSnapshot.examStatus === "stale" ? "考试未更新" : "考试未同步") : `${academicSnapshot.exams.length} 项考试`} · ${importedAt}`
              : "课表、考试、培养方案一起导入。"}
          </small>
          <button onClick={onAcademicImport}>
            {academicSnapshot ? "更新教务数据" : "导入教务数据"}
          </button>
        </section>
      </header>

      <div className={courseStyles.objectNav} role="tablist" aria-label="课程、教师与资料">
        {courseWorkspaceTabs.map((tab, index) => (
          <button
            key={tab}
            id={`course-tab-${tab}`}
            type="button"
            role="tab"
            aria-selected={mode === tab}
            aria-controls={`course-panel-${tab}`}
            tabIndex={mode === tab ? 0 : -1}
            className={mode === tab ? courseStyles.activeNav : ""}
            onClick={() => selectTab(tab)}
            onKeyDown={(event) => {
              const targetIndex = event.key === "ArrowRight" ? (index + 1) % 4
                : event.key === "ArrowLeft" ? (index + 3) % 4
                  : event.key === "Home" ? 0 : event.key === "End" ? 3 : -1;
              if (targetIndex < 0) return;
              event.preventDefault();
              const target = courseWorkspaceTabs[targetIndex];
              selectTab(target);
              document.getElementById(`course-tab-${target}`)?.focus();
            }}
          >
            <span>{{ mine: "我的课程", catalog: "课程库", teachers: "教师评价", materials: "学习资料" }[tab]}</span>
            {tab === "mine" && <small>{academicSnapshot?.sections.length ?? manualCourseGroups.size} 门</small>}
          </button>
        ))}
      </div>

      {courseWorkspaceTabs.filter((tab) => tab !== mode).map((tab) => (
        <section key={tab} id={`course-panel-${tab}`} role="tabpanel" aria-labelledby={`course-tab-${tab}`} hidden />
      ))}
      <section id={`course-panel-${mode}`} role="tabpanel" aria-labelledby={`course-tab-${mode}`} className={courseStyles.workspacePanel} tabIndex={0}>
      {!workspace.ready ? <p className={courseStyles.loading} role="status">正在加载…</p> : mode === "teachers" ? (
        <Suspense fallback={<p className={courseStyles.loading} role="status">正在加载教师…</p>}>
          <WorkspaceTeachers
            key={`teachers-${workspace.revision}`}
            embedded
            initialQuery={workspace.state.teachers.q}
            initialCollege={workspace.state.teachers.college}
            onSearchChange={(teachers) => workspace.update({ teachers })}
          />
        </Suspense>
      ) : mode === "materials" ? (
        <Suspense fallback={<p className={courseStyles.loading} role="status">正在加载资料…</p>}>
          <WorkspaceMaterials
            key={`materials-${workspace.revision}`}
            embedded
            initialSearch={workspace.state.materials}
            onSearchChange={(materials) => workspace.update({ materials })}
          />
        </Suspense>
      ) : <>

      {trainingPlan && (
        <section className={courseStyles.planStrip} aria-label="培养方案概况">
          <div>
            <span>培养方案</span>
            <strong>{trainingPlan.majorName || trainingPlan.planName}</strong>
            <p>
              已修 {formatPlanCredits(trainingPlan.earnedCredits ?? null)} / 要求 {formatPlanCredits(trainingPlan.requiredCredits)}
              {currentPlanCourseCount > 0 ? ` · 本学期 ${currentPlanCourseCount} 门` : ""}
            </p>
          </div>
          <button
            aria-expanded={planOpen}
            onClick={() => setPlanOpen((current) => !current)}
          >
            {planOpen ? "收起培养方案" : "查看培养方案课程"}
          </button>
        </section>
      )}

      <label className={courseStyles.searchField}>
        <span>{planOpen ? "搜索培养方案" : mode === "mine" ? "搜索我的课程" : "搜索全校课程"}</span>
        <UiIcon name="search" />
        <input
          value={query}
          onChange={(event) => {
            workspace.update({ query: event.target.value });
            setShowAll(false);
          }}
          placeholder="课程名或课程号"
        />
      </label>

      {planOpen && trainingPlan ? (
        <TrainingPlanWindow
          key={trainingPlan.planNumber}
          trainingPlan={trainingPlan}
          academicSnapshot={academicSnapshot}
          coursesByCode={new Map([...catalogMatchesByCode].filter(([, matches]) => matches.length === 1).map(([code, matches]) => [code, matches[0]]))}
          offeringsByCourse={new Map()}
          activeAcademicCourseCodes={academicCourseCodes}
          onCourse={onCourse}
          searchQuery={query}
          initialFilter="all"
        />
      ) : mode === "mine" ? (
        <section className={courseStyles.results} aria-labelledby="my-course-title">
          <header className={courseStyles.resultsHeader}>
            <div>
              <span>{academicSnapshot ? "正式教务" : "本机课表"}</span>
              <h2 id="my-course-title">我的课程</h2>
            </div>
            <strong>
              {(academicSnapshot?.sections.length ?? 0) + manualCourseGroups.size} 门
            </strong>
          </header>
          <div className={courseStyles.myCourseRows}>
            {(academicSnapshot?.sections ?? [])
              .filter(
                (section) =>
                  scoreCourseSearch({ id: section.courseCode, title: section.courseName, teachers: section.teachers }, query) >= 0,
              )
              .map((section) => {
                const catalogCourse = uniqueCatalogCourse(section.courseCode);
                return (
                  <article key={section.id}>
                    <span>正式教务 · {section.sectionCode || "教学班未标注"}</span>
                    <h3>{section.courseName}</h3>
                    <p>
                      {section.courseCode}
                      {section.teachers.length ? ` · ${section.teachers.join(" / ")}` : ""}
                    </p>
                    <div>
                      {section.meetings.length
                        ? section.meetings.map((meeting) => (
                            <small key={meeting.id}>
                              {weekdayLabels[meeting.weekday % 7]} {meeting.timeText} · {[meeting.building, meeting.room].filter(Boolean).join(" ") || "地点待定"} · {meeting.weekText || "周次待定"}
                            </small>
                          ))
                        : <small>上课时间待定</small>}
                    </div>
                    {catalogCourse && (
                      <button onClick={() => onCourse(catalogCourse)}>课程详情</button>
                    )}
                  </article>
                );
              })}
            {[...manualCourseGroups.entries()]
              .filter(([, meetings]) => {
                const course = courses.get(meetings[0]?.courseId);
                return scoreCourseSearch(course ?? { id: meetings[0]?.courseId ?? "", title: meetings[0]?.title ?? "" }, query) >= 0;
              })
              .map(([courseId, meetings]) => {
                const course = courses.get(courseId);
                return (
                  <article key={`manual-${courseId}`}>
                    <span>手动加入课表</span>
                    <h3>{course?.title || meetings[0]?.title || courseId}</h3>
                    <p>{courseId}</p>
                    <div>
                      {meetings.map((meeting) => (
                        <small key={meeting.id}>
                          {weekdayLabels[meeting.weekday % 7]} {meeting.timeText} · {meeting.building}{meeting.room}
                        </small>
                      ))}
                    </div>
                    {course && <button onClick={() => onCourse(course)}>课程详情</button>}
                  </article>
                );
              })}
          </div>
          {!academicSnapshot?.sections.length && !manualCourseGroups.size && (
            <div className={courseStyles.emptyState}>
              <strong>还没有本学期课程</strong>
              <p>可以导入教务课表，也可以去课程库手动选课。</p>
              <div>
                <button onClick={onAcademicImport}>导入教务数据</button>
                <button onClick={() => selectTab("catalog")}>浏览课程库</button>
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className={courseStyles.catalogArea} aria-labelledby="catalog-title">
          <form className={courseStyles.filters} onSubmit={(event) => event.preventDefault()}>
            <label>
              <span>学院</span>
              <select
                value={college}
                onChange={(event) => {
                  setCollege(event.target.value);
                  setMajorId("");
                  setShowAll(false);
                }}
              >
                <option value="">全部学院</option>
                {data.colleges.map((item) => (
                  <option key={item.name} value={item.name}>{item.name}</option>
                ))}
              </select>
            </label>
            <label>
              <span>专业</span>
              <select
                value={majorId}
                onChange={(event) => {
                  setMajorId(event.target.value);
                  setShowAll(false);
                }}
              >
                <option value="">全部专业</option>
                {collegeMajors.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
            <fieldset>
              <legend>年级</legend>
              {[0, 1, 2, 3, 4].map((item) => (
                <button
                  type="button"
                  key={item}
                  aria-pressed={year === item}
                  onClick={() => {
                    setYear(item);
                    setShowAll(false);
                  }}
                >
                  {item === 0 ? "全部" : `大${"一二三四"[item - 1]}`}
                </button>
              ))}
            </fieldset>
          </form>
          <header className={courseStyles.resultsHeader}>
            <div>
              <span>课程库</span>
              <h2 id="catalog-title">
                {majorId
                  ? data.majors.find((item) => item.id === majorId)?.name
                  : college || "全校课程"}
              </h2>
            </div>
            <div className={courseStyles.rankSwitch} aria-label="课程排序">
              <button
                aria-pressed={ranking === "personal"}
                onClick={() => setRanking("personal")}
              >
                与我相关
              </button>
              <button
                aria-pressed={ranking === "all"}
                onClick={() => setRanking("all")}
              >
                全校相关
              </button>
            </div>
          </header>
          <p className={courseStyles.resultCount} aria-live="polite">
            {catalogItems.length} 门课程
          </p>
          <div className={courseStyles.courseRows}>
            {visibleCatalogItems.map((course) => {
              const code = normalizeCourseCode(course.id);
              const isCurrent = academicCourseCodes.has(code);
              const isPlan = planCourseCodes.has(code);
              return (
                <article key={course.id}>
                  <i aria-hidden="true">{courseMark(course.title)}</i>
                  <div>
                    <span>{course.property || course.category || "课程"}</span>
                    <strong>{course.title}</strong>
                    <p>
                      {course.id}
                      {course.teachers.length ? ` · ${course.teachers.slice(0, 2).join(" / ")}` : ""}
                    </p>
                  </div>
                  <b data-current={isCurrent || undefined}>
                    {isCurrent ? "本学期" : isPlan ? "培养方案" : ""}
                  </b>
                  <button onClick={() => onCourse(course)}>查看课程</button>
                </article>
              );
            })}
          </div>
          {!catalogItems.length && (
            <p className={courseStyles.empty}>没有找到课程，试试清空筛选或换个关键词。</p>
          )}
          {!showAll && catalogItems.length > visibleCatalogItems.length && (
            <button
              className={courseStyles.moreButton}
              onClick={() => setShowAll(true)}
            >
              显示其余 {catalogItems.length - visibleCatalogItems.length} 门
            </button>
          )}
        </section>
      )}
      </>}
      </section>
    </div>
  );
}

function academicImportErrorMessage(code: string) {
  const messages: Record<string, string> = {
    academic_credentials_invalid: "请填写完整的教务账号和密码。",
    academic_invalid_credentials: "教务账号或密码不正确。",
    academic_sms_invalid: "短信验证码不正确或已经失效。",
    academic_sms_destination_invalid: "请填写正确的手机号。",
    academic_sms_phone_invalid: "手机号与学校账号绑定信息不一致。",
    academic_sms_phone_unavailable: "学校账号没有可用手机号，请先在统一用户中心补充。",
    academic_sms_not_sent: "请先获取短信验证码。",
    academic_sms_send_failed: "学校短信验证码暂时发送失败，请稍后重试。",
    academic_sso_verification_invalid: "请先完成学校拼图验证。",
    academic_sso_protocol_changed: "暂时无法完成学校登录，请稍后再试。",
    academic_transaction_expired: "本次教务登录已经超时，请重新连接。",
    academic_additional_auth_required:
      "学校要求额外验证，目前还不支持这一步，暂时无法导入。",
    academic_session_not_ready:
      "VPN 已登录，但教务系统没有返回课表，请稍后再试。",
    academic_format_changed:
      "课表暂时读不完整，本次未导入，已有课表未改动。",
    academic_exam_format_changed:
      "考试安排暂时读不完整。课表照常导入，考试标为未同步。",
    academic_exam_unavailable:
      "暂时连不上考试查询。课表照常导入，考试标为未同步。",
    academic_plan_not_found: "当前学生账号没有可读取的培养方案。",
    academic_plan_format_changed:
      "培养方案暂时读不完整，本次未更新培养方案。",
    academic_plan_unavailable:
      "暂时连不上培养方案查询，课表和考试会继续导入。",
    academic_protocol_changed:
      "暂时无法完成学校登录，请稍后再试。",
    academic_timetable_empty: "教务系统返回的本学期课表为空。",
    academic_upstream_timeout: "学校系统响应超时，请稍后再试。",
    academic_upstream_unavailable: "学校 VPN 或教务系统当前不可用。",
    academic_rate_limit_exceeded: "尝试次数较多，请五分钟后再试。",
    academic_import_unavailable: "教务导入暂不可用，请稍后再试。",
    academic_request_invalid: "本次导入请求已失效，请重新连接。",
    academic_response_invalid: "学校登录后的跳转异常，请重新连接后再试。",
    academic_login_failed: "学校没有确认登录，请重新连接。",
    untrusted_origin: "当前页面无法发起教务导入，请刷新后重试。",
    academic_import_failed: "服务返回了无法识别的结果，请重新连接。",
  };
  return messages[code] ?? "导入没有完成，请稍后重试。";
}

type AcademicSsoChallenge = {
  backgroundImage: string;
  pieceImage: string;
  width: number;
  height: number;
  pieceWidth: number;
  maxOffset: number;
};

type AcademicImportWarning =
  | "academic_exam_format_changed"
  | "academic_exam_unavailable"
  | "academic_plan_not_found"
  | "academic_plan_format_changed"
  | "academic_plan_unavailable";

function AcademicImportDialog({
  existing,
  onClose,
  onImported,
}: {
  existing?: AcademicSnapshot;
  onClose: () => void;
  onImported: (result: {
    snapshot: AcademicSnapshot;
    trainingPlan: AcademicTrainingPlan | null;
    schoolAccount: string;
    warning?: AcademicImportWarning;
    warnings?: AcademicImportWarning[];
  }) => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [transactionId, setTransactionId] = useState("");
  const [maskedPhone, setMaskedPhone] = useState("");
  const [smsDestination, setSmsDestination] = useState<"" | "enter" | "choose">("");
  const [smsPhone, setSmsPhone] = useState("");
  const [smsPhoneIndex, setSmsPhoneIndex] = useState("0");
  const [phoneOptions, setPhoneOptions] = useState<
    Array<{ index: number; label: string }>
  >([]);
  const [ssoChallenge, setSsoChallenge] = useState<AcademicSsoChallenge>();
  const [ssoOffset, setSsoOffset] = useState(0);
  const [ssoTouched, setSsoTouched] = useState(false);
  const [importRetryAvailable, setImportRetryAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");

  async function submit(
    endpoint:
      | "/api/auth/academic/connect"
      | "/api/auth/academic/sms/send"
      | "/api/auth/academic/sms"
      | "/api/auth/academic/sso",
    body: Record<string, string>,
  ) {
    setBusy(true);
    setFeedback("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = (await response.json()) as
        | {
            status: "sms_destination_required";
            transactionId: string;
            destination: "enter" | "choose";
            phoneOptions: Array<{ index: number; label: string }>;
          }
        | {
            status: "sms_required";
            transactionId: string;
            maskedPhone: string;
          }
        | {
            status: "sso_verification_required";
            transactionId: string;
            challenge: AcademicSsoChallenge;
            verificationFailed?: boolean;
          }
        | {
            status: "imported";
            snapshot: AcademicSnapshot;
            trainingPlan: AcademicTrainingPlan;
          }
        | {
            status: "partial_imported";
            snapshot: AcademicSnapshot;
            trainingPlan: AcademicTrainingPlan | null;
            warning: AcademicImportWarning;
            warnings?: AcademicImportWarning[];
          }
        | { error: string; retryable?: boolean; stage?: string };
      if (!response.ok || "error" in result) {
        const retryable = "error" in result && result.retryable === true;
        const errorCode =
          "error" in result ? result.error : "academic_import_failed";
        if (
          errorCode === "academic_transaction_expired" ||
          errorCode === "academic_request_invalid"
        ) {
          restart();
          setFeedback(academicImportErrorMessage(errorCode));
          return;
        }
        const importStageReached =
          "stage" in result &&
          [
            "timetable_fetch",
            "timetable_parse",
            "exam_fetch",
            "exam_parse",
            "plan_fetch",
            "plan_parse",
          ].includes(
            result.stage ?? "",
          );
        if (retryable && ssoChallenge && importStageReached) {
          setSsoChallenge(undefined);
          setImportRetryAvailable(true);
        } else {
          setImportRetryAvailable(ssoChallenge ? false : retryable);
        }
        setFeedback(
          retryable && ssoChallenge && importStageReached
            ? `${academicImportErrorMessage(errorCode)} 学校登录仍有效，可直接重试读取。`
            : retryable && ssoChallenge
            ? "学校验证请求中断，请再提交一次拼图。"
            : retryable
            ? "学校登录仍有效，可直接重试读取。"
            : academicImportErrorMessage(errorCode),
        );
        return;
      }
      if (result.status === "sms_destination_required") {
        setImportRetryAvailable(false);
        setTransactionId(result.transactionId);
        setSmsDestination(result.destination);
        setPhoneOptions(result.phoneOptions);
        setSmsPhone("");
        setSmsPhoneIndex(String(result.phoneOptions[0]?.index ?? 0));
        setSmsCode("");
        return;
      }
      if (result.status === "sms_required") {
        setImportRetryAvailable(false);
        setTransactionId(result.transactionId);
        setSmsDestination("");
        setMaskedPhone(result.maskedPhone);
        setSmsCode("");
        return;
      }
      if (result.status === "sso_verification_required") {
        setImportRetryAvailable(false);
        setTransactionId(result.transactionId);
        setSmsDestination("");
        setSsoChallenge(result.challenge);
        setSsoOffset(0);
        setSsoTouched(false);
        setFeedback(
          result.verificationFailed ? "位置没有对齐，请再试一次。" : "",
        );
        return;
      }
      if (result.status === "partial_imported") {
        onImported({
          snapshot: result.snapshot,
          trainingPlan: result.trainingPlan,
          schoolAccount: username.trim(),
          warning: result.warning,
          warnings: result.warnings,
        });
        return;
      }
      onImported({
        snapshot: result.snapshot,
        trainingPlan: result.trainingPlan,
        schoolAccount: username.trim(),
      });
    } catch {
      setFeedback("网络连接中断，教务密码没有保存，请重新尝试。");
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  function restart() {
    setTransactionId("");
    setSmsDestination("");
    setMaskedPhone("");
    setSmsPhone("");
    setSmsPhoneIndex("0");
    setPhoneOptions([]);
    setSsoChallenge(undefined);
    setSsoOffset(0);
    setSsoTouched(false);
    setSmsCode("");
    setImportRetryAvailable(false);
    setFeedback("");
  }

  return (
    <div
      className="modal-backdrop academic-import-backdrop"
      onMouseDown={() => !busy && onClose()}
    >
      <section
        className="academic-import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="academic-import-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <span>教务导入</span>
            <h2 id="academic-import-title">
              {ssoChallenge
                ? "完成学校验证"
                : smsDestination
                ? "选择短信号码"
                : transactionId
                  ? importRetryAvailable
                    ? "继续读取教务数据"
                    : "输入短信验证码"
                  : "导入教务数据"}
            </h2>
          </div>
          <button onClick={onClose} disabled={busy} aria-label="关闭教务导入">
            ×
          </button>
        </header>

        {!transactionId ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit("/api/auth/academic/connect", {
                username,
                password,
              });
            }}
          >
            {existing && (
              <p className="academic-import-current">
                当前：{existing.academicYear} {existing.termLabel} ·{" "}
                {existing.sections.length} 门课 · {academicMeetingCount(existing)} 个时段 · {existing.examStatus ? (existing.examStatus === "stale" ? "考试未更新" : "考试未同步") : `${existing.exams.length} 项考试`}
              </p>
            )}
            <FormField label="教务账号" hint="填写学校学号，不是本站用户名。">
              <input
                name="academic-username"
                autoComplete="off"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                maxLength={80}
                required
              />
            </FormField>
            <FormField
              label="教务密码"
              hint="仅用于本次导入，不会保存。"
            >
              <input
                name="academic-password"
                type="password"
                autoComplete="off"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                maxLength={256}
                required
              />
            </FormField>
            {feedback && <p className="academic-import-error" role="alert">{feedback}</p>}
            <button type="submit" disabled={busy || !username.trim() || !password}>
              {busy ? "正在登录并读取教务…" : existing ? "更新教务数据" : "登录并自动导入"}
            </button>
            <small className="academic-import-note">
              通过学校 VPN 登录，可能需要短信或拼图验证。本站只保存课表、考试和培养方案。
            </small>
          </form>
        ) : smsDestination ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit("/api/auth/academic/sms/send", {
                transactionId,
                ...(smsDestination === "enter"
                  ? { phone: smsPhone }
                  : { phoneIndex: smsPhoneIndex }),
              });
            }}
          >
            <p className="academic-import-current">
              {smsDestination === "enter"
                ? "学校账号未返回绑定号码，请填写接收验证码的手机号。"
                : "选择一个学校账号中的号码。"}
            </p>
            {smsDestination === "enter" ? (
              <FormField
                label="手机号"
                hint="仅用于本次学校验证，不会保存。"
              >
                <input
                  name="academic-sms-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={smsPhone}
                  onChange={(event) => setSmsPhone(event.target.value.slice(0, 30))}
                  maxLength={30}
                  required
                  autoFocus
                />
              </FormField>
            ) : (
              <FormField label="接收号码">
                <select
                  name="academic-sms-phone-option"
                  value={smsPhoneIndex}
                  onChange={(event) => setSmsPhoneIndex(event.target.value)}
                  autoFocus
                >
                  {phoneOptions.map((option) => (
                    <option key={option.index} value={option.index}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </FormField>
            )}
            {feedback && <p className="academic-import-error" role="alert">{feedback}</p>}
            <button
              type="submit"
              disabled={
                busy ||
                (smsDestination === "enter"
                  ? smsPhone.trim().length < 6
                  : phoneOptions.length === 0)
              }
            >
              {busy ? "正在发送…" : "发送验证码"}
            </button>
            <button
              className="academic-import-restart"
              type="button"
              disabled={busy}
              onClick={restart}
            >
              返回重新登录
            </button>
          </form>
        ) : ssoChallenge ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit("/api/auth/academic/sso", {
                transactionId,
                verifyCode: String(ssoOffset),
              });
            }}
          >
            <p className="academic-import-current">
              拖动拼图，使图块对准缺口。
            </p>
            <div
              className="academic-sso-puzzle"
              style={
                {
                  "--academic-piece-left": `${(ssoOffset / ssoChallenge.width) * 100}%`,
                  "--academic-piece-width": `${(ssoChallenge.pieceWidth / ssoChallenge.width) * 100}%`,
                  aspectRatio: `${ssoChallenge.width} / ${ssoChallenge.height}`,
                } as CSSProperties
              }
            >
              {/* The school returns short-lived data URLs that cannot use the image optimizer. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ssoChallenge.backgroundImage} alt="学校验证拼图" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="academic-sso-piece"
                src={ssoChallenge.pieceImage}
                alt=""
              />
            </div>
            <label className="academic-sso-slider">
              <span>拖动图块</span>
              <input
                type="range"
                min="0"
                max={ssoChallenge.maxOffset}
                step="1"
                value={ssoOffset}
                onChange={(event) => {
                  setSsoOffset(Number(event.target.value));
                  setSsoTouched(true);
                }}
                aria-label="拖动拼图图块"
              />
            </label>
            {feedback && <p className="academic-import-error" role="alert">{feedback}</p>}
            <button type="submit" disabled={busy || !ssoTouched}>
              {busy ? "正在验证并读取…" : "验证并完成导入"}
            </button>
            <button
              className="academic-import-restart"
              type="button"
              disabled={busy}
              onClick={restart}
            >
              返回重新登录
            </button>
          </form>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit("/api/auth/academic/sms", {
                transactionId,
                ...(importRetryAvailable ? {} : { code: smsCode }),
              });
            }}
          >
            <p className="academic-import-current">
              学校已向 {maskedPhone || "绑定手机"} 发送验证码。
            </p>
            {!importRetryAvailable && (
              <FormField label="短信验证码">
                <input
                  name="academic-sms"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={smsCode}
                  onChange={(event) =>
                    setSmsCode(event.target.value.replace(/\D/gu, "").slice(0, 8))
                  }
                  minLength={4}
                  maxLength={8}
                  required
                  autoFocus
                />
              </FormField>
            )}
            {feedback && <p className="academic-import-error" role="alert">{feedback}</p>}
            <button
              type="submit"
              disabled={busy || (!importRetryAvailable && smsCode.length < 4)}
            >
              {busy
                ? "正在读取教务数据…"
                : importRetryAvailable
                  ? "直接重试读取"
                  : "验证并完成导入"}
            </button>
            <button
              className="academic-import-restart"
              type="button"
              disabled={busy}
              onClick={restart}
            >
              返回重新登录
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

function AcademicScheduleCard({ schedule }: { schedule: Schedule }) {
  return (
    <article className={`academic-schedule-card ${scheduleStyles.lesson}`} aria-label={`教务导入：${schedule.title}`} title={`教务导入 · ${schedule.building}${schedule.room}`}>
      <strong>{schedule.title}</strong>
      <small className={scheduleStyles.room}>{schedule.building.split(" · ").at(-1)}{schedule.room}</small>
      {schedule.teacher && <span className={scheduleStyles.teacher}>{schedule.teacher}</span>}
      <small className={scheduleStyles.weeks}>{scheduleWeeksLabel(schedule)}</small>
    </article>
  );
}

function DraggableScheduleCard({
  catalogId,
  schedule,
  onOpen,
  onRemove,
}: {
  catalogId: string;
  schedule: Schedule;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    isDragging,
  } = useDraggable({ id: `schedule:${schedule.id}` });
  const style: CSSProperties | undefined = transform
    ? {
        transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`,
      }
    : undefined;
  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`draggable-schedule ${scheduleStyles.lesson} ${isDragging ? "dragging" : ""}`}
      aria-label={`手动添加：${schedule.title}`}
      title={`手动添加 · ${schedule.building}${schedule.room}`}
    >
      <button
        className="schedule-card-main"
        ref={setActivatorNodeRef}
        onClick={onOpen}
        {...attributes}
        {...listeners}
      >
        <strong>{schedule.title}</strong>
        <small className={scheduleStyles.room}>
          {schedule.building}
          {schedule.room}
        </small>
      </button>
      {schedule.teacher && (
        <TeacherRecordLink
          className="schedule-card-teacher-link"
          catalogId={catalogId}
          scheduleId={schedule.id}
          teacherName={schedule.teacher}
        />
      )}
      <small className={scheduleStyles.weeks}>{scheduleWeeksLabel(schedule)}</small>
      <button
        className="schedule-card-remove"
        data-export-ignore="true"
        onClick={(event) => {
          event.stopPropagation();
          onRemove();
        }}
        aria-label={`从课表移除 ${schedule.title}`}
      >
        移除
      </button>
    </article>
  );
}

function ScheduleTrash({ active }: { active: boolean }) {
  const { isOver, setNodeRef } = useDroppable({ id: "schedule-trash" });
  return (
    <div
      ref={setNodeRef}
      className={`schedule-trash ${active ? "visible" : ""} ${isOver ? "over" : ""}`}
      aria-hidden={!active}
    >
      <i>×</i>
      <span>{isOver ? "松手移除" : "拖到这里移除"}</span>
    </div>
  );
}

type TrainingPlanFilter = "current" | "pending" | "completed" | "all";

function TrainingPlanWindow({
  trainingPlan,
  academicSnapshot,
  coursesByCode,
  offeringsByCourse,
  activeAcademicCourseCodes,
  onCourse,
  onAdd,
  searchQuery,
  initialFilter,
}: {
  trainingPlan: AcademicTrainingPlan;
  academicSnapshot?: AcademicSnapshot;
  coursesByCode: Map<string, Course>;
  offeringsByCourse: Map<string, Schedule[]>;
  activeAcademicCourseCodes: Set<string>;
  onCourse: (course: Course) => void;
  onAdd?: (id: string) => void;
  searchQuery?: string;
  initialFilter?: TrainingPlanFilter;
}) {
  const rootCategoryCodes = trainingPlan.categories
    .filter((category) => !category.parentCode && !/通识|公共选修|全校选修/.test(category.name))
    .map((category) => category.code);
  const [expanded, setExpanded] = useState(true);
  const [filter, setFilter] = useState<TrainingPlanFilter>(() =>
    initialFilter ?? (activeAcademicCourseCodes.size ? "current" : "pending"),
  );
  const [localPlanQuery, setPlanQuery] = useState("");
  const planQuery = searchQuery ?? localPlanQuery;
  const [openCategoryCodes, setOpenCategoryCodes] = useState<Set<string>>(
    () => new Set(rootCategoryCodes.slice(0, 1)),
  );
  const filterCounts = useMemo(() => {
    const counts = {
      current: 0,
      pending: 0,
      completed: 0,
      all: trainingPlan.courses.length,
    };
    for (const course of trainingPlan.courses) {
      const current = activeAcademicCourseCodes.has(
        normalizeCourseCode(course.courseCode),
      );
      const completed = course.completionStatus === "passed";
      if (current) counts.current += 1;
      if (completed) counts.completed += 1;
      if (!current && !completed) counts.pending += 1;
    }
    return counts;
  }, [activeAcademicCourseCodes, trainingPlan.courses]);
  const filteredCourses = useMemo(() => {
    const needle = normalize(planQuery);
    return trainingPlan.courses.filter((course) => {
      const current = activeAcademicCourseCodes.has(
        normalizeCourseCode(course.courseCode),
      );
      const completed = course.completionStatus === "passed";
      const matchesFilter =
        filter === "all" ||
        (filter === "current" && current) ||
        (filter === "completed" && completed) ||
        (filter === "pending" && !current && !completed);
      return (
        matchesFilter &&
        (!needle || scoreCourseSearch({ id: course.courseCode, title: course.courseName }, planQuery) >= 0 || normalize(course.categoryName).includes(needle))
      );
    });
  }, [activeAcademicCourseCodes, filter, planQuery, trainingPlan.courses]);
  const categoryTree = useMemo(() => {
    const categoryByCode = new Map(
      trainingPlan.categories.map((category) => [category.code, category]),
    );
    const childrenByParent = new Map<
      string | null,
      AcademicTrainingPlan["categories"]
    >();
    for (const category of trainingPlan.categories) {
      const parentCode =
        category.parentCode && categoryByCode.has(category.parentCode)
          ? category.parentCode
          : null;
      const siblings = childrenByParent.get(parentCode);
      if (siblings) siblings.push(category);
      else childrenByParent.set(parentCode, [category]);
    }
    const coursesByCategory = new Map<
      string,
      AcademicTrainingPlan["courses"]
    >();
    for (const course of filteredCourses) {
      const grouped = coursesByCategory.get(course.categoryCode);
      if (grouped) grouped.push(course);
      else coursesByCategory.set(course.categoryCode, [course]);
    }
    const countByCode = new Map<string, number>();
    function countCourses(code: string, visiting = new Set<string>()): number {
      if (countByCode.has(code)) return countByCode.get(code) ?? 0;
      if (visiting.has(code)) return 0;
      const nextVisiting = new Set(visiting).add(code);
      const count =
        (coursesByCategory.get(code)?.length ?? 0) +
        (childrenByParent.get(code) ?? []).reduce(
          (total, child) => total + countCourses(child.code, nextVisiting),
          0,
        );
      countByCode.set(code, count);
      return count;
    }
    for (const category of trainingPlan.categories) countCourses(category.code);
    return {
      childrenByParent,
      coursesByCategory,
      countByCode,
      roots: childrenByParent.get(null) ?? [],
    };
  }, [filteredCourses, trainingPlan.categories]);
  const earnedCredits = trainingPlan.earnedCredits ?? null;
  const progress =
    earnedCredits === null
      ? 0
      : Math.min(
          100,
          Math.max(0, (earnedCredits / trainingPlan.requiredCredits) * 100),
        );
  const planTerm = academicSnapshot
    ? `${academicSnapshot.academicYear} ${academicSnapshot.termLabel}`
    : "当前学期未同步";
  const filterLabels: Array<{
    id: TrainingPlanFilter;
    label: string;
  }> = [
    { id: "current", label: "本学期" },
    { id: "pending", label: "待选" },
    { id: "completed", label: "已修" },
    { id: "all", label: "全部" },
  ];

  function toggleCategory(code: string) {
    setOpenCategoryCodes((current) => {
      const next = new Set(current);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  function renderPlanCourse(
    planCourse: AcademicTrainingPlan["courses"][number],
  ) {
    const normalizedCode = normalizeCourseCode(planCourse.courseCode);
    const catalogCourse = coursesByCode.get(normalizedCode);
    const offerings = catalogCourse
      ? offeringsByCourse.get(catalogCourse.id) ?? []
      : [];
    const sectionIds = [
      ...new Set(offerings.map((item) => item.sectionId ?? item.id)),
    ];
    const isCurrent = activeAcademicCourseCodes.has(normalizedCode);
    const status = planCourse.completionStatus ?? "unknown";
    const statusLabel = {
      passed: "已修",
      in_progress: "在修",
      failed: "未通过",
      not_taken: "未修",
      unknown: "待确认",
    }[status];
    const attributeLabel = {
      required: "必修",
      limited: "限选",
      elective: "选修",
      unknown: "性质待确认",
    }[planCourse.attribute];
    return (
      <article
        className={academicStyles.planCourse}
        key={`${planCourse.categoryCode}\u0000${planCourse.courseCode}`}
      >
        {catalogCourse ? (
          <button
            className={academicStyles.planCourseMain}
            onClick={() => onCourse(catalogCourse)}
          >
            <strong>{planCourse.courseName}</strong>
            <span>
              {planCourse.courseCode} · {formatPlanCredits(planCourse.credits)} ·{" "}
              {attributeLabel}
            </span>
            {planCourse.completedTerm && (
              <small>修读于 {planCourse.completedTerm}</small>
            )}
          </button>
        ) : (
          <div className={academicStyles.planCourseMain}>
            <strong>{planCourse.courseName}</strong>
            <span>
              {planCourse.courseCode} · {formatPlanCredits(planCourse.credits)} ·{" "}
              {attributeLabel}
            </span>
            {planCourse.completedTerm && (
              <small>修读于 {planCourse.completedTerm}</small>
            )}
          </div>
        )}
        <div className={academicStyles.planCourseAction}>
          <small data-status={status}>{statusLabel}</small>
          {isCurrent ? (
            <span>本学期</span>
          ) : status === "passed" ? (
            <span>已完成</span>
          ) : offerings.length && catalogCourse && onAdd ? (
            <button
              onClick={() => {
                if (sectionIds.length > 1) {
                  onCourse(catalogCourse);
                  return;
                }
                offerings.forEach((item) => onAdd(item.id));
              }}
              aria-label={
                sectionIds.length > 1
                  ? `选择${planCourse.courseName}的教学班`
                  : `将${planCourse.courseName}加入${academicSnapshot ? "选课方案" : "课表"}`
              }
            >
              {sectionIds.length > 1 ? `${sectionIds.length} 个班` : academicSnapshot ? "加入方案" : "加入课表"}
            </button>
          ) : (
            <span className={academicStyles.mutedAction}>本学期未开</span>
          )}
        </div>
      </article>
    );
  }

  function renderCategory(
    category: AcademicTrainingPlan["categories"][number],
    depth = 0,
  ): ReactNode {
    const count = categoryTree.countByCode.get(category.code) ?? 0;
    const children = (categoryTree.childrenByParent.get(category.code) ?? []).filter(
      (child) =>
        (categoryTree.countByCode.get(child.code) ?? 0) > 0 ||
        (filter === "all" && !planQuery.trim()),
    );
    const directCourses =
      categoryTree.coursesByCategory.get(category.code) ?? [];
    const showEmpty = filter === "all" && !planQuery.trim();
    if (!count && !showEmpty) return null;
    const hasContents = directCourses.length > 0 || children.length > 0;
    const isOpen = Boolean(planQuery.trim()) || openCategoryCodes.has(category.code);
    const categoryEarnedCredits = category.earnedCredits ?? null;
    const categoryRequiredCredits = category.requiredCredits ?? null;
    const creditLabel =
      categoryEarnedCredits !== null && categoryRequiredCredits !== null
        ? `已修 ${formatPlanCredits(categoryEarnedCredits)} / ${formatPlanCredits(categoryRequiredCredits)}`
        : categoryEarnedCredits !== null
          ? `已修 ${formatPlanCredits(categoryEarnedCredits)}`
          : categoryRequiredCredits !== null
            ? `要求 ${formatPlanCredits(categoryRequiredCredits)}`
            : "学分要求未单列";
    return (
      <section
        className={academicStyles.planGroup}
        key={category.code}
        style={{ "--plan-depth": depth } as CSSProperties}
      >
        <button
          className={academicStyles.planGroupToggle}
          onClick={() => hasContents && toggleCategory(category.code)}
          aria-expanded={hasContents ? isOpen : undefined}
          disabled={!hasContents}
        >
          <span>
            <strong>{category.name}</strong>
            <small>{creditLabel}</small>
          </span>
          <span>
            {count} 门 <b aria-hidden="true">{isOpen ? "−" : "+"}</b>
          </span>
        </button>
        {hasContents && isOpen && (
          <div className={academicStyles.planGroupBody}>
            {directCourses.map(renderPlanCourse)}
            {children.map((child) => renderCategory(child, depth + 1))}
          </div>
        )}
      </section>
    );
  }

  return (
    <section
      className={academicStyles.planWindow}
      aria-labelledby="plan-window-title"
      data-testid="training-plan-window"
    >
      <header className={academicStyles.planHeader}>
        <div>
          <span>培养方案 · {planTerm}</span>
          <h2 id="plan-window-title">
            {trainingPlan.majorName || trainingPlan.planName}
          </h2>
          <p>
            {trainingPlan.cohortYear} 级 · {trainingPlan.courses.length} 门课程
          </p>
        </div>
        <button onClick={() => setExpanded((current) => !current)}>
          {expanded ? "收起" : "查看课程"}
        </button>
      </header>
      <div className={academicStyles.planProgress}>
        <div>
          <strong>{earnedCredits === null ? "—" : earnedCredits}</strong>
          <span>
            {earnedCredits === null ? "已修学分待学校返回" : "已修学分"}
          </span>
        </div>
        <div>
          <span>
            要求 {formatPlanCredits(trainingPlan.requiredCredits)}
          </span>
          <div
            className={academicStyles.creditRail}
            role={earnedCredits === null ? undefined : "progressbar"}
            aria-label={earnedCredits === null ? undefined : "培养方案学分进度"}
            aria-valuemin={earnedCredits === null ? undefined : 0}
            aria-valuemax={
              earnedCredits === null ? undefined : trainingPlan.requiredCredits
            }
            aria-valuenow={earnedCredits === null ? undefined : earnedCredits}
          >
            <i style={{ width: `${progress}%` }} />
          </div>
        </div>
      </div>
      {expanded && (
        <div className={academicStyles.planBody}>
          <div className={academicStyles.planTools}>
            <div role="group" aria-label="筛选培养方案课程">
              {filterLabels.map((item) => (
                <button
                  key={item.id}
                  className={filter === item.id ? academicStyles.activeFilter : ""}
                  onClick={() => setFilter(item.id)}
                  aria-pressed={filter === item.id}
                >
                  {item.label} <small>{filterCounts[item.id]}</small>
                </button>
              ))}
            </div>
            {searchQuery === undefined && <input
              type="search"
              value={planQuery}
              onChange={(event) => setPlanQuery(event.target.value)}
              aria-label="搜索培养方案课程"
              placeholder="课程名称或课程号"
            />}
          </div>
          <div className={academicStyles.planIndex}>
            {categoryTree.roots.some(
              (category) =>
                (categoryTree.countByCode.get(category.code) ?? 0) > 0 ||
                (filter === "all" && !planQuery.trim()),
            ) ? (
              categoryTree.roots.map((category) => renderCategory(category))
            ) : (
              <div className={academicStyles.planEmptyResult}>
                <strong>这里暂时没有课程</strong>
                <p>
                  {filter === "current"
                    ? "本学期课表中的课程没有匹配到培养方案；可以查看待选或全部课程。"
                    : "换一个筛选条件或课程关键词。"}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function SchedulePage({
  data,
  term,
  saved,
  setSaved,
  activePlan,
  activeSchedules,
  showPlanning,
  onPlanningChange,
  academicSnapshot,
  trainingPlan,
  courses,
  query,
  setQuery,
  onCourse,
  onAdd,
  onRemove,
  onSetup,
  onOpenCourses,
  onEditCalendar,
}: {
  data: SiteData;
  term: Term;
  saved: SavedState;
  setSaved: React.Dispatch<React.SetStateAction<SavedState>>;
  activePlan?: Plan;
  activeSchedules: Schedule[];
  showPlanning: boolean;
  onPlanningChange: (value: boolean) => void;
  academicSnapshot?: AcademicSnapshot;
  trainingPlan: AcademicTrainingPlan | null;
  courses: Map<string, Course>;
  query: string;
  setQuery: (v: string) => void;
  onCourse: (c: Course) => void;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
  onSetup: () => void;
  onOpenCourses: () => void;
  onEditCalendar: (request: CalendarEditorRequest) => void;
}) {
  const [finderMode, setFinderMode] = useState<"search" | "major" | "time">(
    "search",
  );
  const [finderCollege, setFinderCollege] = useState(
    saved.profile?.college ?? data.colleges[0]?.name ?? "",
  );
  const [finderMajor, setFinderMajor] = useState(
    saved.profile?.majorId ?? data.colleges[0]?.majorIds[0] ?? "",
  );
  const [finderYear, setFinderYear] = useState(
    Math.min(
      4,
      Math.max(1, saved.profile ? 2026 - saved.profile.entranceYear + 1 : 1),
    ),
  );
  const [finderWeekday, setFinderWeekday] = useState(
    Math.min(5, Math.max(1, new Date().getDay())),
  );
  const [finderBlock, setFinderBlock] = useState(currentBlock);
  const [visibleWindow, setVisibleWindow] = useState({ key: "", limit: 40 });
  const [exporting, setExporting] = useState(false);
  const [finderOpen, setFinderOpen] = useState(false);
  const [mobileScheduleView, setMobileScheduleView] = useState<
    "agenda" | "week"
  >("week");
  const [showFullWeek, setShowFullWeek] = useState(false);
  const todayWeekday = weekdayNumber(new Date());
  const visibleWeekdays = [1, 2, 3, 4, 5, 6, 7].filter((day) =>
    day <= 5 || showFullWeek || activeSchedules.some((item) => item.weekday === day) ||
    saved.activities.some((item) => activityOccursOn(item, eventWeekDate(day))),
  );
  const [draggingScheduleId, setDraggingScheduleId] = useState("");
  const [lastRemovedId, setLastRemovedId] = useState("");
  const sortedExams = useMemo(
    () =>
      academicSnapshot?.examStatus
        ? []
        : [...(academicSnapshot?.exams ?? [])].sort(
        (left, right) =>
          `${left.date}T${left.startTime || "00:00"}`.localeCompare(
            `${right.date}T${right.startTime || "00:00"}`,
          ),
        ),
    [academicSnapshot],
  );
  const timetableRef = useRef<HTMLElement>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 350, tolerance: 8 },
    }),
    useSensor(KeyboardSensor),
  );
  const offeringsByCourse = useMemo(() => {
    const grouped = new Map<string, Schedule[]>();
    for (const schedule of data.schedules) {
      if (schedule.term !== term) continue;
      const offerings = grouped.get(schedule.courseId);
      if (offerings) offerings.push(schedule);
      else grouped.set(schedule.courseId, [schedule]);
    }
    return grouped;
  }, [data.schedules, term]);
  const termScheduleIds = useMemo(() => new Set(
    data.schedules.filter((row) => row.term === term).map((row) => row.id),
  ), [data.schedules, term]);
  const coursesByCode = useMemo(
    () =>
      new Map(
        [...courses.values()].map((course) => [
          normalizeCourseCode(course.id),
          course,
        ]),
      ),
    [courses],
  );
  const finderKey = JSON.stringify([
    term,
    finderMode,
    finderBlock,
    finderCollege,
    finderMajor,
    finderWeekday,
    finderYear,
    query,
  ]);
  const visibleLimit =
    visibleWindow.key === finderKey ? visibleWindow.limit : 40;
  function resetFinderWindow() {
    setVisibleWindow({ key: "", limit: 40 });
  }
  const activeAcademicCourseCodes = useMemo(
    () =>
      new Set(
        (academicSnapshot?.sections ?? []).map((section) =>
          normalizeCourseCode(section.courseCode),
        ),
      ),
    [academicSnapshot],
  );
  const searchPool = data.courses.filter(
    (course) =>
      course.terms.includes(term) &&
      scoreCourseSearch(course, query) >= 0,
  ).sort((left, right) => scoreCourseSearch(right, query) - scoreCourseSearch(left, query));
  const majorCourseIds = new Set(
    data.majorCourses
      .filter(
        (item) =>
          item.term === term &&
          item.majorId === finderMajor &&
          item.year === finderYear,
      )
      .map((item) => item.courseId),
  );
  const timeCourseIds = new Set(
    data.schedules
      .filter(
        (item) =>
          item.term === term &&
          item.weekday === finderWeekday &&
          item.block === finderBlock,
      )
      .map((item) => item.courseId),
  );
  const poolAll = (
    finderMode === "search"
      ? searchPool
      : finderMode === "major"
        ? data.courses.filter((course) => majorCourseIds.has(course.id))
        : data.courses.filter((course) => timeCourseIds.has(course.id))
  );
  const pool = poolAll.slice(0, visibleLimit);
  const finderMajors = data.majors.filter(
    (item) => item.college === finderCollege,
  );
  const conflicts = new Set<string>();
  for (const item of activeSchedules)
    if (
      activeSchedules.some(
        (other) =>
          other.id !== item.id &&
          schedulesOverlap(item, other),
      )
    )
      conflicts.add(item.id);
  const mobileDays = Array.from({ length: 3 }, (_, index) => {
    const day = dateAtOffset(index);
    const weekday = weekdayNumber(day);
    const dateWeek = schoolWeek(day, term);
    return {
      iso: dateISO(day),
      label:
        index === 0
          ? "今天"
          : new Intl.DateTimeFormat("zh-CN", {
              month: "numeric",
              day: "numeric",
              weekday: "short",
            }).format(day),
      entries: [
        ...activeSchedules
          .filter(
            (item) =>
              item.weekday === weekday &&
              dateWeek.state === "active" &&
              scheduleOccursInWeek(item, dateWeek.week),
          )
          .map((item) => ({
            id: `course-${item.id}`,
            kind: "course" as const,
            block: item.block,
            title: item.title,
            meta: `${item.building}${item.room} · ${item.teacher || "教师未标注"}`,
            schedule: item,
          })),
        ...saved.activities
          .filter((item) => activityOccursOn(item, dateISO(day)))
          .map((item) => ({
            id: `activity-${item.id}`,
            kind: "activity" as const,
            block: item.block,
            title: item.title,
            meta: item.location || "个人日程",
            activity: item,
          })),
      ].sort((a, b) => activityStart(a.kind === "activity" ? a.activity : a.schedule) - activityStart(b.kind === "activity" ? b.activity : b.schedule)),
    };
  });
  const firstMappedClass = mobileDays.flatMap(day => day.entries)
    .find(entry => entry.kind === "course" && teachingHall(entry.schedule.building));
  function newPlan() {
    onPlanningChange(true);
    const id = `plan-${Date.now()}`;
    setSaved((state) => ({
      ...state,
      plans: [
        ...state.plans,
        {
          id,
          name: `课表方案 ${state.plans.length + 1}`,
          scheduleIds: activePlan?.scheduleIds ?? [],
        },
      ],
      activePlanId: id,
    }));
  }
  function removeSchedule(id: string) {
    onRemove(id);
    setLastRemovedId(id);
    window.setTimeout(
      () => setLastRemovedId((current) => (current === id ? "" : current)),
      4500,
    );
  }
  function handleDragStart(event: DragStartEvent) {
    const id = String(event.active.id).replace("schedule:", "");
    setDraggingScheduleId(id);
    if ("vibrate" in navigator) navigator.vibrate(12);
  }
  function handleDragEnd(event: DragEndEvent) {
    const id = String(event.active.id).replace("schedule:", "");
    setDraggingScheduleId("");
    if (event.over?.id === "schedule-trash") {
      removeSchedule(id);
      if ("vibrate" in navigator) navigator.vibrate([22, 30, 22]);
    }
  }
  function undoRemove() {
    if (!lastRemovedId) return;
    onAdd(lastRemovedId);
    setLastRemovedId("");
  }
  async function exportTimetable() {
    if (!timetableRef.current || exporting) return;
    setExporting(true);
    try {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const { toPng } = await import("html-to-image");
      const dataUrl = await toPng(timetableRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: "#f2eee6",
        filter: (node) =>
          !(node instanceof HTMLElement) ||
          node.dataset.exportIgnore !== "true",
      });
      const link = document.createElement("a");
      link.download = `${academicSnapshot && !showPlanning ? "教务课表" : activePlan?.name ?? "我的课表"}-${todayISO()}.png`;
      link.href = dataUrl;
      link.click();
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className={`page-wrap schedule-page clean-workspace ${scheduleStyles.workspace}`}>
      <header className="workspace-heading">
        <div>
          <h1>我的课表</h1>
          <p>
            {academicSnapshot
              ? `${academicSnapshot.academicYear} ${academicSnapshot.termLabel} · ${showPlanning ? "选课预览，不代表教务选课结果" : "教务导入"}`
              : saved.profile?.className || "还没导入教务课表，也可以手动选课。"}
          </p>
        </div>
        <div className="schedule-heading-actions">
          <button onClick={onOpenCourses}>课程中心</button>
          <button onClick={() => onEditCalendar({ kind: "activity" })}>
            ＋ 添加日程
          </button>
          <button onClick={() => onEditCalendar({ kind: "assignment" })}>
            ＋ 添加作业
          </button>
          <button className="secondary" onClick={onSetup}>
            选择班级
          </button>
        </div>
      </header>
      <div className="plan-tabs">
        {academicSnapshot && (
          <button className={!showPlanning ? "active" : ""} aria-pressed={!showPlanning} onClick={() => onPlanningChange(false)}>
            教务课表
          </button>
        )}
        {saved.plans.map((plan) => (
          <button
            key={plan.id}
            className={showPlanning && saved.activePlanId === plan.id ? "active" : ""}
            aria-pressed={showPlanning && saved.activePlanId === plan.id}
            onClick={() => {
              onPlanningChange(true);
              setSaved((state) => ({ ...state, activePlanId: plan.id }));
            }}
          >
            {academicSnapshot && plan.name === "默认课表" ? "手动选课" : plan.name}
            <small>{plan.scheduleIds.filter((id) => termScheduleIds.has(id)).length}</small>
          </button>
        ))}
        <button onClick={newPlan}>＋ 新建方案</button>
      </div>
      {finderOpen && (
        <button
          className="finder-backdrop"
          onClick={() => setFinderOpen(false)}
          aria-label="关闭找课程"
        />
      )}
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragCancel={() => setDraggingScheduleId("")}
        onDragEnd={handleDragEnd}
      >
        <div className="lineup-workspace">
        <aside className={`course-pool finder-pool ${finderOpen ? "open" : ""}`}>
          <header>
            <div className="finder-title">
              <h2>找课程</h2>
              <button onClick={() => setFinderOpen(false)} aria-label="关闭">
                完成
              </button>
            </div>
            <div className="finder-tabs">
              <button
                className={finderMode === "search" ? "active" : ""}
                onClick={() => {
                  resetFinderWindow();
                  setFinderMode("search");
                }}
              >
                全校
              </button>
              <button
                className={finderMode === "major" ? "active" : ""}
                onClick={() => {
                  resetFinderWindow();
                  setFinderMode("major");
                }}
              >
                专业
              </button>
              <button
                className={finderMode === "time" ? "active" : ""}
                onClick={() => {
                  resetFinderWindow();
                  setFinderMode("time");
                }}
              >
                时间
              </button>
            </div>
            {finderMode === "search" && (
              <input
                aria-label="搜索全校课程"
                name="course-search"
                autoComplete="off"
                value={query}
                onChange={(event) => {
                  resetFinderWindow();
                  setQuery(event.target.value);
                }}
                placeholder="课程、简称或教师…"
              />
            )}
            {finderMode === "major" && (
              <div className="major-finder">
                <select
                  aria-label="选择学院"
                  name="finder-college"
                  value={finderCollege}
                  onChange={(event) => {
                    const value = event.target.value;
                    resetFinderWindow();
                    setFinderCollege(value);
                    setFinderMajor(
                      data.colleges.find((item) => item.name === value)
                        ?.majorIds[0] ?? "",
                    );
                  }}
                >
                  {data.colleges.map((item) => (
                    <option key={item.name}>{item.name}</option>
                  ))}
                </select>
                <select
                  aria-label="选择专业"
                  name="finder-major"
                  value={finderMajor}
                  onChange={(event) => {
                    resetFinderWindow();
                    setFinderMajor(event.target.value);
                  }}
                >
                  {finderMajors.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <div>
                  {[1, 2, 3, 4].map((item) => (
                    <button
                      key={item}
                      className={finderYear === item ? "active" : ""}
                      onClick={() => {
                        resetFinderWindow();
                        setFinderYear(item);
                      }}
                    >
                      大{"一二三四"[item - 1]}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {finderMode === "time" && (
              <div className="time-finder">
                <div>
                  {weekdayShort.slice(0, 5).map((item, index) => (
                    <button
                      key={item}
                      className={finderWeekday === index + 1 ? "active" : ""}
                      onClick={() => {
                        resetFinderWindow();
                        setFinderWeekday(index + 1);
                      }}
                    >
                      周{item}
                    </button>
                  ))}
                </div>
                <div>
                  {data.periods.map((item) => (
                    <button
                      key={item.block}
                      className={finderBlock === item.block ? "active" : ""}
                      onClick={() => {
                        resetFinderWindow();
                        setFinderBlock(item.block);
                      }}
                    >
                      {item.short}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <p>
              {finderMode === "search"
                ? `全校课程 · ${poolAll.length} 个结果`
                : finderMode === "major"
                  ? `大${"一二三四"[finderYear - 1]}课程 · ${poolAll.length} 个结果`
                  : `周${weekdayShort[finderWeekday - 1]} · ${data.periods[finderBlock - 1]?.short} · ${poolAll.length} 个结果`}
            </p>
          </header>
          <div>
            {pool.length ? (
              pool.map((course) => {
                const courseOfferings = offeringsByCourse.get(course.id) ?? [];
                const offerings =
                  finderMode === "time"
                    ? courseOfferings.filter(
                        (item) =>
                          item.weekday === finderWeekday &&
                          item.block === finderBlock,
                      )
                    : courseOfferings;
                const first = offerings[0];
                const sectionIds = [
                  ...new Set(
                    offerings.map((item) => item.sectionId ?? item.id),
                  ),
                ];
                const teacherCount = new Set(
                  offerings.flatMap(meetingTeachers),
                ).size;
                return (
                  <article key={course.id}>
                    <button
                      className="course-token"
                      onClick={() => onCourse(course)}
                    >
                      <i>{courseMark(course.title)}</i>
                      <span>
                        <strong>{course.title}</strong>
                        <small>
                          {first
                            ? `${sectionIds.length} 个教学班 · ${teacherCount || 1} 位教师`
                            : course.teachers.slice(0, 2).join(" / ") ||
                              course.id}
                        </small>
                      </span>
                    </button>
                    {first && (
                      <button
                        className="quick-add"
                        onClick={() => {
                          if (sectionIds.length > 1) {
                            onCourse(course);
                            return;
                          }
                          offerings.forEach((item) => onAdd(item.id));
                        }}
                        aria-label={
                          sectionIds.length > 1
                            ? `选择${course.title}的教师和教学班`
                            : `添加${course.title}`
                        }
                      >
                        {sectionIds.length > 1 ? "选" : "＋"}
                      </button>
                    )}
                  </article>
                );
              })
            ) : (
              <p className="pool-empty">没找到课程，换个关键词或条件试试。</p>
            )}
            {pool.length < poolAll.length && (
              <button
                className="load-more-courses"
                onClick={() =>
                  setVisibleWindow({ key: finderKey, limit: visibleLimit + 40 })
                }
              >
                再显示 40 门
                <small>
                  已显示 {pool.length} / {poolAll.length}
                </small>
              </button>
            )}
          </div>
        </aside>
        <section
          className={`timetable-panel ${exporting ? "export-canvas" : ""}`}
          ref={timetableRef}
        >
          <header>
            <div>
              <h2>{academicSnapshot ? showPlanning ? "选课预览" : "教务课表" : activePlan?.name ?? "我的课表"}</h2>
              {academicSnapshot && showPlanning && <small>含手动课程，不计入今日上课提醒。</small>}
            </div>
            <div className="timetable-tools">
              <p>
                {activeSchedules.length} 个课程时段 ·{" "}
                {conflicts.size ? `${conflicts.size} 个冲突` : "无冲突"}
              </p>
              <button
                className="open-course-finder"
                data-export-ignore="true"
                onClick={() => setFinderOpen(true)}
              >
                {academicSnapshot ? "＋ 预选课程" : "＋ 添加课程"}
              </button>
              <BuildingMapButton destination={firstMappedClass?.kind === "course" ? firstMappedClass.schedule.building : "之远楼"}>
                找楼
              </BuildingMapButton>
              <button
                data-export-ignore="true"
                onClick={exportTimetable}
                disabled={exporting}
              >
                {exporting ? "正在生成…" : "导出图片"}
              </button>
            </div>
          </header>
          <div
            className="mobile-schedule-switch"
            data-export-ignore="true"
            aria-label="切换课表视图"
          >
            <button
              className={mobileScheduleView === "week" ? "active" : ""}
              onClick={() => setMobileScheduleView("week")}
            >
              一周
            </button>
            <button
              className={mobileScheduleView === "agenda" ? "active" : ""}
              onClick={() => setMobileScheduleView("agenda")}
            >
              近日
            </button>
          </div>
          <div
            className={`mobile-schedule-agenda ${mobileScheduleView === "agenda" ? "active" : ""}`}
            data-export-ignore="true"
          >
            {mobileDays.map((day) => (
              <article key={day.iso}>
                <header>
                  <b>{day.label}</b>
                  <small>{day.entries.length} 项</small>
                </header>
                <div>
                  {day.entries.length ? (
                    day.entries.map((entry) => (
                      <button
                        key={entry.id}
                        className={entry.kind}
                        onClick={() => {
                          if (entry.kind === "course") {
                            const course = courses.get(entry.schedule.courseId);
                            if (course) onCourse(course);
                            return;
                          }
                          onEditCalendar({
                            kind: "activity",
                            id: entry.activity.id,
                          });
                        }}
                      >
                        <time>{entry.kind === "activity" ? activityTimeLabel(entry.activity) : data.periods[entry.block - 1]?.short}</time>
                        <span>
                          <strong>{entry.title}</strong>
                          <small>{entry.meta}</small>
                        </span>
                        <em>→</em>
                      </button>
                    ))
                  ) : (
                    <p>这几天没有课或日程</p>
                  )}
                </div>
              </article>
            ))}
          </div>
          <div
            className={`week-overview-scroll ${mobileScheduleView === "week" ? "mobile-active" : ""}`}
          >
          <div className={scheduleStyles.gridTools}>
          <div className={scheduleStyles.sourceLegend} aria-label="课程来源">
            <span><i className={scheduleStyles.officialSwatch} aria-hidden="true" />教务导入</span>
            <span><i className={scheduleStyles.manualSwatch} aria-hidden="true" />手动添加</span>
          </div>
          <button type="button" className={scheduleStyles.weekToggle} data-export-ignore="true"
            aria-pressed={showFullWeek} onClick={() => setShowFullWeek((value) => !value)}>
            {showFullWeek ? "隐藏空白周末" : "显示完整七天"}
          </button>
          </div>
          <div className={`week-grid ${scheduleStyles.grid}`} style={{ gridTemplateColumns: `28px repeat(${visibleWeekdays.length}, minmax(0, 1fr))` }}>
            <div className="grid-corner">节次</div>
            {visibleWeekdays.map((day) => (
              <div className="day-head" key={day}
                aria-current={day === todayWeekday ? "date" : undefined}
                title={day === todayWeekday ? "今天" : undefined}>
                周{weekdayShort[day - 1]}
              </div>
            ))}
            {[1, 2, 3, 4].flatMap((itemBlock) => [
              <div className="block-head" key={`b-${itemBlock}`}>
                <b>{itemBlock}</b>
                <span>{data.periods[itemBlock - 1]?.short}</span>
              </div>,
              ...visibleWeekdays.map((weekday) => {
                const cell = activeSchedules.filter(
                  (item) =>
                    item.weekday === weekday && item.block === itemBlock,
                );
                const personal = saved.activities.filter(
                  (item) =>
                    activityOccursOn(item, eventWeekDate(weekday)) && activityBlock(activityTimes(item)[0]) === itemBlock,
                ).sort((a, b) => activityStart(a) - activityStart(b));
                const dateWeek = schoolWeek(new Date(`${eventWeekDate(weekday)}T12:00:00`), term);
                const activityConflicts = new Set(personal.filter((item) =>
                  saved.activities.some((other) => other.id !== item.id && activityOccursOn(other, eventWeekDate(weekday)) && activityTimesOverlap(item, other)) ||
                  activeSchedules.some((course) => course.weekday === weekday && dateWeek.state === "active" && scheduleOccursInWeek(course, dateWeek.week) && activityTimesOverlap(item, course)),
                ).map((item) => item.id));
                return (
                  <div
                    className={`schedule-cell ${cell.some((first, index) => cell.slice(index + 1).some((second) => schedulesOverlap(first, second))) || activityConflicts.size > 0 ? "conflict" : ""}`}
                    key={`${weekday}-${itemBlock}`}
                    onDoubleClick={() =>
                      onEditCalendar({
                        kind: "activity",
                        weekday,
                        date: eventWeekDate(weekday),
                        block: itemBlock,
                      })
                    }
                  >
                    {cell.map((item) => (
                      item.origin === "academic" ? (
                        <AcademicScheduleCard key={item.id} schedule={item} />
                      ) : (
                        <DraggableScheduleCard
                          key={item.id}
                          catalogId={data.catalogId}
                          schedule={item}
                          onOpen={() => {
                            const course = courses.get(item.courseId);
                            if (course) onCourse(course);
                          }}
                          onRemove={() => removeSchedule(item.id)}
                        />
                      )
                    ))}
                    {personal.map((item) => (
                      <button
                        key={item.id}
                        className={`personal-event ${item.color}`}
                        onClick={() =>
                          onEditCalendar({ kind: "activity", id: item.id })
                        }
                      >
                        <strong>{item.title}</strong>
                        <span>{activityTimeLabel(item)}</span>
                        <span>{item.repeat === "none" ? item.date : "每周"}</span>
                        {activityConflicts.has(item.id) && <small>时间有重叠</small>}
                        <small>{item.location || "未设置地点"}</small>
                      </button>
                    ))}
                    {!cell.length && !personal.length && (
                      <button
                        className="empty-cell-add"
                        data-export-ignore="true"
                        onClick={() =>
                          onEditCalendar({
                            kind: "activity",
                            weekday,
                            date: eventWeekDate(weekday),
                            block: itemBlock,
                          })
                        }
                        aria-label={`添加周${weekdayShort[weekday - 1]}第${itemBlock}大节日程`}
                      >
                        ＋
                      </button>
                    )}
                  </div>
                );
              }),
            ])}
          </div>
          </div>
          {!activeSchedules.length && (
            <div className="timetable-empty">
              <b>这张课表还是空的</b>
              <p>从“课程”导入教务课表，或点“添加课程”手动选课。</p>
              <button onClick={onOpenCourses}>打开课程中心</button>
            </div>
          )}
          {academicSnapshot?.examStatus && (
            <section className={academicStyles.meExamSummary} aria-label="考试安排未同步">
              <div>
                <span>考试安排</span>
                <strong>
                  {academicSnapshot.examStatus === "stale" ? "本次未更新" : "尚未同步"}
                </strong>
                <p>课表已导入；考试页未能确认，不能当作没有考试。</p>
              </div>
              <button onClick={onOpenCourses}>去课程更新</button>
            </section>
          )}
          {sortedExams.length > 0 && (
            <section className="academic-exam-panel" data-export-ignore="true">
              <header>
                <div>
                  <span>正式教务</span>
                  <h3>考试安排</h3>
                </div>
              </header>
              <div className="academic-exam-list">
                {sortedExams.map((exam) => (
                  <article key={exam.id}>
                    <time dateTime={exam.date || undefined}>
                      {exam.date
                        ? new Intl.DateTimeFormat("zh-CN", {
                            month: "long",
                            day: "numeric",
                            weekday: "short",
                          }).format(new Date(`${exam.date}T00:00:00+08:00`))
                        : "日期待定"}
                      <small>
                        {[exam.startTime, exam.endTime]
                          .filter(Boolean)
                          .join("–") || "时间待定"}
                      </small>
                    </time>
                    <div>
                      <strong>{exam.courseName || exam.courseCode}</strong>
                      <p>
                        {exam.location ||
                          [exam.campus, exam.building, exam.room]
                            .filter(Boolean)
                            .join(" · ") ||
                          "考场待定"}
                      </p>
                    </div>
                    <dl className={academicStyles.examIdentifiers}>
                      {exam.seat && (
                        <div>
                          <dt>座位</dt>
                          <dd>{exam.seat}</dd>
                        </div>
                      )}
                      {exam.examNumber && (
                        <div>
                          <dt>考号</dt>
                          <dd>{exam.examNumber}</dd>
                        </div>
                      )}
                      {!exam.seat && !exam.examNumber && (
                        <div>
                          <dt>状态</dt>
                          <dd>{exam.status || "已同步"}</dd>
                        </div>
                      )}
                    </dl>
                  </article>
                ))}
              </div>
            </section>
          )}
          <section className="personal-planner">
            <header>
              <div>
                <span>我的日程</span>
                <h3>活动与作业</h3>
              </div>
              <div>
                <button
                  onClick={() => onEditCalendar({ kind: "activity" })}
                  data-export-ignore="true"
                >
                  ＋ 活动
                </button>
                <button
                  onClick={() => onEditCalendar({ kind: "assignment" })}
                  data-export-ignore="true"
                >
                  ＋ 作业
                </button>
              </div>
            </header>
            <div className="planner-stream">
              {[
                ...saved.activities.map((item) => ({
                  key: `activity-${item.id}`,
                  kind: "activity" as const,
                  order: activityListOrder(item),
                  label: `${item.repeat === "none" ? item.date : `每周${weekdayShort[item.weekday - 1]}`} · ${activityTimeLabel(item)}`,
                  title: item.title,
                  meta: item.location || "未设置地点",
                  completed: false,
                  item,
                })),
                ...saved.assignments.map((item) => ({
                  key: `assignment-${item.id}`,
                  kind: "assignment" as const,
                  order: 1000 + new Date(item.dueDate).getTime(),
                  label: item.completed
                    ? "已完成"
                    : daysUntil(item.dueDate) < 0
                      ? `逾期 ${Math.abs(daysUntil(item.dueDate))} 天`
                      : daysUntil(item.dueDate) === 0
                        ? "今天截止"
                        : `${daysUntil(item.dueDate)} 天后`,
                  title: item.title,
                  meta: `${courses.get(item.courseId)?.title || "未关联课程"} · ${item.dueDate}`,
                  completed: item.completed,
                  item,
                })),
              ]
                .sort((a, b) => Number(a.completed) - Number(b.completed) || a.order - b.order)
                .map((entry) => (
                  <article
                    key={entry.key}
                    className={entry.completed ? "completed" : ""}
                  >
                    <time>{entry.label}</time>
                    <span>
                      <em>{entry.kind === "activity" ? "日程" : "作业"}</em>
                      <strong>{entry.title}</strong>
                      <small>{entry.meta}</small>
                    </span>
                    <div>
                      {entry.kind === "assignment" && (
                        <button
                          onClick={() =>
                            setSaved((state) => ({
                              ...state,
                              assignments: state.assignments.map((item) =>
                                item.id === entry.item.id
                                  ? { ...item, completed: !item.completed }
                                  : item,
                              ),
                            }))
                          }
                        >
                          {entry.completed ? "恢复" : "完成"}
                        </button>
                      )}
                      <button
                        onClick={() =>
                          onEditCalendar({
                            kind: entry.kind,
                            id: entry.item.id,
                          })
                        }
                      >
                        编辑
                      </button>
                      <button
                        className="danger"
                        onClick={() => {
                          if (entry.kind === "activity" && !window.confirm(`删除日程“${entry.item.title}”？${entry.item.repeat !== "none" ? "这会删除每周重复的整项日程。" : ""}`)) return;
                          setSaved((state) => ({
                            ...state,
                            activities:
                              entry.kind === "activity"
                                ? state.activities.filter(
                                    (item) => item.id !== entry.item.id,
                                  )
                                : state.activities,
                            assignments:
                              entry.kind === "assignment"
                                ? state.assignments.filter(
                                    (item) => item.id !== entry.item.id,
                                  )
                                : state.assignments,
                          }));
                        }}
                      >
                        删除
                      </button>
                    </div>
                  </article>
                ))}
              {!saved.activities.length && !saved.assignments.length && (
                <div className="planner-empty">
                  <b>还没有个人安排</b>
                </div>
              )}
            </div>
          </section>
        </section>
      </div>
        <ScheduleTrash active={Boolean(draggingScheduleId)} />
        <DragOverlay>
          {draggingScheduleId ? (
            <div className="schedule-drag-overlay">
              <strong>
                {activeSchedules.find((item) => item.id === draggingScheduleId)
                  ?.title || "课程"}
              </strong>
              <small>拖到下方即可移除</small>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      {trainingPlan ? (
        <TrainingPlanWindow
          key={trainingPlan.planNumber}
          trainingPlan={trainingPlan}
          academicSnapshot={academicSnapshot}
          coursesByCode={coursesByCode}
          offeringsByCourse={offeringsByCourse}
          activeAcademicCourseCodes={activeAcademicCourseCodes}
          onCourse={onCourse}
          onAdd={onAdd}
        />
      ) : (
        <section className={academicStyles.planWindowEmpty}>
          <div>
            <span>培养方案</span>
            <strong>导入后可查看待选课程与已修学分</strong>
          </div>
          <button onClick={onOpenCourses}>打开课程中心</button>
        </section>
      )}
      {lastRemovedId && (
        <div className="remove-undo" role="status">
          <span>课程已从当前课表移除</span>
          <button onClick={undoRemove}>撤销</button>
        </div>
      )}
    </div>
  );
}

function CalendarEditor({
  request,
  saved,
  setSaved,
  courses,
  activeSchedules,
  onClose,
}: {
  request: CalendarEditorRequest;
  saved: SavedState;
  setSaved: React.Dispatch<React.SetStateAction<SavedState>>;
  courses: Map<string, Course>;
  activeSchedules: Schedule[];
  onClose: () => void;
}) {
  const activity =
    request.kind === "activity"
      ? saved.activities.find((item) => item.id === request.id)
      : undefined;
  const assignment =
    request.kind === "assignment"
      ? saved.assignments.find((item) => item.id === request.id)
      : undefined;
  const courseChoices = academicCourseOptions(activeSchedules, courses,
    assignment?.courseId ?? (request.kind === "assignment" ? request.courseId : undefined));
  const [title, setTitle] = useState(
    activity?.title ?? assignment?.title ?? "",
  );
  const initialTimes = activityTimes(activity ?? {
    block: (request.kind === "activity" ? request.block : undefined) ?? currentBlock(),
  });
  const [startTime, setStartTime] = useState(initialTimes[0]);
  const [endTime, setEndTime] = useState(initialTimes[1]);
  const [eventDate, setEventDate] = useState(activity?.date ??
    (activity ? eventWeekDate(activity.weekday) :
      request.kind === "activity" ? request.date ?? (request.weekday ? eventWeekDate(request.weekday) : todayISO()) : todayISO()));
  const [repeat, setRepeat] = useState<"none" | "weekly">(activity?.repeat ?? (activity ? "weekly" : "none"));
  const [eventError, setEventError] = useState("");
  const [location, setLocation] = useState(activity?.location ?? "");
  const [color, setColor] = useState<PersonalActivity["color"]>(
    activity?.color ?? "red",
  );
  const [courseId, setCourseId] = useState(
    assignment?.courseId ??
      (request.kind === "assignment" ? request.courseId : undefined) ??
      courseChoices[0]?.id ??
      "",
  );
  const [dueDate, setDueDate] = useState(() => {
    if (assignment?.dueDate) return assignment.dueDate;
    const date = new Date();
    date.setDate(date.getDate() + 7);
    return date.toISOString().slice(0, 10);
  });
  const [notes, setNotes] = useState(
    activity?.notes ?? assignment?.notes ?? "",
  );
  const draft: Record<string, string | number> = request.kind === "activity"
    ? { title, notes, startTime, endTime, eventDate, repeat, location, color }
    : { title, notes, courseId, dueDate };
  const [initialDraft] = useState(draft);
  const dirty = calendarDraftChanged(initialDraft, draft);
  const completedRef = useRef(false);
  function requestClose() {
    if (dirty && !window.confirm("还有未保存的内容，放弃修改并关闭？")) return;
    completedRef.current = true;
    onClose();
  }
  const dialogRef = useModalFocus<HTMLFormElement>(true, requestClose);
  useEffect(() => {
    if (!dirty) return;
    const protectDraft = (event: BeforeUnloadEvent) => {
      if (completedRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, [dirty]);

  function remove() {
    if (request.kind === "activity" && !window.confirm(`删除日程“${activity?.title ?? title}”？${repeat === "weekly" ? "这会删除每周重复的整项日程。" : ""}`)) return;
    if (request.kind === "assignment" && !window.confirm(`删除作业“${assignment?.title ?? title}”？`)) return;
    setSaved((state) => ({
      ...state,
      activities:
        request.kind === "activity"
          ? state.activities.filter((item) => item.id !== request.id)
          : state.activities,
      assignments:
        request.kind === "assignment"
          ? state.assignments.filter((item) => item.id !== request.id)
          : state.assignments,
    }));
    completedRef.current = true;
    onClose();
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    if (request.kind === "activity") {
      if (!validEventDate(eventDate) || !validEventTimes(startTime, endTime)) {
        setEventError("请选择有效日期和同一天的时间，结束时间须晚于开始时间。");
        return;
      }
      const next: PersonalActivity = {
        id: activity?.id ?? `activity-${Date.now()}`,
        title: cleanTitle,
        weekday: new Date(`${eventDate}T12:00:00`).getDay() || 7,
        block: activityBlock(startTime),
        startTime,
        endTime,
        // A legacy weekly event has no start boundary. Keep it that way
        // unless the user changes its date or repetition.
        ...(activity && !activity.date && repeat === "weekly" && eventDate === eventWeekDate(activity.weekday)
          ? {} : { date: eventDate }),
        repeat,
        location: location.trim(),
        notes: notes.trim(),
        color,
      };
      setSaved((state) => ({
        ...state,
        activities: activity
          ? state.activities.map((item) => (item.id === activity.id ? next : item))
          : [...state.activities, next],
      }));
    } else {
      const next: Assignment = {
        id: assignment?.id ?? `assignment-${Date.now()}`,
        courseId,
        title: cleanTitle,
        dueDate,
        notes: notes.trim(),
        completed: assignment?.completed ?? false,
      };
      setSaved((state) => ({
        ...state,
        assignments: assignment
          ? state.assignments.map((item) =>
              item.id === assignment.id ? next : item,
            )
          : [...state.assignments, next],
      }));
    }
    completedRef.current = true;
    onClose();
  }

  return (
    <div className="modal-backdrop calendar-editor-backdrop" onMouseDown={requestClose}>
      <form
        ref={dialogRef}
        className="calendar-editor"
        onSubmit={save}
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="calendar-editor-title"
      >
        <header>
          <div>
            <span>{request.kind === "activity" ? "个人日程" : "课程任务"}</span>
            <h2 id="calendar-editor-title">
              {request.id
                ? request.kind === "activity"
                  ? "编辑日程"
                  : "编辑作业"
                : request.kind === "activity"
                  ? "添加日程"
                  : "添加作业"}
            </h2>
          </div>
          <button type="button" onClick={requestClose} aria-label="关闭">
            ×
          </button>
        </header>

        <label className="editor-title">
          <span>标题</span>
          <input
            name="calendar-title"
            autoComplete="off"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={
              request.kind === "activity" ? "例如：社团例会" : "例如：完成第三章习题"
            }
            required
            maxLength={request.kind === "activity" ? 120 : 160}
          />
        </label>

        {request.kind === "activity" ? (
          <>
            <div className="editor-grid">
              <label>
                <span>日期</span>
                <input type="date" name="calendar-date" value={eventDate} required min="2000-01-01" max="2100-12-31"
                  onChange={(event) => { setEventDate(event.target.value); setEventError(""); }} />
              </label>
              <label>
                <span>重复</span>
                <select name="calendar-repeat" value={repeat}
                  onChange={(event) => setRepeat(event.target.value as "none" | "weekly")}>
                  <option value="none">不重复</option>
                  <option value="weekly">每周{validEventDate(eventDate) ? weekdayShort[(new Date(`${eventDate}T12:00:00`).getDay() || 7) - 1] : ""}</option>
                </select>
              </label>
            </div>
            <div className="editor-time-range">
              <label><span>开始时间</span>
                <input type="time" name="calendar-start" value={startTime} required step="60"
                  aria-describedby="event-time-help" aria-invalid={Boolean(eventError)}
                  onChange={(event) => { setStartTime(event.target.value); setEventError(""); }} />
              </label>
              <label><span>结束时间</span>
                <input type="time" name="calendar-end" value={endTime} required step="60"
                  aria-describedby="event-time-help" aria-invalid={Boolean(eventError)}
                  onChange={(event) => { setEndTime(event.target.value); setEventError(""); }} />
              </label>
            </div>
            <small id="event-time-help">暂不支持跨天。</small>
            {eventError && <p role="alert">{eventError}</p>}
            <label>
              <span>地点</span>
              <input
                name="calendar-location"
                maxLength={200}
                autoComplete="off"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="例如：图书馆三楼"
              />
            </label>
            <fieldset className="event-colors">
              <legend>颜色</legend>
              {(["red", "blue", "green", "amber"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`${item} ${color === item ? "active" : ""}`}
                  onClick={() => setColor(item)}
                  aria-pressed={color === item}
                  aria-label={`选择${({ red: "朱红", blue: "炭墨", green: "松针", amber: "金色" } as const)[item]}`}
                />
              ))}
            </fieldset>
          </>
        ) : (
          <div className="editor-grid">
            <label>
              <span>关联课程</span>
              <select
                name="assignment-course"
                value={courseId}
                onChange={(event) => setCourseId(event.target.value)}
              >
                <option value="">不关联课程</option>
                {courseChoices.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>截止日期</span>
              <input
                type="date"
                name="assignment-due-date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                required
              />
            </label>
          </div>
        )}

        <label>
          <span>备注</span>
          <textarea
            name="calendar-notes"
            maxLength={4000}
            autoComplete="off"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="选填"
            rows={3}
          />
        </label>

        <footer>
          {request.id && (
            <button type="button" className="danger" onClick={remove}>
              删除
            </button>
          )}
          <span />
          <button type="button" onClick={requestClose}>
            取消
          </button>
          <button type="submit">保存</button>
        </footer>
      </form>
    </div>
  );
}

function RoomsPage({
  data,
  term,
  building,
  setBuilding,
  date,
  setDate,
  block,
  setBlock,
  selectedRoom,
  setSelectedRoom,
  floorChoice,
  setFloorChoice,
  onLesson,
  saved,
  setSaved,
}: {
  data: SiteData;
  term: Term;
  building: string;
  setBuilding: (v: string) => void;
  date: string;
  setDate: (v: string) => void;
  block: number;
  setBlock: (v: number) => void;
  selectedRoom: string;
  setSelectedRoom: (v: string, destination?: { building: string; floor: string }) => void;
  floorChoice: string;
  setFloorChoice: (value: string) => void;
  onLesson: (id: string) => void;
  saved: SavedState;
  setSaved: React.Dispatch<React.SetStateAction<SavedState>>;
}) {
  const [showElevation, setShowElevation] = useState(false);
  const [showAllRooms, setShowAllRooms] = useState(false);
  const [extendBlock, setExtendBlock] = useState(false);
  function leaveElevation() {
    setShowElevation(false);
    setShowAllRooms(false);
    setExtendBlock(false);
  }
  const roomListScrollRef = useRef(0);
  const roomDatePickerRef = useRef<HTMLDetailsElement>(null);
  const selectedDate = new Date(`${date}T12:00:00`);
  const weekday = selectedDate.getDay() || 7;
  const selectedWeek = validEventDate(date) ? schoolWeek(selectedDate, term) : { state: "invalid" as const };
  const activeThisWeek = (item: Schedule) =>
    selectedWeek.state === "active" &&
    scheduleOccursInWeek(item, selectedWeek.week);
  const { schedulesByRoom, roomsByBuilding } = useMemo(
    () => indexRoomSchedules(data.schedules, data.buildings, term),
    [data.schedules, data.buildings, term],
  );
  const rooms = roomsByBuilding.get(building) ?? [];
  const uses = new Map<string, ReturnType<typeof roomBlockUse<Schedule>>>();
  const canExtend = selectedWeek.state === "active" && block < data.periods.length;
  const both = showElevation && extendBlock && canExtend;
  const nextUses = new Map<string, ReturnType<typeof roomBlockUse<Schedule>>>();
  if (selectedWeek.state === "active") {
    for (const [key, schedules] of schedulesByRoom) {
      const today = schedules.filter((item) => item.weekday === weekday && activeThisWeek(item));
      uses.set(key, roomBlockUse(today, block));
      if (both) nextUses.set(key, roomBlockUse(today, block + 1));
    }
  }

  function roomKey(buildingName: string, room: string) {
    return `${buildingName}|${room}`;
  }

  function roomState(buildingName: string, room: string) {
    const key = roomKey(buildingName, room);
    const use = uses.get(key);
    if (!use) return "unknown";
    if (use.lesson) return "busy";
    if (!both) return "free";
    const next = nextUses.get(key);
    return !next ? "unknown" : next.lesson ? "later" : "free";
  }

  function roomIsAvailable(buildingName: string, room: string) {
    return roomState(buildingName, room) === "free";
  }

  const availableByBuilding = Object.fromEntries(data.buildings.map((name) => [
    name, selectedWeek.state === "active"
      ? (roomsByBuilding.get(name) ?? []).filter((room) => roomIsAvailable(name, room)).length
      : null,
  ]));
  function chooseBuilding(name: string) {
    setBuilding(name);
    if (!showElevation || name !== building) setFloorChoice("");
    if (showElevation && !teachingHall(name)) leaveElevation();
    requestAnimationFrame(() => {
      document.querySelector(".rooms-page .building-tabs .active")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  function availableUntil(buildingName: string, room: string) {
    const next = uses.get(roomKey(buildingName, room))?.nextPeriod;
    if (!next) return "";
    return next > 10 ? `下节课 第${next}节` : `下节课 ${activityTimes({ block, periods: [next] })[0]}`;
  }

  function nextClassLabel(room: string) {
    const next = uses.get(roomKey(building, room))?.nextPeriod;
    if (!next) return "当天后续无课";
    return next > 10 ? `第${next}节起有课` : activityTimes({ block, periods: [next] })[0] + " 前空闲";
  }

  const sortedFloors = groupRoomsByFloor(rooms);
  const defaultFloor =
    sortedFloors.find(([floor]) => floor === "1")?.[0] ??
    sortedFloors.at(-1)?.[0] ??
    "";
  const activeFloor = sortedFloors.some(([floor]) => floor === floorChoice)
    ? floorChoice
    : defaultFloor;
  const activeFloorRooms =
    sortedFloors.find(([floor]) => floor === activeFloor)?.[1] ?? [];
  const selectedPeriod = data.periods[block - 1];
  const queryTimeRange = both
    ? selectedPeriod.time.split("–")[0] + "–" + data.periods[block].time.split("–").at(-1)
    : selectedPeriod?.time;
  const dateLabel = date === todayISO() ? "今天" : date === dateISO(dateAtOffset(1)) ? "明天" : `${selectedDate.getMonth() + 1}/${selectedDate.getDate()}`;
  const isCurrentQuery = date === todayISO() && block === currentBlock();
  const selectedRoomInfo = selectedRoom
    ? {
        key: selectedRoom,
        building: selectedRoom.split("|")[0],
        room: selectedRoom.split("|")[1],
      }
    : null;

  function selectRoom(buildingName: string, room: string) {
    const key = roomKey(buildingName, room);
    roomListScrollRef.current = window.scrollY;
    setSelectedRoom(key, { building: buildingName, floor: roomFloor(room) });
    setBuilding(buildingName);
    setFloorChoice(roomFloor(room));
    setSaved((state) => ({
      ...state,
      recentRooms: [key, ...state.recentRooms.filter((item) => item !== key)].slice(
        0,
        8,
      ),
    }));
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function closeRoomSchedule() {
    if (selectedRoomInfo) setFloorChoice(roomFloor(selectedRoomInfo.room));
    setSelectedRoom("");
    window.requestAnimationFrame(() =>
      window.scrollTo({ top: roomListScrollRef.current, behavior: "auto" }),
    );
  }

  function toggleFavorite(key: string) {
    setSaved((state) => ({
      ...state,
      favoriteRooms: state.favoriteRooms.includes(key)
        ? state.favoriteRooms.filter((item) => item !== key)
        : [key, ...state.favoriteRooms],
    }));
  }

  function chooseRoomDate(nextDate: string) {
    if (!validEventDate(nextDate)) return;
    setDate(nextDate);
    if (schoolWeek(new Date(nextDate + "T12:00:00"), term).state !== "active") setExtendBlock(false);
    if (roomDatePickerRef.current) {
      roomDatePickerRef.current.open = false;
      roomDatePickerRef.current.querySelector("summary")?.focus();
    }
  }

  if (selectedRoomInfo) {
    return (
      <div className="page-wrap rooms-page living-spaces rooms-v5 room-week-focus">
        <RoomWeekSchedule
          building={selectedRoomInfo.building}
          room={selectedRoomInfo.room}
          date={date}
          week={selectedWeek.state === "active" ? selectedWeek.week : null}
          selectedWeekday={weekday}
          periods={data.periods}
          favorite={saved.favoriteRooms.includes(selectedRoomInfo.key)}
          onBack={closeRoomSchedule}
          onLesson={onLesson}
          onToggleFavorite={() => toggleFavorite(selectedRoomInfo.key)}
          feedbackAction={<DataFeedback target={{ type: "room", room: selectedRoomInfo.key }} />}
          lessons={(schedulesByRoom.get(selectedRoomInfo.key) ?? []).filter(activeThisWeek)}
        />
      </div>
    );
  }

  return (
    <div className={`page-wrap rooms-page living-spaces rooms-v5 ${roomFilterStyles.compactPage}`}>
      <section className={roomFilterStyles.filter} aria-label="查询时间">
        <header className={roomFilterStyles.heading}>
          <div className={roomFilterStyles.titleGroup}>
            <h1>空教室</h1>
          </div>
          <div className={roomFilterStyles.dateActions}>
            {!isCurrentQuery && <button className={roomFilterStyles.reset} type="button" onClick={() => {
              setDate(todayISO());
              setBlock(currentBlock());
              setExtendBlock(false);
            }}>回到当前</button>}
            <details className={roomFilterStyles.datePicker} ref={roomDatePickerRef} onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}>
              <summary aria-label="选择查询日期" title={`${date} ${weekdayLabels[weekday % 7]}`}>{dateLabel} <span aria-hidden="true">⌄</span></summary>
              <div className={roomFilterStyles.datePopover}>
                <div>
                  <button type="button" onClick={() => chooseRoomDate(todayISO())}>今天</button>
                  <button type="button" onClick={() => chooseRoomDate(dateISO(dateAtOffset(1)))}>明天</button>
                </div>
                <label>
                  <span>日期</span>
                  <input type="date" name="room-date" value={date} min="2000-01-01" max="2100-12-31" onChange={(event) => chooseRoomDate(event.target.value)} />
                </label>
              </div>
            </details>
          </div>
          <div role="group" aria-label="教室视图" className={roomFilterStyles.views}>
            <button type="button" aria-pressed={!showElevation} onClick={leaveElevation}>
              <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M2 4h2m3 0h11M2 10h2m3 0h11M2 16h2m3 0h11"/></svg>列表
            </button>
            <button type="button" aria-pressed={showElevation} onClick={() => setShowElevation(true)}
              disabled={!teachingHall(building) || !sortedFloors.length}>
              <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M1 18h18M4 18V3h12v15M7 6h2m2 0h2M7 10h2m2 0h2M8 18v-4h4v4"/></svg>楼层图
            </button>
            <BuildingMapButton destination={building} rooms={{
              time: [dateLabel, queryTimeRange].filter(Boolean).join(" · "),
              available: availableByBuilding,
              choose: chooseBuilding,
            }}><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M2 4l5-2 6 2 5-2v14l-5 2-6-2-5 2zM7 2v14M13 4v14"/></svg>校园地图</BuildingMapButton>
          </div>
        </header>
        <div className={roomFilterStyles.periods} role="group" aria-label="选择时段">
          {data.periods.map((item) => (
              <button type="button" key={item.block} aria-pressed={block === item.block} title={`${item.time} · ${item.short}`} onClick={() => {
                  if (item.block === data.periods.length) setExtendBlock(false);
                  setBlock(item.block);
                }}>
                {item.time.split("–")[0]}
              </button>
          ))}
        </div>
        {selectedWeek.state !== "active" && <p role="status">这个日期不在当前学期内，暂时无法判断空闲。</p>}
      </section>

      <nav className="building-tabs" aria-label="选择教学楼" data-elevation={showElevation || undefined}>
        {data.buildings.map((item) => {
          const available = availableByBuilding[item];
          return (
            <button
              key={item}
              className={building === item ? "active" : ""}
              aria-pressed={building === item}
              aria-label={available == null ? item + "，暂无数据" : `${item}，${available} 间空闲`}
              onClick={() => chooseBuilding(item)}
            >
              <span>{item}</span>
              <b>{available ?? "—"}</b>
              <small>间空闲</small>
            </button>
          );
        })}
      </nav>

      {showElevation && teachingHall(building) && sortedFloors.length > 0 ? (
        <Suspense fallback={<button type="button" onClick={leaveElevation}>正在载入楼层图，点此返回</button>}>
          <HallLights
            building={building}
            time={[dateLabel, queryTimeRange].filter(Boolean).join(" · ")}
            slot={block - 1}
            preferred={floorChoice}
            showAll={showAllRooms}
            toggleAll={() => setShowAllRooms(value => !value)}
            nextClass={nextClassLabel}
            floors={sortedFloors}
            both={both}
            canExtend={canExtend}
            extend={setExtendBlock}
            status={(room) => roomState(building, room)}
            selectFloor={setFloorChoice}
            selectRoom={(room) => selectRoom(building, room)}
            close={leaveElevation}
          />
        </Suspense>
      ) : (
      <section className="indoor-map">
        <header className="floor-map-heading">
          <div>
            <span>{building} · {activeFloor === "?" ? "楼层未标注" : `${activeFloor} 层`}</span>
            <h2>
              {activeFloorRooms.filter((room) => roomIsAvailable(building, room)).length} 间可用
            </h2>
            <p className={roomFilterStyles.queryContext} aria-label="当前查询时间" aria-live="polite">
              {dateLabel} · {queryTimeRange}
            </p>
          </div>
          <div className={roomFilterStyles.legend}>
            <span><i className="free" />空闲</span>
            <span><i className="busy" />有课</span>
          </div>
        </header>
        <nav className="floor-selector" aria-label="选择楼层">
          <span>楼层</span>
          {sortedFloors.map(([floor, floorRooms]) => {
            const free = floorRooms.filter(
              (room) => roomIsAvailable(building, room),
            ).length;
            return (
              <button
                key={floor}
                className={activeFloor === floor ? "active" : ""}
                aria-pressed={activeFloor === floor}
                aria-label={`${floor === "?" ? "楼层未标注" : `${floor} 层`}，${free} 间空闲，共 ${floorRooms.length} 间`}
                onClick={() => setFloorChoice(floor)}
              >
                <b>{floor === "?" ? "其他" : `${floor}F`}</b>
                <small>{free}</small>
                <span className={roomFilterStyles.floorAvailability} aria-hidden="true">
                  <i style={{ width: `${Math.round((free / floorRooms.length) * 100)}%` }} />
                </span>
              </button>
            );
          })}
        </nav>

        <div className="floor-canvas">
          <div className="floor-corridor">
            <div className="corridor-line">
              <span>楼层入口</span>
              <i />
              <span>教室区</span>
            </div>
            <div className="floor-rooms-v5">
              {activeFloorRooms.length ? (
                activeFloorRooms.map((room, index) => {
                  const key = roomKey(building, room);
                  const available = roomIsAvailable(building, room);
                  const use = uses.get(key);
                  const roomNote = available ? availableUntil(building, room) : use ? use.lesson?.title || "有课" : "暂无该日期课表";
                  return (
                    <button
                      key={room}
                      id={`room-tile-${key}`}
                      className={`${available ? "free" : "busy"} ${saved.favoriteRooms.includes(key) ? "favorite" : ""}`}
                      aria-label={`${room}，${available ? "空闲" : "不可用"}${roomNote ? `，${roomNote}` : ""}，查看一周课表`}
                      style={{ "--room-order": index } as CSSProperties}
                      onClick={() => selectRoom(building, room)}
                    >
                      <strong>{room}</strong>
                      {roomNote && <span>{roomNote}</span>}
                    </button>
                  );
                })
              ) : (
                <p>这一层暂无教室。</p>
              )}
            </div>
          </div>
        </div>

        <aside className="map-summary">
          <span>符合条件</span>
          <strong>
            {rooms.filter((room) => roomIsAvailable(building, room)).length}
          </strong>
          <small>间教室</small>
          <div>
            <b>
              {selectedWeek.state === "active"
                ? `第 ${selectedWeek.week} 周 · `
                : ""}
              {weekdayLabels[weekday % 7]} · {data.periods[block - 1]?.short}
            </b>
          </div>
        </aside>
      </section>
      )}
      {(saved.favoriteRooms.length > 0 || saved.recentRooms.length > 0) && (
        <nav className="room-memory" aria-label="常用和最近查看的教室">
          <span>{saved.favoriteRooms.length ? "常用" : "最近看过"}</span>
          {(saved.favoriteRooms.length
            ? saved.favoriteRooms
            : saved.recentRooms
          )
            .slice(0, 6)
            .map((key) => {
              const [buildingName, room] = key.split("|");
              return (
                <button
                  key={key}
                  onClick={() => selectRoom(buildingName, room)}
                >
                  {buildingName}{room}
                </button>
              );
            })}
        </nav>
      )}

    </div>
  );
}

function MePage({
  data,
  saved,
  onClearLocal,
  onSetup,
  academicSnapshot,
  trainingPlan,
  upcomingExams,
  onOpenExams,
  onOpenCourses,
  account,
  devices,
  syncStatus,
  syncedAt,
  anonymousImportAvailable,
  onLogin,
  onAuthChanged,
  onLogout,
  onRevokeDevice,
  onDeleteAccount,
  onImportAnonymousData,
  onKeepAnonymousDataSeparate,
  onResolveSyncConflict,
}: {
  data: SiteData;
  saved: SavedState;
  onClearLocal: () => void;
  onSetup: () => void;
  academicSnapshot?: AcademicSnapshot;
  trainingPlan: AcademicTrainingPlan | null;
  upcomingExams: ReturnType<typeof upcomingAcademicExams>;
  onOpenExams: () => void;
  onOpenCourses: () => void;
  account: AccountState;
  devices: AccountDevice[];
  syncStatus: CloudSyncStatus;
  syncedAt: string;
  anonymousImportAvailable: boolean;
  onLogin: () => void;
  onAuthChanged: () => void;
  onLogout: () => Promise<void>;
  onRevokeDevice: (deviceId: string) => Promise<void>;
  onDeleteAccount: () => Promise<boolean>;
  onImportAnonymousData: () => void;
  onKeepAnonymousDataSeparate: () => void;
  onResolveSyncConflict: (choice: "local" | "cloud") => void;
}) {
  const major = data.majors.find((item) => item.id === saved.profile?.majorId);
  const currentAcademicCodes = new Set(
    (academicSnapshot?.sections ?? []).map((section) =>
      normalizeCourseCode(section.courseCode),
    ),
  );
  const currentPlanCourses = (trainingPlan?.courses ?? []).filter((course) =>
    currentAcademicCodes.has(normalizeCourseCode(course.courseCode)),
  );
  const [accountOpen, setAccountOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [accountBusy, setAccountBusy] = useState("");
  const [credentialMode, setCredentialMode] = useState<
    "login" | "register" | "reset"
  >("login");
  const [credentialForm, setCredentialForm] = useState({
    username: "",
    email: "",
    identifier: "",
    password: "",
    schoolAccount: "",
    resetToken: "",
    registrationCode: "",
  });
  const [resetConfirmationOpen, setResetConfirmationOpen] = useState(false);
  const [useMomoName, setUseMomoName] = useState(false);
  const securityFlowGeneration = useRef(0);
  const [registrationChallengeId, setRegistrationChallengeId] = useState("");
  const [registrationSeconds, setRegistrationSeconds] = useState(0);
  useEffect(() => {
    if (registrationSeconds <= 0) return;
    const timer = setTimeout(() => setRegistrationSeconds((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [registrationSeconds]);

  const requestRegistrationCode = async () => {
    const generation = securityFlowGeneration.current;
    setAccountBusy("credential-code");
    setCredentialFeedback("");
    try {
      const response = await fetch("/api/auth/register/challenge", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: credentialForm.email }),
      });
      const payload = await response.json() as { error?: string; challengeId: string; retryAfter: number };
      if (generation !== securityFlowGeneration.current) return;
      if (!response.ok) {
        if (response.status === 429) {
          const retry = Number(response.headers.get("Retry-After"));
          const seconds = Number.isInteger(retry) && retry > 0 && retry <= 300 ? retry : 60;
          setRegistrationSeconds(seconds);
          setCredentialFeedback(`暂时无法申请验证码，请等 ${seconds} 秒后再试。已有验证码仍可在有效期内使用。`);
        } else {
          setCredentialFeedback(payload.error === "invalid_registration_email" ? "请输入有效邮箱。" : "注册邮件暂时不可用，请稍后再试。");
        }
        return;
      }
      setRegistrationChallengeId(payload.challengeId);
      setRegistrationSeconds(payload.retryAfter);
      setCredentialForm((current) => ({ ...current, registrationCode: "" }));
      setCredentialFeedback("如果邮箱可用于注册，验证码将发送到邮箱。请在当前浏览器于 5 分钟内完成注册；已有账号请直接登录或找回密码。");
    } catch { if (generation === securityFlowGeneration.current) setCredentialFeedback("注册邮件暂时不可用，请稍后再试。"); }
    finally { if (generation === securityFlowGeneration.current) setAccountBusy(""); }
  };
  const [credentialFeedback, setCredentialFeedback] = useState("");
  const [profileEditing, setProfileEditing] = useState(false);
  const [profileForm, setProfileForm] = useState({
    username: "",
    displayName: "",
    schoolAccount: "",
  });
  const [profileFeedback, setProfileFeedback] = useState("");
  const [nameChange, setNameChange] = useState<AccountNameChange | null>(null);
  const [nameChangeFeedback, setNameChangeFeedback] = useState("");
  const [nameChangeLoading, setNameChangeLoading] = useState(false);
  const [nameModeFeedback, setNameModeFeedback] = useState("");
  const [nameModeConfirm, setNameModeConfirm] = useState<"name" | "momo" | null>(null);
  const [nameModeNow, setNameModeNow] = useState(0);
  const ownAccountName = account.user?.accountName !== undefined
    ? account.user.accountName ?? ""
    : account.user?.displayName ?? account.user?.username ?? "";
  const currentNameMode = account.user?.nameMode ?? "name";
  const nameModeAvailableAt = account.user?.nameModeAvailableAt ? Date.parse(account.user.nameModeAvailableAt) : 0;
  const nameModeCoolingDown = Number.isFinite(nameModeAvailableAt) && nameModeAvailableAt > nameModeNow;
  const [emailVerificationToken, setEmailVerificationToken] = useState("");
  const [emailVerificationPassword, setEmailVerificationPassword] = useState("");
  const [emailVerificationOpen, setEmailVerificationOpen] = useState(false);
  const clearSensitiveAccountInputs = useCallback(() => {
    securityFlowGeneration.current += 1;
    setCredentialForm((current) => ({ ...current, password: "", resetToken: "", registrationCode: "" }));
    setRegistrationChallengeId("");
    setResetConfirmationOpen(false);
    setEmailVerificationToken("");
    setEmailVerificationPassword("");
    setEmailVerificationOpen(false);
    setCredentialFeedback("");
    setProfileFeedback("");
    setNameChangeFeedback("");
    setNameChange(null);
    setNameChangeLoading(false);
    setNameModeFeedback("");
    setNameModeConfirm(null);
    setProfileEditing(false);
    setProfileForm({ username: "", displayName: "", schoolAccount: "" });
    setUseMomoName(false);
    setAccountBusy("");
  }, []);
  useLayoutEffect(() => {
    // Keep account details expanded when login completes. Only the sensitive
    // form state belongs to this account/session; discard it before next input.
    securityFlowGeneration.current += 1;
    let active = true;
    queueMicrotask(() => { if (active) clearSensitiveAccountInputs(); });
    return () => { active = false; securityFlowGeneration.current += 1; };
  }, [account.status, account.user?.id, account.session?.expiresAt, clearSensitiveAccountInputs]);
  useEffect(() => () => { securityFlowGeneration.current += 1; }, []);
  useEffect(() => {
    if (!accountOpen || account.status !== "authenticated") return;
    const update = () => setNameModeNow(Date.now());
    const first = setTimeout(update, 0);
    const timer = setInterval(update, 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [accountOpen, account.status]);
  useEffect(() => {
    if (!accountOpen || account.status !== "authenticated" || !account.user?.id) return;
    let active = true;
    const controller = new AbortController();
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      const generation = securityFlowGeneration.current;
      setNameChangeLoading(true);
      try {
        const response = await fetch("/api/auth/name-change", { credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: { "X-Account-Owner": account.user?.id ?? "" } });
        if (response.status === 409 && active && generation === securityFlowGeneration.current) {
          clearSensitiveAccountInputs();
          onAuthChanged();
          return;
        }
        if (!response.ok) throw new Error("name_change_unavailable");
        const payload = await response.json() as { request?: AccountNameChange | null };
        if (active && generation === securityFlowGeneration.current) setNameChange(payload.request ?? null);
      } catch { if (active && generation === securityFlowGeneration.current) setNameChangeFeedback("改名申请暂时无法读取，请稍后再试。"); }
      finally { if (active && generation === securityFlowGeneration.current) setNameChangeLoading(false); }
    })();
    return () => { active = false; controller.abort(); };
  }, [accountOpen, account.status, account.user?.id, account.session?.expiresAt, clearSensitiveAccountInputs, onAuthChanged]);
  const changeCredentialMode = (mode: "login" | "register" | "reset") => {
    clearSensitiveAccountInputs();
    setCredentialMode(mode);
  };
  useEffect(() => {
    if (!deleteOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDeleteOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [deleteOpen]);
  const syncCopy = {
    local: ["只在本机", "登录后可在不同设备继续使用"],
    syncing: ["正在同步", "刚才的修改正在保存"],
    synced: [
      "云端已同步",
      syncedAt
        ? `最近同步 ${new Date(syncedAt).toLocaleString("zh-CN", {
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })}`
        : "课表、日程和作业已保存",
    ],
    conflict: ["需要确认", "同一项内容在两台设备都被修改"],
    offline: ["暂时离线", "本机修改仍会保留，联网后再同步"],
  }[syncStatus];

  const submitCredentials = async (event: React.FormEvent) => {
    event.preventDefault();
    const generation = securityFlowGeneration.current;
    const isResetConfirmation = credentialMode === "reset" && resetConfirmationOpen;
    if (credentialMode === "register") {
      const username = credentialForm.username.normalize("NFKC").trim();
      const length = Array.from(username).length;
      if (length < 1 || length > 24 || !/^[\p{L}\p{N}_-]+$/u.test(username)) {
        setCredentialFeedback("用户名需要 1–24 个字符，可用汉字、字母、数字、下划线或短横线。");
        return;
      }
    }
    if (credentialMode === "register" || isResetConfirmation) {
      const length = Array.from(credentialForm.password).length;
      if (length < 8 || length > 128) {
        setCredentialFeedback("新密码需要 8–128 个字符。");
        return;
      }
    }
    setAccountBusy(`credential-${credentialMode}`);
    setCredentialFeedback("");
    try {
      const endpoint =
        credentialMode === "register"
          ? "/api/auth/register"
          : credentialMode === "login"
            ? "/api/auth/login"
            : isResetConfirmation
              ? "/api/auth/password/reset/confirm"
              : "/api/auth/password/reset/request";
      const body =
        credentialMode === "register"
          ? {
              username: credentialForm.username,
              ...(useMomoName ? { displayName: "momo" } : {}),
              email: credentialForm.email,
              password: credentialForm.password,
              schoolAccount: credentialForm.schoolAccount,
              challengeId: registrationChallengeId,
              code: credentialForm.registrationCode,
            }
          : credentialMode === "login"
            ? {
                identifier: credentialForm.identifier,
                password: credentialForm.password,
              }
            : isResetConfirmation
              ? {
                  token: credentialForm.resetToken.trim(),
                  password: credentialForm.password,
                }
              : { identifier: credentialForm.identifier };
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        debugToken?: string;
        fields?: Record<string, string>;
      };
      if (generation !== securityFlowGeneration.current) return;

      if (!response.ok) {
        const fieldMessage = payload.fields
          ? Object.values(payload.fields)[0]
          : "";
        const messages: Record<string, string> = {
          invalid_credentials: "用户名、邮箱或密码不正确。",
          invalid_registration: fieldMessage || "请检查注册信息。",
          invalid_registration_verification: "验证码无效、已过期或注册信息不可用，请检查后重新申请。",
          registration_unavailable: "注册邮件暂时不可用，请稍后再试。",
          registration_conflict: fieldMessage || "用户名或邮箱已被使用。",
          name_conflict: fieldMessage || "这个名字已被使用，请换一个。",
          credential_rate_limit_exceeded: "尝试次数过多，请稍后再试。",
          password_reset_rate_limit_exceeded: "请求太频繁，请稍后再试。",
          password_reset_delivery_unavailable:
            "暂时无法通过邮件找回密码；你的原密码不会被更改。",
          invalid_password_reset: "重置码无效、已使用或已过期，或新密码不符合要求。",
        };
        setCredentialFeedback(
          messages[payload.error ?? ""] || "暂时无法连接账号服务，请稍后再试。",
        );
        return;
      }

      if (credentialMode === "reset" && !isResetConfirmation) {
        setResetConfirmationOpen(true);
        setCredentialForm((current) => ({ ...current, resetToken: payload.debugToken ?? "", password: "" }));
        setCredentialFeedback(payload.debugToken
          ? "已生成一次性重置码，请设置新密码。"
          : "如果账号可通过已验证邮箱找回，重置邮件会在几分钟内到达。请在邮件注明的有效期内填写重置码。");
        return;
      }

      if (credentialMode === "reset") {
        setCredentialMode("login");
        setResetConfirmationOpen(false);
        setCredentialForm((current) => ({
          ...current,
          password: "",
          resetToken: "",
        }));
        setCredentialFeedback("密码已更新，请重新登录。所有旧设备已退出。");
        return;
      }

      setCredentialForm((current) => ({ ...current, password: "", registrationCode: "" }));
      setRegistrationChallengeId("");
      onAuthChanged();
    } catch {
      if (generation === securityFlowGeneration.current) setCredentialFeedback("账号服务暂时离线，本机课表仍可继续使用。");
    } finally {
      if (generation === securityFlowGeneration.current) setAccountBusy("");
    }
  };

  const saveAccountProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setAccountBusy("profile");
    setProfileFeedback("");
    try {
      const response = await fetch("/api/auth/profile", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolAccount: profileForm.schoolAccount }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        const fieldMessage = payload.fields
          ? Object.values(payload.fields)[0]
          : "";
        setProfileFeedback(
          fieldMessage ||
            (payload.error === "profile_conflict"
              ? "这个用户名已被使用。"
              : "资料暂时无法保存，请稍后再试。"),
        );
        return;
      }
      setProfileEditing(false);
      setProfileFeedback("学号已保存。");
      onAuthChanged();
    } catch {
      setProfileFeedback("账号服务暂时离线，资料没有更改。");
    } finally {
      setAccountBusy("");
    }
  };

  const submitAccountNameChange = async (event: React.FormEvent) => {
    event.preventDefault();
    const generation = securityFlowGeneration.current;
    const username = profileForm.username.normalize("NFKC").trim();
    const displayName = profileForm.displayName.normalize("NFKC").trim();
    if ((username || account.user?.username) && (Array.from(username).length < 1 || Array.from(username).length > 24 || !/^[\p{L}\p{N}_-]+$/u.test(username))) {
      setNameChangeFeedback("用户名需要 1–24 个字符，可用汉字、字母、数字、下划线或短横线。");
      return;
    }
    if (Array.from(displayName).length < 1 || Array.from(displayName).length > 40 || /[\p{Cc}\p{Cf}]/u.test(displayName)) {
      setNameChangeFeedback("昵称需要 1–40 个可见字符。");
      return;
    }
    if (displayName.toLowerCase() === "momo" && ownAccountName.toLowerCase() !== "momo") {
      setNameChangeFeedback("想使用 momo，请使用昵称切换；自己的名字会为你保留。");
      return;
    }
    const body = {
      ...(username !== (account.user?.username ?? "") ? { username } : {}),
      ...(displayName !== ownAccountName ? { displayName } : {}),
    };
    if (!Object.keys(body).length) { setNameChangeFeedback("请先填写想改的名字。"); return; }
    setAccountBusy("name-change");
    setNameChangeFeedback("");
    try {
      const response = await fetch("/api/auth/name-change", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-Account-Owner": account.user?.id ?? "" }, body: JSON.stringify(body) });
      const payload = await response.json() as { request?: AccountNameChange; error?: string; fields?: Record<string, string> };
      if (generation !== securityFlowGeneration.current) return;
      if (!response.ok) {
        if (payload.error === "account_changed") {
          clearSensitiveAccountInputs();
          setNameChangeFeedback("登录账号已变化，请核对当前账号后重新操作。");
          onAuthChanged();
          return;
        }
        const message = payload.fields ? Object.values(payload.fields)[0] : "";
        setNameChangeFeedback(message || (payload.error === "account_changed" ? "登录账号已变化，请刷新后重新操作。" : payload.error === "name_conflict" ? "这个名字已被使用，请换一个。" : payload.error === "name_change_conflict" ? "已有待审核的申请，请等待管理员处理。" : response.status === 429 ? "改名申请太频繁，请稍后再试。" : "改名申请暂时无法提交，请稍后再试。"));
        return;
      }
      setNameChange(payload.request ?? null);
      setNameChangeFeedback("改名申请已提交，管理员通过后生效。当前名字保持不变。");
    } catch { if (generation === securityFlowGeneration.current) setNameChangeFeedback("改名申请暂时无法提交，请稍后再试。"); }
    finally { if (generation === securityFlowGeneration.current) setAccountBusy(""); }
  };

  const switchAccountNameMode = async () => {
    if (!nameModeConfirm) return;
    const mode = nameModeConfirm;
    const generation = securityFlowGeneration.current;
    setAccountBusy("name-mode");
    setNameModeFeedback("");
    try {
      const response = await fetch("/api/auth/name-mode", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Account-Owner": account.user?.id ?? "" }, body: JSON.stringify({ mode }),
      });
      const payload = await response.json() as { error?: string; availableAt?: string };
      if (generation !== securityFlowGeneration.current) return;
      setNameModeConfirm(null);
      if (!response.ok) {
        if (payload.error === "account_changed") clearSensitiveAccountInputs();
        const availableAt = payload.availableAt ? new Date(payload.availableAt) : null;
        setNameModeFeedback(payload.error === "name_mode_cooldown"
          ? `还在冷却中${availableAt && Number.isFinite(availableAt.getTime()) ? `，可在 ${availableAt.toLocaleString("zh-CN")} 再次切换` : "，请稍后再试"}。`
          : payload.error === "account_changed" ? "登录账号已变化，请刷新后重新操作。"
          : payload.error === "name_mode_name_required" ? "请先提交自己的名字，管理员通过后即可切换。"
          : response.status === 429 ? "操作太频繁，请稍后再试。" : "昵称暂时无法切换，请稍后再试。");
        onAuthChanged();
        return;
      }
      setNameModeFeedback(mode === "momo" ? "已切换为 momo，自己的名字已保留。" : "已切回自己的名字。");
      onAuthChanged();
    } catch { if (generation === securityFlowGeneration.current) setNameModeFeedback("昵称暂时无法切换，请稍后再试。"); }
    finally { if (generation === securityFlowGeneration.current) setAccountBusy(""); }
  };

  const uploadAccountAvatar = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      setProfileFeedback("头像原图不能超过 5MB。");
      return;
    }
    setAccountBusy("avatar");
    setProfileFeedback("");
    try {
      const response = await fetch("/api/auth/profile/avatar", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": file.type },
        body: file,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        const messages: Record<string, string> = {
          avatar_too_large: "头像原图不能超过 5MB。",
          avatar_type_unsupported: "请使用 JPEG、PNG 或 WebP 图片。",
          avatar_invalid: "图片无法识别，或尺寸不符合要求。",
          avatar_rate_limit_exceeded: "头像修改太频繁，请稍后再试。",
        };
        setProfileFeedback(
          messages[payload.error ?? ""] || "头像暂时无法保存，请稍后再试。",
        );
        return;
      }
      setProfileFeedback("头像已更新；原图与定位信息没有保留。");
      onAuthChanged();
    } catch {
      setProfileFeedback("账号服务暂时离线，头像没有更改。");
    } finally {
      setAccountBusy("");
    }
  };

  const deleteAccountAvatar = async () => {
    setAccountBusy("avatar-delete");
    setProfileFeedback("");
    try {
      const response = await fetch("/api/auth/profile/avatar", {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setProfileFeedback("头像暂时无法删除，请稍后再试。");
        return;
      }
      setProfileFeedback("头像已删除。");
      onAuthChanged();
    } catch {
      setProfileFeedback("账号服务暂时离线，头像没有更改。");
    } finally {
      setAccountBusy("");
    }
  };

  const requestEmailVerification = async () => {
    const generation = securityFlowGeneration.current;
    setAccountBusy("email-verification-request");
    setProfileFeedback("");
    try {
      const response = await fetch("/api/auth/email/verification/request", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: emailVerificationPassword }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        debugToken?: string;
        alreadyVerified?: boolean;
      };
      if (generation !== securityFlowGeneration.current) return;
      if (!response.ok) {
        const messages: Record<string, string> = {
          email_verification_delivery_unavailable:
            "暂时无法发送验证邮件，请稍后再试。",
          email_verification_delivery_failed:
            "验证邮件没有发出，请稍后再试。",
          email_verification_rate_limit_exceeded:
            "验证邮件请求太频繁，请稍后再试。",
          email_verification_unavailable:
            "当前邮箱无法发起验证，请刷新账号资料后重试。",
          current_password_required: "请输入当前网站登录密码。",
          invalid_credentials: "当前密码不正确，请重新输入。",
          personal_security_unavailable: "账号验证暂时不可用，请稍后再试。",
        };
        setProfileFeedback(
          messages[payload.error ?? ""] || "验证请求没有完成，请稍后再试。",
        );
        return;
      }
      if (payload.alreadyVerified) {
        setProfileFeedback("邮箱已经验证。无需重复操作。");
        onAuthChanged();
      } else {
        setEmailVerificationOpen(true);
        setEmailVerificationToken(payload.debugToken ?? "");
        setProfileFeedback(payload.debugToken ? "已生成邮箱验证令牌，请继续验证。"
          : "验证邮件已发送，请在当前浏览器、当前账号中，于邮件注明的有效期内填写验证令牌。");
      }
    } catch {
      if (generation === securityFlowGeneration.current) setProfileFeedback("账号服务暂时离线，没有发起验证。");
    } finally {
      if (generation === securityFlowGeneration.current) {
        setEmailVerificationPassword("");
        setAccountBusy("");
      }
    }
  };

  const confirmEmailVerification = async (event: React.FormEvent) => {
    event.preventDefault();
    const generation = securityFlowGeneration.current;
    setAccountBusy("email-verification-confirm");
    setProfileFeedback("");
    try {
      const response = await fetch("/api/auth/email/verification/confirm", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: emailVerificationToken.trim() }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (generation !== securityFlowGeneration.current) return;
      if (!response.ok) {
        setProfileFeedback(
          payload.error === "invalid_email_verification"
            ? "邮箱验证令牌无效、已使用或已过期。请在申请邮件的浏览器与账号中操作。"
            : "邮箱验证没有完成，请稍后再试。",
        );
        return;
      }
      setEmailVerificationToken("");
      setEmailVerificationOpen(false);
      setProfileFeedback("邮箱验证完成。");
      onAuthChanged();
    } catch {
      if (generation === securityFlowGeneration.current) setProfileFeedback("账号服务暂时离线，邮箱状态没有更改。");
    } finally {
      if (generation === securityFlowGeneration.current) setAccountBusy("");
    }
  };

  return (
    <div className={`page-wrap me-page ${meStyles.workspace}`}>
      <header className="workspace-heading">
        <div>
          <h1>我的</h1>
        </div>
      </header>
      {academicSnapshot?.examStatus ? (
        <section className={academicStyles.meExamSummary} aria-label="考试安排未同步">
          <div>
            <span>考试安排</span>
            <strong>
              {academicSnapshot.examStatus === "stale" ? "本次未更新" : "尚未同步"}
            </strong>
            <p>课表已保存；请从“课程”重新更新考试安排。</p>
          </div>
          <button onClick={onOpenCourses}>去更新</button>
        </section>
      ) : upcomingExams.length > 0 && (
        <section className={academicStyles.meExamSummary} aria-label="我的考试">
          <div>
            <span>考试</span>
            <strong>{upcomingExams[0].courseName || upcomingExams[0].courseCode}</strong>
            <p>
              {upcomingExams[0].date || "日期待定"} · {[upcomingExams[0].startTime, upcomingExams[0].endTime].filter(Boolean).join("–") || "时间待定"} · {upcomingExams[0].location || "考场待定"}
            </p>
          </div>
          <button onClick={onOpenExams}>
            {upcomingExams.length > 1 ? `查看 ${upcomingExams.length} 场考试` : "查看考试"}
          </button>
        </section>
      )}
      {trainingPlan && (
        <section className={courseStyles.profileStudySummary} aria-label="本学期培养方案课程">
          <div>
            <span>本学期培养方案</span>
            <strong>{currentPlanCourses.length} 门培养方案课程在修</strong>
            <p>
              {currentPlanCourses.length
                ? currentPlanCourses.map((course) => course.courseName).join("、")
                : `已修 ${formatPlanCredits(trainingPlan.earnedCredits ?? null)}，本学期暂未匹配到培养方案课程。`}
            </p>
          </div>
          <button onClick={onOpenCourses}>查看课程</button>
        </section>
      )}
      <section className={meStyles.overview} aria-label="个人概况">
        <i>{saved.profile ? courseMark(major?.name ?? "我") : "我"}</i>
        <div className={meStyles.identity}>
          <span>个人档案</span>
          <h2>{major?.name ?? "尚未设置专业"}</h2>
          <p>
            {saved.profile
              ? `${saved.profile.entranceYear} 级 · ${saved.profile.className || "未选择班级"}`
              : "设置专业和班级后，可按你的课程排序。"}
          </p>
        </div>
        <dl>
          <div>
            <dt>课表方案</dt>
            <dd>{saved.plans.length}</dd>
          </div>
          <div>
            <dt>保存</dt>
            <dd>{syncCopy[0]}</dd>
          </div>
        </dl>
        <button onClick={onSetup}>选择班级</button>
      </section>
      <section
        className={`account-center account-${account.status}`}
        aria-labelledby="account-center-title"
      >
        <header>
          <div>
            <span>账号与同步</span>
            <h2 id="account-center-title">
              {account.status === "authenticated"
                ? account.user?.displayName || account.user?.username || "同学"
                : account.status === "loading"
                  ? "正在查看登录状态"
                  : "登录或创建账号"}
            </h2>
            <p>
              {account.status === "authenticated"
                ? syncCopy[0]
                : "登录后可在其他设备继续使用。"}
            </p>
          </div>
          <button
            type="button"
            className={meStyles.accountToggle}
            aria-expanded={accountOpen}
            onClick={() => {
              if (accountOpen) clearSensitiveAccountInputs();
              setAccountOpen((current) => !current);
            }}
          >
            {accountOpen
              ? "收起"
              : account.status === "authenticated"
                ? "管理账号"
                : "登录"}
          </button>
        </header>

        {accountOpen && account.status === "loading" && (
          <div className="account-loading" aria-live="polite">
            <span />
            <p>正在确认这台设备的登录状态…</p>
          </div>
        )}

        {accountOpen && account.status === "anonymous" && (
          <div className="account-login account-login-v2">
            <div className="account-local-note">
              <b>现在的数据只保存在这台设备</b>
              <p>清理微信或浏览器缓存前，请先导出课表图片留存。</p>
            </div>
            {account.credentialsAvailable ? (
              <div className="credential-gateway">
                <nav aria-label="账号操作">
                  <button
                    type="button"
                    aria-pressed={credentialMode === "login"}
                    onClick={() => changeCredentialMode("login")}
                  >
                    登录
                  </button>
                  <button
                    type="button"
                    aria-pressed={credentialMode === "register"}
                    onClick={() => changeCredentialMode("register")}
                  >
                    创建账号
                  </button>
                </nav>
                <form onSubmit={submitCredentials}>
                  {credentialMode === "register" && (
                    <FormField label="用户名" className="credential-field">
                      <input
                        required
                        autoComplete="username"
                        value={credentialForm.username}
                        onChange={(event) =>
                          setCredentialForm((current) => ({
                            ...current,
                            username: event.target.value,
                          }))
                        }
                        placeholder="起个名字吧"
                      />
                    </FormField>
                  )}
                  {credentialMode === "register" ? (
                    <FormField label="邮箱" className="credential-field">
                      <input
                        required
                        type="email"
                        maxLength={254}
                        autoComplete="email"
                        disabled={accountBusy === "credential-code"}
                        value={credentialForm.email}
                        onChange={(event) => {
                          setRegistrationChallengeId("");
                          setCredentialForm((current) => ({
                            ...current,
                            email: event.target.value,
                            registrationCode: "",
                          }))
                        }}
                        placeholder="用于登录和找回密码"
                      />
                    </FormField>
                  ) : (
                    (credentialMode !== "reset" || !resetConfirmationOpen) && (
                      <FormField
                        label={credentialMode === "login" ? "用户名或邮箱" : "账号邮箱"}
                        className="credential-field"
                      >
                        <input
                          required
                          maxLength={254}
                          autoComplete={
                            credentialMode === "login" ? "username" : "email"
                          }
                          value={credentialForm.identifier}
                          onChange={(event) =>
                            setCredentialForm((current) => ({
                              ...current,
                              identifier: event.target.value,
                            }))
                          }
                          placeholder={
                            credentialMode === "login"
                              ? "海边自习室 / you@example.com"
                              : "you@example.com"
                          }
                        />
                      </FormField>
                    )
                  )}
                  {credentialMode === "reset" && (
                    <p className="credential-feedback">
                      邮件找回仅适用于已验证邮箱。老账号可登录后自愿补验证；如果忘记密码且邮箱未验证，请联系站长人工恢复。
                    </p>
                  )}
                  {credentialMode === "reset" && resetConfirmationOpen && (
                    <FormField label="一次性重置码" hint="粘贴邮件中的完整 43 位重置码，请勿转发" className="credential-field">
                      <input required maxLength={64} autoComplete="one-time-code" spellCheck={false}
                        value={credentialForm.resetToken}
                        onChange={(event) => setCredentialForm((current) => ({ ...current, resetToken: event.target.value }))}
                        placeholder="邮件中的重置码" />
                    </FormField>
                  )}
                  {credentialMode === "register" && (
                    <FormField label="邮箱验证码" hint="5 分钟内有效，请在本浏览器完成注册" className="credential-field">
                      <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
                        value={credentialForm.registrationCode}
                        onChange={(event) => setCredentialForm((current) => ({ ...current, registrationCode: event.target.value }))}
                        placeholder="6 位数字" />
                      <button type="button" disabled={Boolean(accountBusy) || registrationSeconds > 0 || !credentialForm.email}
                        onClick={() => void requestRegistrationCode()}>
                        {accountBusy === "credential-code" ? "正在申请…" :
                          registrationSeconds > 0 ? `${registrationSeconds} 秒后可重发` : "发送验证码"}
                      </button>
                    </FormField>
                  )}
                  {(credentialMode !== "reset" || resetConfirmationOpen) && (
                    <FormField
                      label={credentialMode === "reset" ? "新密码" : "密码"}
                      className="credential-field"
                    >
                      <input
                        required
                        type="password"
                        minLength={credentialMode === "login" ? 1 : undefined}
                        autoComplete={
                          credentialMode === "login"
                            ? "current-password"
                            : "new-password"
                        }
                        value={credentialForm.password}
                        onChange={(event) =>
                          setCredentialForm((current) => ({
                            ...current,
                            password: event.target.value,
                          }))
                        }
                        placeholder={
                          credentialMode === "login"
                            ? "输入密码"
                            : "设置密码"
                        }
                      />
                    </FormField>
                  )}
                  {credentialMode === "register" && (
                    <FormField
                      label="学号"
                      hint="选填，不会自动认证身份"
                      className="credential-field"
                    >
                      <input
                        maxLength={32}
                        autoComplete="off"
                        value={credentialForm.schoolAccount}
                        onChange={(event) =>
                          setCredentialForm((current) => ({
                            ...current,
                            schoolAccount: event.target.value,
                          }))
                        }
                        placeholder="填写学号"
                      />
                    </FormField>
                  )}
                  {credentialMode === "register" && (
                    <label className="credential-nickname-option">
                      <input type="checkbox" checked={useMomoName} onChange={(event) => setUseMomoName(event.target.checked)} />
                      昵称使用 momo
                    </label>
                  )}
                  {credentialFeedback && (
                    <p className="credential-feedback" aria-live="polite">
                      {credentialFeedback}
                    </p>
                  )}
                  <button
                    className="credential-submit"
                    disabled={accountBusy.startsWith("credential-")}
                  >
                    {credentialMode === "login"
                      ? "登录并同步"
                      : credentialMode === "register"
                        ? "创建账号"
                        : resetConfirmationOpen
                          ? "保存新密码"
                          : "发送重置邮件"}
                  </button>
                </form>
                <footer>
                  {credentialMode === "login" && (
                    <button
                      type="button"
                      disabled={!account.passwordResetAvailable}
                      title={
                        account.passwordResetAvailable
                          ? "找回密码"
                          : "暂时无法通过邮件找回密码"
                      }
                      onClick={() => changeCredentialMode("reset")}
                    >
                      {account.passwordResetAvailable
                        ? "忘记密码？"
                        : "暂不支持邮件找回"}
                    </button>
                  )}
                  {credentialMode === "reset" && (
                    <button type="button" disabled={Boolean(accountBusy)} onClick={() => {
                      setResetConfirmationOpen((current) => !current);
                      setCredentialForm((current) => ({ ...current, resetToken: "", password: "" }));
                      setCredentialFeedback("");
                    }}>
                      {resetConfirmationOpen ? "重新申请重置邮件" : "已有重置码"}
                    </button>
                  )}
                </footer>
              </div>
            ) : (
              <p className="credential-unavailable">
                账号服务正在维护，本机功能不受影响。
              </p>
            )}
            <div className="wechat-login-row">
              <span>微信入口</span>
              <button
                onClick={onLogin}
                disabled={!account.wechatAvailable}
                title={
                  account.wechatAvailable
                    ? "使用微信账号登录"
                    : "微信登录暂未开放"
                }
              >
                {account.wechatAvailable ? "微信登录" : "暂未开放"}
              </button>
            </div>
          </div>
        )}

        {accountOpen && account.status === "authenticated" && (
          <>
            <section className="account-profile" aria-labelledby="account-profile-title">
              <header>
                <div>
                  <span>账号资料</span>
                  <h3 id="account-profile-title">
                    @{account.user?.username || "未设置用户名"}
                  </h3>
                </div>
                <div className="account-profile-actions">
                  <label>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={accountBusy === "avatar"}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) void uploadAccountAvatar(file);
                      }}
                    />
                    <span>
                      {accountBusy === "avatar" ? "正在处理" : "更换头像"}
                    </span>
                  </label>
                  {account.user?.avatarUrl && (
                    <button
                      type="button"
                      disabled={accountBusy === "avatar-delete"}
                      onClick={() => void deleteAccountAvatar()}
                    >
                      删除头像
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!profileEditing) {
                        setProfileForm({
                          username: account.user?.username ?? "",
                          displayName: ownAccountName,
                          schoolAccount: account.user?.schoolAccount ?? "",
                        });
                      }
                      setProfileEditing((current) => !current);
                      setProfileFeedback("");
                    }}
                  >
                    {profileEditing ? "取消" : "编辑资料"}
                  </button>
                </div>
              </header>
              {profileEditing ? (
                <>
                <form onSubmit={submitAccountNameChange}>
                  <FormField label="用户名" className="profile-field">
                    <input
                      required={Boolean(account.user?.username)}
                      autoComplete="username"
                      value={profileForm.username}
                      onChange={(event) =>
                        setProfileForm((current) => ({
                          ...current,
                          username: event.target.value,
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="昵称" className="profile-field">
                    <input
                      required
                      autoComplete="nickname"
                      value={profileForm.displayName}
                      onChange={(event) =>
                        setProfileForm((current) => ({
                          ...current,
                          displayName: event.target.value,
                        }))
                      }
                    />
                  </FormField>
                  <button disabled={Boolean(accountBusy) || nameChangeLoading || nameChange?.status === "pending"}>提交改名申请</button>
                </form>
                <form onSubmit={saveAccountProfile}>
                  <FormField
                    label="学号"
                    hint="选填，修改后需重新验证"
                    className="profile-field"
                  >
                    <input
                      maxLength={32}
                      autoComplete="off"
                      value={profileForm.schoolAccount}
                      onChange={(event) =>
                        setProfileForm((current) => ({
                          ...current,
                          schoolAccount: event.target.value,
                        }))
                      }
                    />
                  </FormField>
                  {profileFeedback && (
                    <p aria-live="polite">{profileFeedback}</p>
                  )}
                  <button disabled={accountBusy === "profile"}>
                    保存学号
                  </button>
                </form>
                </>
              ) : (
                <dl>
                  <div>
                    <dt>邮箱</dt>
                    <dd>{account.user?.email || "未绑定"}</dd>
                    <small>
                      {account.user?.emailVerified ? "已验证" : "待验证"}
                    </small>
                  </div>
                  <div>
                    <dt>学号</dt>
                    <dd>{account.user?.schoolAccount || "未填写"}</dd>
                    <small>
                      {account.user?.schoolAccountVerified
                        ? "已验证"
                        : account.user?.schoolAccount
                          ? "未验证，不作为学生身份凭据"
                          : "选填"}
                    </small>
                  </div>
                  <div>
                    <dt>加入时间</dt>
                    <dd>
                      {account.user?.createdAt
                        ? new Date(account.user.createdAt).toLocaleDateString(
                            "zh-CN",
                          )
                        : "—"}
                    </dd>
                  </div>
                </dl>
              )}
              {nameChange && nameChange.userId === account.user?.id && (
                <p className="profile-feedback" aria-live="polite">
                  {nameChange.status === "pending" ? "改名申请待审核" : nameChange.status === "approved" ? "改名申请已通过" : nameChange.status === "rejected" ? "改名申请未通过" : "改名申请已取消"}
                  {nameChange.requestedUsername ? ` · 用户名：${nameChange.requestedUsername}` : ""}
                  {nameChange.requestedDisplayName ? ` · 昵称：${nameChange.requestedDisplayName}` : ""}
                  {nameChange.reason ? ` · ${nameChange.reason}` : ""}
                </p>
              )}
              {nameChangeFeedback && <p className="profile-feedback" aria-live="polite">{nameChangeFeedback}</p>}
              <div className="account-name-mode">
                <div>
                  <b>东财墙昵称</b>
                  <p>{currentNameMode === "momo" ? <><MomoMark /> momo</> : ownAccountName || "尚未设置自己的名字"}</p>
                </div>
                {nameModeConfirm ? (
                  <div>
                    <p>切换为{ nameModeConfirm === "momo" ? " momo" : "自己的名字" }后，7 天内无法再次切换。</p>
                    <button type="button" disabled={Boolean(accountBusy)} onClick={() => void switchAccountNameMode()}>确认切换</button>
                    <button type="button" disabled={Boolean(accountBusy)} onClick={() => setNameModeConfirm(null)}>取消切换</button>
                  </div>
                ) : (
                  <button type="button" disabled={Boolean(accountBusy) || nameModeCoolingDown || (currentNameMode === "momo" && !ownAccountName)} onClick={() => setNameModeConfirm(currentNameMode === "momo" ? "name" : "momo")}>
                    {currentNameMode === "momo" ? "切回自己的名字" : "切换为 momo"}
                  </button>
                )}
                {nameModeCoolingDown && <p>可在 {new Date(nameModeAvailableAt).toLocaleString("zh-CN")} 再次切换。</p>}
                {currentNameMode === "momo" && !ownAccountName && <p>先提交自己的名字，管理员通过后即可切换。</p>}
                {nameModeFeedback && <p aria-live="polite">{nameModeFeedback}</p>}
              </div>
              {!profileEditing &&
                account.user?.email &&
                !account.user.emailVerified && (
                  <div className="account-email-verification">
                    <div>
                      <b>验证邮箱</b>
                      <p>
                        老账号仍可正常登录。验证邮箱后可用于找回密码；请确认这是自己的邮箱，验证令牌仅可使用一次，请勿转发。
                      </p>
                    </div>
                    {emailVerificationOpen ? (
                      <form onSubmit={confirmEmailVerification}>
                        <FormField label="邮箱验证令牌" hint="粘贴邮件中的完整 43 位令牌" className="verification-field">
                          <input
                            required
                            maxLength={64}
                            autoComplete="one-time-code"
                            spellCheck={false}
                            value={emailVerificationToken}
                            onChange={(event) =>
                              setEmailVerificationToken(event.target.value)
                            }
                          />
                        </FormField>
                        <button
                          disabled={
                            accountBusy === "email-verification-confirm"
                          }
                        >
                          {accountBusy === "email-verification-confirm"
                            ? "正在验证"
                            : "完成验证"}
                        </button>
                        <button type="button" disabled={Boolean(accountBusy)} onClick={() => {
                          setEmailVerificationOpen(false);
                          setEmailVerificationToken("");
                          setEmailVerificationPassword("");
                          setProfileFeedback("");
                        }}>
                          重新发送验证邮件
                        </button>
                      </form>
                    ) : account.emailVerificationAvailable ? (
                      <form onSubmit={(event) => { event.preventDefault(); void requestEmailVerification(); }}>
                        <FormField label="当前密码" hint="填写网站登录密码，确认由本人发起验证" className="verification-field">
                          <input required type="password" maxLength={256} autoComplete="current-password"
                            value={emailVerificationPassword}
                            onChange={(event) => setEmailVerificationPassword(event.target.value)} />
                        </FormField>
                        <button disabled={Boolean(accountBusy)}>
                          {accountBusy === "email-verification-request" ? "正在发送" : "发送验证邮件"}
                        </button>
                        <button type="button" disabled={Boolean(accountBusy)} onClick={() => {
                          setEmailVerificationOpen(true);
                          setEmailVerificationPassword("");
                          setEmailVerificationToken("");
                          setProfileFeedback("");
                        }}>
                          我已收到验证邮件
                        </button>
                      </form>
                    ) : (
                      <small>邮件验证暂未开放</small>
                    )}
                  </div>
                )}
              {!profileEditing && profileFeedback && (
                <p className="account-profile-feedback" aria-live="polite">
                  {profileFeedback}
                </p>
              )}
            </section>
            {anonymousImportAvailable && (
              <div className="account-import-notice" role="status">
                <div>
                  <b>这台设备还有未登录时保存的内容</b>
                  <p>
                    是否把这些课表、日程和作业导入当前账号？
                  </p>
                </div>
                <div>
                  <button onClick={onImportAnonymousData}>
                    导入当前账号
                  </button>
                  <button onClick={onKeepAnonymousDataSeparate}>
                    暂不导入
                  </button>
                </div>
              </div>
            )}
            <div className={`sync-state sync-${syncStatus}`}>
              <span>{syncStatus === "synced" ? "✓" : syncStatus === "conflict" ? "!" : "↻"}</span>
              <div>
                <b>{syncCopy[0]}</b>
                <p>{syncCopy[1]}</p>
              </div>
              {syncStatus === "conflict" && (
                <div className="sync-conflict-actions">
                  <button onClick={() => onResolveSyncConflict("local")}>
                    保留本机修改
                  </button>
                  <button onClick={() => onResolveSyncConflict("cloud")}>
                    使用云端版本
                  </button>
                </div>
              )}
            </div>

            <div className="device-center">
              <header>
                <div>
                  <span>登录设备</span>
                  <h3>{devices.length || 1} 台设备</h3>
                </div>
                <small>不认识的设备可以立即退出</small>
              </header>
              <div>
                {devices.map((device) => (
                  <article key={device.id}>
                    <i>{device.current ? "本" : "端"}</i>
                    <div>
                      <b>
                        {device.current ? "当前设备" : device.label}
                        {device.active && <em>在线</em>}
                      </b>
                      <small>
                        最近使用{" "}
                        {new Date(device.lastSeenAt).toLocaleString("zh-CN", {
                          month: "numeric",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </small>
                    </div>
                    <button
                      disabled={accountBusy === device.id}
                      onClick={async () => {
                        setAccountBusy(device.id);
                        await onRevokeDevice(device.id);
                        setAccountBusy("");
                      }}
                    >
                      {device.current ? "退出此设备" : "移除"}
                    </button>
                  </article>
                ))}
              </div>
            </div>

            <footer className="account-actions">
              {account.user?.role === "admin" && (
                <a href="/admin">管理后台</a>
              )}
              <button
                disabled={Boolean(accountBusy)}
                onClick={async () => {
                  setAccountBusy("logout");
                  await onLogout();
                  setAccountBusy("");
                }}
              >
                退出登录
              </button>
              <button onClick={() => setDeleteOpen(true)}>注销账号</button>
            </footer>
          </>
        )}
      </section>
      <WallEntry />
      {account.status === "authenticated" && (
        <a className="community-personal-entry" href="/community/saved">
          东财墙收藏与屏蔽 <span aria-hidden="true">→</span>
        </a>
      )}
      {account.status === "authenticated" && <a className="community-personal-entry" href="/feedback">我的反馈 <span aria-hidden="true">→</span></a>}
      <details className={`campus-gateway ${meStyles.campusDetails}`}>
        <summary>
          <span>
            <b>学校服务</b>
            <em>图书馆 · 校园码 · 白果云</em>
          </span>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </summary>
        <nav aria-label="东财常用服务">
          <a href={campusLinks.library} target="_blank" rel="noreferrer">
            <i>座</i>
            <span>
              <b>我去图书馆</b>
            </span>
            <em>↗</em>
          </a>
          <a href={campusLinks.campusCard} target="_blank" rel="noreferrer">
            <i>码</i>
            <span>
              <b>东财校园码</b>
            </span>
            <em>↗</em>
          </a>
          <a href={campusLinks.ginkgo} target="_blank" rel="noreferrer">
            <i>果</i>
            <span>
              <b>白果云</b>
            </span>
            <em>↗</em>
          </a>
        </nav>
      </details>
      <section className={meStyles.pluginDownload} aria-labelledby="ginkgo-plugin-title">
        <div className={meStyles.pluginHeader}>
          <div>
            <small>Windows · Chrome / Edge</small>
            <h2 id="ginkgo-plugin-title">白果云插件</h2>
            <p>v0.1.0 · ZIP 安装包</p>
          </div>
          <a href={campusLinks.ginkgoPlugin} target="_blank" rel="noopener noreferrer" aria-label="下载白果云插件 ZIP">
            下载插件 <span aria-hidden="true">↓</span>
          </a>
        </div>
        <details className={meStyles.pluginGuide}>
          <summary>怎么安装</summary>
          <ol>
            <li>下载后，解压 <code>DUFE-Ginkgo-Downloader-v0.1.0.zip</code>。</li>
            <li>在电脑浏览器的地址栏输入 <code>chrome://extensions</code>；Edge 用户输入 <code>edge://extensions</code>。</li>
            <li>开启“开发者模式”，点击“加载已解压的扩展程序”。</li>
            <li>选择解压后的 <code>DUFE-Ginkgo-Downloader-v0.1.0</code> 文件夹。</li>
            <li>登录白果云，打开课程或章节页面即可使用。</li>
          </ol>
        </details>
      </section>
      <CompetitionsGateway />
      <CampusAlmanac />
      <KnowledgeTribute />
      <section className="trust-panel">
        <div>
          <h2>本机数据由你控制</h2>
        </div>
        <p>
          {account.status === "authenticated"
            ? "清除这台设备的缓存后会重新读取云端内容，不删除云端课表。尚未同步的本机修改会丢失。"
            : "清除后，这台设备上的专业、课表、日程和作业会被移除。"}
        </p>
        <button
          onClick={() => {
            if (confirm(account.status === "authenticated"
              ? "确认清除本机缓存并重新同步？云端内容不删除，尚未同步的本机修改会丢失。"
              : "确认清除这台设备上的专业、课表、日程和作业吗？")) onClearLocal();
          }}
        >
          {account.status === "authenticated" ? "清除缓存并重新同步" : "清除本机数据"}
        </button>
      </section>
      {deleteOpen && (
        <div
          className="modal-backdrop account-delete-backdrop"
          onMouseDown={() => setDeleteOpen(false)}
        >
          <section
            className="account-delete-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <span>不可撤销</span>
            <h2 id="delete-account-title">注销东财之影账号</h2>
            <p>
              所有设备都会退出，云端课表、日程、作业和偏好将永久删除。
            </p>
            <label>
              <span>输入“注销账号”继续</span>
              <input
                name="delete-account-confirmation"
                autoComplete="off"
                value={deletePhrase}
                onChange={(event) => setDeletePhrase(event.target.value)}
                placeholder="注销账号"
              />
            </label>
            <div>
              <button onClick={() => setDeleteOpen(false)}>取消</button>
              <button
                disabled={
                  deletePhrase !== "注销账号" || accountBusy === "delete"
                }
                onClick={async () => {
                  setAccountBusy("delete");
                  const deleted = await onDeleteAccount();
                  setAccountBusy("");
                  if (deleted) {
                    setDeleteOpen(false);
                    setDeletePhrase("");
                  }
                }}
              >
                确认注销
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function SearchCommand({
  query,
  setQuery,
  kind,
  setKind,
  items,
  loading,
  unavailable,
  onRetry,
  onSelect,
  onClose,
}: {
  query: string;
  setQuery: (v: string) => void;
  kind: SearchKind;
  setKind: (v: SearchKind) => void;
  items: SearchItem[];
  loading: boolean;
  unavailable: boolean;
  onRetry: () => void;
  onSelect: (item: SearchItem) => void;
  onClose: () => void;
}) {
  const panelRef = useModalFocus<HTMLElement>(true, onClose);
  const kinds: Array<[SearchKind, string]> = [
    ["all", "全部"],
    ["material", "资料"],
    ["course", "课程"],
    ["teacher", "教师"],
    ["room", "教室"],
  ];
  return (
    <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) { event.preventDefault(); onClose(); }
    }}>
      <section
        ref={panelRef}
        className="command-panel"
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          const results = [...(panelRef.current?.querySelectorAll<HTMLButtonElement>(".command-results > button") ?? [])];
          if (!results.length) return;
          if (event.target !== panelRef.current?.querySelector("input") && !results.includes(event.target as HTMLButtonElement)) return;
          event.preventDefault();
          const current = results.indexOf(document.activeElement as HTMLButtonElement);
          const next = current < 0 ? (event.key === "ArrowDown" ? 0 : results.length - 1) : (current + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
          results[next].focus();
        }}
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="全站搜索"
      >
        <header>
          <span><UiIcon name="search" /></span>
          <input
            autoFocus
            aria-label="搜索课程、资料、教师或教室"
            name="global-search"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索课程、资料、教师或教室…"
          />
          <button onClick={onClose} aria-label="关闭全站搜索">ESC</button>
        </header>
        <nav>
          {kinds.map(([id, label]) => (
            <button
              key={id}
              className={kind === id ? "active" : ""}
              onClick={() => setKind(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="command-results">
          {query.trim() ? (
            items.length ? (
              items.map((item) => (
                <button key={item.key} onClick={() => onSelect(item)}>
                  <i>
                    {item.kind === "material"
                      ? "资料"
                      : item.kind === "course"
                        ? "课程"
                        : item.kind === "teacher"
                          ? "教师"
                          : "教室"}
                  </i>
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.meta}</small>
                  </span>
                  <b>↗</b>
                </button>
              ))
            ) : (
              <div className="search-zero" role="status">
                <strong>{loading ? "正在查找…" : unavailable ? "部分搜索数据暂时未能加载" : "没搜到"}</strong>
                <p>
                  {loading ? "课程与资料准备好后，结果会显示在这里。" : unavailable ? "请重试，或先从首页浏览教师评价与课程资料。" : "试试课程简称、课程号、教师姓名或教室。"}
                </p>
                {unavailable && !loading && <button onClick={onRetry}>重新加载搜索数据</button>}
              </div>
            )
          ) : (
            <div className="search-hints">
              <span>试着搜</span>
              <button onClick={() => setQuery("中财")}>中财</button>
              <button onClick={() => setQuery("高数")}>高数</button>
              <button onClick={() => setQuery("笃行楼")}>笃行楼</button>
            </div>
          )}
        </div>
        <footer>
          <span>↑↓ 浏览</span>
          <span>Enter 打开</span>
          <span>Ctrl / ⌘ K 唤起</span>
        </footer>
      </section>
    </div>
  );
}

function CourseDrawer({
  catalogId,
  course,
  materials,
  materialsStatus,
  offerings,
  activeIds,
  activeSchedules,
  addTarget,
  onAddMany,
  onClose,
  selectedMeetingId = "",
  fromRoom = false,
}: {
  catalogId: string;
  course: Course;
  materials: Material[];
  materialsStatus: MaterialsLoadStatus;
  offerings: Schedule[];
  activeIds: Set<string>;
  activeSchedules: Schedule[];
  addTarget: "课表" | "选课方案";
  onAddMany: (ids: string[], label?: string) => void;
  onClose: () => void;
  selectedMeetingId?: string;
  fromRoom?: boolean;
}) {
  const drawerRef = useModalFocus<HTMLElement>(true, onClose);
  const returnTo = typeof window === "undefined" ? undefined : localHref(new URL(window.location.href));
  const [showOtherSections, setShowOtherSections] = useState(!selectedMeetingId);
  const [sectionQuery, setSectionQuery] = useState("");
  const [teacherFilter, setTeacherFilter] = useState("all");
  const [weekdayFilter, setWeekdayFilter] = useState(0);
  const [blockFilter, setBlockFilter] = useState(0);
  const [weekFilter, setWeekFilter] = useState(0);
  const [buildingFilter, setBuildingFilter] = useState("all");
  const [conflictFilter, setConflictFilter] = useState<
    "all" | "available" | "conflict"
  >("all");
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const sectionMap = new Map<string, Schedule[]>();
  for (const offering of offerings) {
    const sectionKey =
      offering.sectionId ??
      `${offering.courseId}-${offering.teacher}-${offering.classNames}`;
    const section = sectionMap.get(sectionKey) ?? [];
    section.push(offering);
    sectionMap.set(sectionKey, section);
  }
  const sections = [...sectionMap.entries()]
    .map(([id, meetings]) => {
      const conflicts = scheduleConflictDetails(meetings, activeSchedules);
      return {
        id,
        teachers: [...new Set(meetings.flatMap(meetingTeachers))],
        meetings: meetings.sort(
          (a, b) => a.weekday - b.weekday || a.block - b.block,
        ),
        conflict: conflicts.length > 0,
        conflicts,
      };
    })
    .sort((a, b) => {
      const firstA = a.meetings[0];
      const firstB = b.meetings[0];
      return (
        firstA.teacher.localeCompare(firstB.teacher, "zh-CN") ||
        firstA.classNames.localeCompare(firstB.classNames, "zh-CN")
      );
    });
  const teachers = [
    ...new Set(offerings.flatMap(meetingTeachers)),
  ].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const offeringBuildings = [
    ...new Set(
      offerings.map((offering) => offering.building).filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const sectionNeedle = normalize(sectionQuery);
  const focusedSection = sections.find((section) => section.meetings.some((meeting) => meeting.id === selectedMeetingId));
  const filteredSections = sections.filter((section) => {
    if (!showOtherSections && section !== focusedSection) return false;
    const first = section.meetings[0];
    if (!first) return false;
    if (teacherFilter !== "all" && !section.meetings.some(
      (meeting) => meetingTeachers(meeting).includes(teacherFilter),
    )) return false;
    if (
      weekdayFilter &&
      !section.meetings.some((meeting) => meeting.weekday === weekdayFilter)
    ) {
      return false;
    }
    if (
      blockFilter &&
      !section.meetings.some((meeting) => meeting.block === blockFilter)
    ) {
      return false;
    }
    if (
      weekFilter &&
      !section.meetings.some((meeting) =>
        scheduleOccursInWeek(meeting, weekFilter),
      )
    ) {
      return false;
    }
    if (
      buildingFilter !== "all" &&
      !section.meetings.some(
        (meeting) => meeting.building === buildingFilter,
      )
    ) {
      return false;
    }
    if (conflictFilter === "available" && section.conflict) return false;
    if (conflictFilter === "conflict" && !section.conflict) return false;
    if (
      sectionNeedle &&
      !normalize(
        section.meetings
          .map(
            (meeting) =>
              `${meeting.teacher} ${meeting.classNames} ${meeting.building}${meeting.room} ${meeting.timeText}`,
          )
          .join(" "),
      ).includes(sectionNeedle)
    ) {
      return false;
    }
    return true;
  }).sort((left, right) => Number(right === focusedSection) - Number(left === focusedSection));
  const comparedSections = compareIds
    .map((id) => sections.find((section) => section.id === id))
    .filter((section): section is (typeof sections)[number] => Boolean(section));

  function toggleCompare(id: string) {
    setCompareIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : current.length < 4
          ? [...current, id]
          : [...current.slice(1), id],
    );
  }

  return (
    <div className="modal-backdrop drawer-backdrop" onMouseDown={onClose}>
      <aside
        ref={drawerRef}
        className="course-drawer"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="course-drawer-title"
      >
        <header className={courseStyles.contextHeader}>
          {fromRoom ? <button className={courseStyles.contextBack} onClick={onClose}>← 返回教室课表</button> : <span>课程号 {course.id}</span>}
          <button onClick={onClose} aria-label="关闭课程详情">×</button>
        </header>
        <div className="course-drawer-title">
          <i>{courseMark(course.title)}</i>
          <div>
            <p>{course.college}</p>
            <h2 id="course-drawer-title">{course.title}</h2>
            <span>
              {course.credits
                ? `${Number(course.credits)} 学分`
                : course.property || course.category}
            </span>
          </div>
        </div>
        <DataFeedback target={{ type: "course", courseId: course.id, ...(selectedMeetingId ? { meetingId: selectedMeetingId } : {}) }} />
        <section className="course-offerings-section">
          <div className="drawer-section-heading">
            <div>
              <span className="drawer-label">{!showOtherSections ? "当前教学班" : "选择教学班"}</span>
              <small>
                {!showOtherSections && focusedSection ? (focusedSection.meetings[0].sectionCode ? `课序号 ${focusedSection.meetings[0].sectionCode}` : `课程号 ${course.id}`) : <>{sections.length} 个教学班 ·{" "}
                {teachers.length}{" "}
                位教师</>}
              </small>
            </div>
            {selectedMeetingId && sections.length > 1 && <button className={courseStyles.sectionSwitch} type="button" onClick={() => setShowOtherSections((value) => !value)}>
              {showOtherSections ? "只看刚才的教学班" : `查看其他教学班（${sections.length - 1}）`}
            </button>}
          </div>
          {showOtherSections && <><div className="section-filter-bar">
            <input
              aria-label="搜索教学班"
              name="section-search"
              autoComplete="off"
              value={sectionQuery}
              onChange={(event) => setSectionQuery(event.target.value)}
              placeholder="搜教师、班级或教室…"
            />
            <select
              value={teacherFilter}
              onChange={(event) => setTeacherFilter(event.target.value)}
              aria-label="按教师筛选"
            >
              <option value="all">全部教师</option>
              {teachers.map((teacher) => (
                <option key={teacher} value={teacher}>
                  {teacher}
                </option>
              ))}
            </select>
            <select
              value={weekdayFilter}
              onChange={(event) => setWeekdayFilter(Number(event.target.value))}
              aria-label="按星期筛选"
            >
              <option value={0}>全部星期</option>
              {weekdayShort.slice(0, 5).map((day, index) => (
                <option key={day} value={index + 1}>
                  周{day}
                </option>
              ))}
            </select>
            <select
              value={blockFilter}
              onChange={(event) => setBlockFilter(Number(event.target.value))}
              aria-label="按节次筛选"
            >
              <option value={0}>全部节次</option>
              {[1, 2, 3, 4].map((item) => (
                <option key={item} value={item}>
                  第 {item} 大节
                </option>
              ))}
            </select>
            <select
              value={weekFilter}
              onChange={(event) => setWeekFilter(Number(event.target.value))}
              aria-label="按周次筛选"
            >
              <option value={0}>全部周次</option>
              {Array.from({ length: 18 }, (_, index) => index + 1).map(
                (item) => (
                  <option key={item} value={item}>
                    第 {item} 周
                  </option>
                ),
              )}
            </select>
            <select
              value={buildingFilter}
              onChange={(event) => setBuildingFilter(event.target.value)}
              aria-label="按地点筛选"
            >
              <option value="all">全部地点</option>
              {offeringBuildings.map((building) => (
                <option key={building} value={building}>
                  {building}
                </option>
              ))}
            </select>
            <select
              value={conflictFilter}
              onChange={(event) =>
                setConflictFilter(
                  event.target.value as "all" | "available" | "conflict",
                )
              }
              aria-label="按冲突筛选"
            >
              <option value="all">全部状态</option>
              <option value="available">只看不冲突</option>
              <option value="conflict">只看冲突</option>
            </select>
          </div>
          <div className="section-filter-summary">
            <span>找到 {filteredSections.length} 个教学班</span>
            {(sectionQuery ||
              teacherFilter !== "all" ||
              weekdayFilter ||
              blockFilter ||
              weekFilter ||
              buildingFilter !== "all" ||
              conflictFilter !== "all") && (
              <button
                onClick={() => {
                  setSectionQuery("");
                  setTeacherFilter("all");
                  setWeekdayFilter(0);
                  setBlockFilter(0);
                  setWeekFilter(0);
                  setBuildingFilter("all");
                  setConflictFilter("all");
                }}
              >
                清空筛选
              </button>
            )}
          </div>
          </>}
          <div className="offering-list">
            {filteredSections.length ? (
              filteredSections.map((section) => {
                const first = section.meetings[0];
                const added = section.meetings.every((other) =>
                  activeIds.has(other.id) || activeSchedules.some((active) => isSameScheduledMeeting(other, active)),
                );
                const compared = compareIds.includes(section.id);
                return (
                  <article
                    key={section.id}
                    data-section-id={section.id}
                    data-selected={section === focusedSection || undefined}
                    className={`${section.conflict ? "has-conflict" : ""} ${compared ? "is-compared" : ""}`}
                  >
                    <div>
                      <header>
                        {section.teachers.length > 1 ? (
                          <strong>{section.teachers.join("、")}</strong>
                        ) : first.teacher ? (
                          <TeacherRecordLink
                            className="teacher-record-link"
                            returnTo={returnTo}
                            catalogId={catalogId}
                            scheduleId={first.id}
                            teacherName={first.teacher}
                          />
                        ) : <strong>教师未标注</strong>}
                        <span className={section.conflict ? "conflict" : "available"}>
                          {section.conflict ? "与当前课表冲突" : "与课表不冲突"}
                        </span>
                      </header>
                      <small>
                        {first.sequence && `课序 ${first.sequence} · `}{first.classNames || "班级未标注"}
                      </small>
                      <div className="section-meetings">
                        {section.meetings.map((meeting) => (
                          <span key={meeting.id}>
                            {section.teachers.length > 1 && `${meeting.teacher} · `}
                            {weekdayLabels[meeting.weekday % 7]} ·{" "}
                            {meeting.timeText} · {meeting.building}
                            {meeting.room} · {scheduleWeeksLabel(meeting)}
                          </span>
                        ))}
                      </div>
                      <ScheduleConflictReview conflicts={section.conflicts} />
                    </div>
                    <footer>
                      <TeachingSectionLinks catalogId={catalogId} scheduleId={first.id}
                        courseId={course.id} materialCount={materials.length} hasTextbook={Boolean(course.textbook)} returnTo={returnTo} />
                      <button
                        className={`compare-button ${compared ? "active" : ""}`}
                        onClick={() => toggleCompare(section.id)}
                      >
                        {compared ? "已选作比较" : "加入比较"}
                      </button>
                      <button
                        className={added ? "added" : ""}
                        disabled={added}
                        onClick={() =>
                          onAddMany(
                            section.meetings.map((meeting) => meeting.id),
                            course.title,
                          )
                        }
                      >
                        {added ? "已添加" : `加入${addTarget}`}
                      </button>
                    </footer>
                  </article>
                );
              })
            ) : (
              <p className="quiet-empty">{selectedMeetingId && !focusedSection ? "这个教学班已不在当前课程库中，请返回教室课表重新查看。" : offerings.length ? "没找到合适的教学班，少选一个条件试试。" : "本学期暂无可加入的时段，请以学校后续安排为准。"}</p>
            )}
          </div>
        </section>

        {(course.textbook ||
          materials.length > 0 ||
          materialsStatus !== "ready") && (
          <section className="drawer-resources" id="course-drawer-resources">
            <div className="drawer-section-heading">
              <div>
                <span className="drawer-label">教材与学习资料</span>
                <small>
                  {materialsStatus === "idle" || materialsStatus === "loading"
                    ? "正在读取资料…"
                    : materialsStatus === "error"
                      ? "资料清单暂不可用"
                      : `${materials.length} 份资料 · 原件可下载`}
                </small>
              </div>
            </div>
            {materialsStatus === "error" && (
              <p className="quiet-empty" role="alert">
                资料清单没有加载成功。关闭课程后重新打开即可再试。
              </p>
            )}
            {course.textbook && (
              <div className="material-block">
                <span>教材信息</span>
                <strong>{course.textbook}</strong>
                {course.author && (
                  <p>
                    {course.author}
                    {course.publisher ? ` · ${course.publisher}` : ""}
                  </p>
                )}
              </div>
            )}
            {materials.length > 0 && (
              <div className="course-materials">
                <div className="course-material-list">
                  {materials.slice(0, 40).map((item) => (
                    <article key={`${item.id}-${item.courseTitle}-${item.name}`}>
                      <div className="material-file-mark">{item.kind}</div>
                      <div>
                        <small>
                          {item.category || "其他"} · {formatFileSize(item.sizeBytes)}
                        </small>
                        <strong title={item.name}>{item.name}</strong>
                      </div>
                      <div className="material-actions">
                        {item.previewable && (
                          <a href={item.previewUrl} target="_blank" rel="noreferrer">
                            预览
                          </a>
                        )}
                        <a href={item.downloadUrl} download>
                          下载
                        </a>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {comparedSections.length > 0 && (
          <section className="section-compare-tray" aria-label="教学班比较">
            <header>
              <div>
                <span>教学班比较</span>
                <b>{comparedSections.length} / 4</b>
              </div>
              <button onClick={() => setCompareIds([])}>清空</button>
            </header>
            <div>
              {comparedSections.map((section) => {
                const first = section.meetings[0];
                return (
                  <article key={`compare-${section.id}`}>
                    <span className={section.conflict ? "conflict" : "available"}>
                      {section.conflict ? "冲突" : "可用"}
                    </span>
                    {section.teachers.length > 1 ? (
                      <strong>{section.teachers.join("、")}</strong>
                    ) : first.teacher ? (
                      <TeacherRecordLink
                        className="teacher-record-link"
                        catalogId={catalogId}
                        scheduleId={first.id}
                        teacherName={first.teacher}
                      />
                    ) : <strong>教师未标注</strong>}
                    <small>
                      {section.meetings
                        .map(
                          (meeting) =>
                            `${weekdayLabels[meeting.weekday % 7]} ${meeting.timeText}`,
                        )
                        .join(" / ")}
                    </small>
                    <button
                      onClick={() =>
                        onAddMany(
                          section.meetings.map((meeting) => meeting.id),
                          course.title,
                        )
                      }
                    >
                      选择此班
                    </button>
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </aside>
    </div>
  );
}

function ClassSetupFrame({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const panelRef = useModalFocus<HTMLElement>(true, onClose);
  return (
    <div className={classSetupStyles.backdrop} onMouseDown={(event) => {
      if (event.target === event.currentTarget) { event.preventDefault(); onClose(); }
    }}>
      <section ref={panelRef} className={classSetupStyles.sheet} role="dialog"
        aria-modal="true" aria-labelledby="class-setup-title">
        <header className={classSetupStyles.header}>
          <div><h2 id="class-setup-title">选择班级</h2><p>保存班级信息，不会添加或修改课程。</p></div>
          <button type="button" onClick={onClose} aria-label="关闭班级设置">×</button>
        </header>
        {children}
      </section>
    </div>
  );
}

function Onboarding({
  data, initial, onSkip, onSave, storageHint,
}: {
  data: SiteData;
  initial: Profile | null;
  onSkip: () => void;
  onSave: (profile: Profile) => void;
  storageHint: string;
}) {
  const [entranceYear, setEntranceYear] = useState(initial?.entranceYear ?? 0);
  const [college, setCollege] = useState(initial?.college ?? "");
  const [majorId, setMajorId] = useState(initial?.majorId ?? "");
  const [className, setClassName] = useState(initial?.className ?? "");
  const currentYear = new Date().getFullYear() - (new Date().getMonth() < 7 ? 1 : 0);
  const years = [...new Set([currentYear, currentYear - 1, currentYear - 2, currentYear - 3, ...(initial ? [initial.entranceYear] : [])])].sort((a, b) => b - a);
  const majors = data.majors.filter((item) => item.college === college);
  const major = majors.find((item) => item.id === majorId);
  const aliases = major?.aliases ?? [];
  const classes = [...new Set(data.schedules
    .flatMap((item) => splitClasses(item.classNames))
    .filter((name) => entranceYear && aliases.some((alias) => name.startsWith(`${alias}${String(entranceYear).slice(-2)}`)))
  )].sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
  const profileReady = Boolean(entranceYear && college && major);
  function save() {
    if (!profileReady) return;
    onSave({ entranceYear, college, majorId, className: classes.includes(className) ? className : "" });
  }
  return (
    <ClassSetupFrame onClose={onSkip}>
      <form onSubmit={(event) => { event.preventDefault(); save(); }}>
        <div className={classSetupStyles.fields}>
          <label>入学年份
            <select name="entrance-year" aria-label="入学年份" value={entranceYear || ""} onChange={(event) => {
              setEntranceYear(Number(event.target.value)); setClassName("");
            }}>
              <option value="">请选择入学年份</option>
              {years.map((year) => <option key={year} value={year}>{year} 级</option>)}
            </select>
          </label>
          <label>学院
            <select name="college" aria-label="学院" value={college} onChange={(event) => {
              setCollege(event.target.value); setMajorId(""); setClassName("");
            }}>
              <option value="">请选择学院</option>
              {data.colleges.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
            </select>
          </label>
          <label>专业
            <select name="major" aria-label="专业" value={majorId} disabled={!college} onChange={(event) => {
              setMajorId(event.target.value); setClassName("");
            }}>
              <option value="">{college ? "请选择专业" : "先选择学院"}</option>
              {majors.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label>班级
            <select name="class" aria-label="班级" value={classes.includes(className) ? className : ""} disabled={!profileReady || !classes.length}
              onChange={(event) => setClassName(event.target.value)}>
              <option value="">{!profileReady ? "先选择年份和专业" : classes.length ? "暂不选择班级" : "没有匹配班级"}</option>
              {classes.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        </div>
        <div className={classSetupStyles.preview} aria-live="polite" aria-atomic="true">
          <strong>{className && classes.includes(className) ? className : "班级可稍后选择"}</strong>
          <p>课程通过教务导入或手动添加；保存班级信息不会改变课表。</p>
        </div>
        <footer className={classSetupStyles.actions}>
          <button type="submit" disabled={!profileReady}>保存班级信息</button>
        </footer>
        <p className={classSetupStyles.storage}>{storageHint}</p>
      </form>
    </ClassSetupFrame>
  );
}

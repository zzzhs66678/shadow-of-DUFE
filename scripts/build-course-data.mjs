import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import readExcelFile from "read-excel-file/node";
import {
  extractMeetingTimes,
  parseWeeks,
  splitMeetingLocations,
} from "./course-schedule-logic.mjs";
import { createCourseCatalogId } from "./course-catalog-id.mjs";
import { buildCourseCorePayload } from "./course-core-data.mjs";

const root = resolve(import.meta.dirname, "..");
const inputs = resolve(root, ".codex_tmp/course-workbook-analysis");
const outputPath = resolve(root, "public/data/course-data.json");
const coreOutputPath = resolve(root, "public/data/course-core.json");

// Arguments: original school export, then the pinned December 13 public catalog.
const springPath = resolve(process.argv[2] ?? resolve(inputs, "2026-2027学年第二学期预选课表.xlsx"));
const baselinePath = resolve(process.argv[3] ?? resolve(inputs,
  "catalog-90a50db3828c6fb00d34bdb4cd150fb3ef5be1594e3f45f3a17ba367fa23aa72.json"));
const [springWorkbook, baseline] = await Promise.all([
  readExcelFile(springPath),
  readFile(baselinePath, "utf8").then(JSON.parse),
]);
if (baseline.catalogId !== "course-v1:4f5d83d3cb15503187f15136e53c65a04f0d2960d9ee48218568dafe1eeaabca"
    || createCourseCatalogId(baseline.schedules) !== baseline.catalogId) {
  throw new Error("请核对 2026 年秋季课程目录版本");
}
const [header, ...springRows] = springWorkbook.find(({ sheet }) => sheet === "Sheet1")?.data ?? [];
const columns = "序号 学年学期 开课院系 课程名 课程号 课序号 教师名 教师院系 课程属性 课程类别 学时 学分 教师授课学时 授课时间 上课地点 主修班级".split(" ");
if (!springRows.length || columns.some((name, i) => header[i] !== name)) {
  throw new Error("下学期预选课表为空或表头不匹配");
}
const springSource = basename(springPath);

const { majors, majorAliases, buildings } = baseline;
const program = majors.find((major) =>
  major.college === "数据科学与人工智能学院" && major.name === "数据科学与大数据技术");
if (!program) throw new Error("专业索引缺少数据科学与大数据技术");
program.aliases.push("数智大数据");
majorAliases.push({ college: program.college, name: program.name, alias: "数智大数据", majorId: program.id });
const aliases = new Map(majorAliases.map((item) => [item.alias, item.majorId]));

const clean = (value) => String(value ?? "").trim();
const parseBuilding = (location) =>
  buildings.find((building) => clean(location).includes(building)) ?? "";

const parseVenue = (location) => {
  const value = clean(location);
  const targetBuilding = parseBuilding(value);
  if (targetBuilding) return targetBuilding;
  return value.replace(/^校本部/, "") || "地点待补";
};

const parseRoom = (location, building) => {
  if (!building || !buildings.includes(building)) return "";
  const tail = clean(location).split(building).at(-1) ?? "";
  return tail.replace(/^[（(][^）)]*[）)]/, "").replace(/[^\dA-Za-z-]/g, "");
};

const parseWeekday = (time) => {
  const match = clean(time).match(/星期([一二三四五六日])/);
  return match ? "一二三四五六日".indexOf(match[1]) + 1 : 0;
};

const parsePeriods = (time) => {
  const match = clean(time).match(/第(\d+)(?:-(\d+))?节/);
  if (!match) return [];
  const start = Number(match[1]);
  const end = Number(match[2] ?? match[1]);
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
};

const blockForPeriods = (periods) => {
  if (periods.some((period) => period <= 2)) return 1;
  if (periods.some((period) => period <= 4)) return 2;
  if (periods.some((period) => period <= 7)) return 3;
  return periods.length ? 4 : 0;
};

// Keep the verified fall schedule verbatim. Retired IDs remain resolvable for
// learning materials, but do not become active courses in the new semester.
const isFall = (row) => row.term === "fall";
const schedules = baseline.schedules.filter(isFall);
const fallTeachers = new Map();
for (const row of schedules) {
  if (!fallTeachers.has(row.courseId)) fallTeachers.set(row.courseId, new Set());
  if (row.teacher) fallTeachers.get(row.courseId).add(row.teacher);
}
const courseMap = new Map(baseline.courses.map((course) => {
  const fall = course.terms.includes("fall");
  return [course.id, {
    ...course,
    terms: fall ? ["fall"] : [],
    teachers: fall ? [...(fallTeachers.get(course.id) ?? course.teachers)] : [],
  }];
}));
const relations = new Map();
const publicElectives = new Set();
const sections = new Map();
const unscheduled = [];
const unmatchedClasses = new Set();
const term = "spring";

for (const [i, row] of springRows.entries()) {
  const sourceRow = String(i + 2);
  const [, semester, college, title, courseId, sequence, teacher, , property, category,
    , credits, , time, locationText, classText] = row.map(clean);
  if (semester !== "2026-2027学年第二学期" || !title || !courseId || !sequence || !teacher) {
    throw new Error(`预选课表第 ${sourceRow} 行学期或教学班信息不完整`);
  }
  const metadata = { title, college, category, property, credits };
  let course = courseMap.get(courseId);
  if (!course?.terms.length) {
    course = { id: courseId, ...metadata, textbook: "", publisher: "", author: "", terms: [], teachers: [] };
    courseMap.set(courseId, course);
  }
  if (!course.terms.includes(term)) {
    const changes = Object.entries(metadata).filter(([field, value]) => course[field] !== value);
    if (changes.length) course.spring = Object.fromEntries(changes);
    course.terms.push(term);
  }
  if (!course.teachers.includes(teacher)) course.teachers.push(teacher);

  const classes = classText.split(/[，,、；;]/).map(clean).filter(Boolean);
  if (!classes.length && property === "任选") publicElectives.add(courseId);
  let linked = false;
  for (const name of classes) {
    const match = name.match(/^(.+?)(2[3-6])\d{2}$/u);
    const majorId = match && aliases.get(match[1]);
    if (!majorId) {
      unmatchedClasses.add(name);
      continue;
    }
    linked = true;
    const year = 27 - Number(match[2]);
    relations.set(`${majorId}-${year}-${courseId}`, { majorId, year, term, courseId });
  }

  const classNames = classes.join("、");
  const sectionId = `spring-${courseId}-${sequence}-2027s`;
  const section = sections.get(sectionId) ?? { classNames, title, meetings: new Map() };
  if (section.classNames !== classNames || section.title !== title) {
    throw new Error(`预选课表第 ${sourceRow} 行同一课号和课序号的课程名或主修班级有差异`);
  }
  sections.set(sectionId, section);
  const times = extractMeetingTimes(time);
  const locations = splitMeetingLocations(locationText);
  if (times.join(",") !== time || times.length !== locations.length) {
    throw new Error(`预选课表第 ${sourceRow} 行时间地点不匹配`);
  }
  if (!times.length) {
    unscheduled.push({ term, sourceRow, courseId, sequence, teacher, classNames });
  }
  for (const [i, timeText] of times.entries()) {
    const location = locations[i];
    const key = JSON.stringify([timeText, location]);
    // Preserve every instructor. Co-taught meetings occupy just one slot.
    const shared = section.meetings.get(key);
    if (shared) {
      shared.sourceRows ??= [shared.sourceRow];
      shared.sourceRows.push(sourceRow);
      shared.teachers ??= [shared.teacher];
      shared.teachers.push(teacher);
      shared.teacher = shared.teachers.join("、");
      continue;
    }
    const periods = parsePeriods(timeText);
    const weeks = parseWeeks(timeText);
    const weekday = parseWeekday(timeText);
    const building = parseVenue(location);
    const room = parseRoom(location, building);
    if (!weeks.length || !periods.length || !weekday || (buildings.includes(building) && !room)) {
      throw new Error(`预选课表第 ${sourceRow} 行的时段或教室无效`);
    }
    const meetingIndex = section.meetings.size + 1;
    const baseId = `s27-${courseId}-${sequence}`;
    const meeting = {
      id: meetingIndex === 1 ? baseId : `${baseId}-m${meetingIndex}`,
      sectionId, meetingIndex, sourceRow, term, courseId, title, teacher,
      weekday, block: blockForPeriods(periods), periods, weeks, timeText,
      building, room, classNames, linked, sequence,
    };
    section.meetings.set(key, meeting);
    schedules.push(meeting);
  }
}

// Count source rows separately from meetings even for shared teaching.
const bySource = new Map();
for (const meeting of schedules) {
  for (const line of meeting.sourceRows ?? [meeting.sourceRow]) {
    const key = `${meeting.term}-${line}`;
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push(meeting);
  }
}
const inBuilding = (item) => buildings.includes(item.building);
const allRows = [...bySource.values()];
const roomRows = allRows.filter((items) => items.some(inBuilding));
const multiple = (items) => items.length > 1;
const payload = {
  ...baseline,
  catalogId: createCourseCatalogId(schedules),
  generatedAt: new Date().toISOString(),
  source: "2026-2027学年第一学期正式目录、" + springSource,
  academicYear: "2026-2027",
  courses: [...courseMap.values()].sort((a, b) => a.title.localeCompare(b.title, "zh-CN")),
  majorCourses: [...baseline.majorCourses.filter(isFall), ...relations.values()],
  schedules,
  unscheduled,
  publicElectives: [...baseline.publicElectives.filter(isFall),
    ...[...publicElectives].map((courseId) => ({ courseId, term }))],
  quality: {
    sourceRows: 2660 + springRows.length, // 2,660 fall rows in the pinned release.
    unmatchedClassLabels: unmatchedClasses.size,
    sourceScheduleRows: roomRows.length,
    multiMeetingRows: roomRows.filter(multiple).length,
    allSourceScheduleRows: allRows.length,
    allMultiMeetingRows: allRows.filter(multiple).length,
    roomScheduleRows: schedules.filter(inBuilding).length,
  },
};

const full = JSON.stringify(payload) + "\n";
const core = JSON.stringify(buildCourseCorePayload(payload)) + "\n";
const budget = JSON.parse(await readFile(resolve(root, "performance-budgets.json"), "utf8"));
if (Buffer.byteLength(full) > budget.deferredCourseIndex.maxBytes ||
    Buffer.byteLength(core) > budget.initialRoute.maxBytes) {
  throw new Error("新目录超出网站加载预算");
}
await mkdir(dirname(outputPath), { recursive: true });
await Promise.all([writeFile(outputPath, full), writeFile(coreOutputPath, core)]);
console.log({ springRows: springRows.length, sections: sections.size,
  springMeetings: schedules.filter((item) => item.term === term).length,
  unscheduled: unscheduled.length, unmatched: [...unmatchedClasses], ...payload.quality });

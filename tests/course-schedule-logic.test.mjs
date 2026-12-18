import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  extractMeetingTimes,
  occursInWeek,
  parseWeeks,
  splitMeetingLocations,
} from "../scripts/course-schedule-logic.mjs";

test("splits every meeting while preserving commas inside week expressions", () => {
  const value =
    "5-8周 星期五 第8-9节,1-4,9-18周 星期五 第1-2节,1-18周 星期一 第1-2节";
  assert.deepEqual(extractMeetingTimes(value), [
    "5-8周 星期五 第8-9节",
    "1-4,9-18周 星期五 第1-2节",
    "1-18周 星期一 第1-2节",
  ]);
  assert.deepEqual(
    splitMeetingLocations(
      "校本部之远楼(5＃)103,校本部之远楼(5＃)407,校本部笃行楼205",
    ),
    [
      "校本部之远楼(5＃)103",
      "校本部之远楼(5＃)407",
      "校本部笃行楼205",
    ],
  );
});

test("keeps 1-9, 9-18 and 1-18 week ranges distinct", () => {
  const firstHalf = parseWeeks("1-9周 星期一 第1-2节");
  const secondHalf = parseWeeks("9-18周 星期一 第1-2节");
  const fullTerm = parseWeeks("1-18周 星期一 第1-2节");

  assert.deepEqual(firstHalf, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(secondHalf, [9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  assert.equal(fullTerm.length, 18);
  assert.equal(occursInWeek(firstHalf, 10), false);
  assert.equal(occursInWeek(secondHalf, 9), true);
  assert.equal(occursInWeek(fullTerm, 18), true);
});

test("generated data preserves teachers, sections and all meetings", async () => {
  const raw = await readFile(
    new URL("../public/data/course-data.json", import.meta.url),
    "utf8",
  );
  const data = JSON.parse(raw);
  const section = data.schedules.filter(
    (item) =>
      item.title === "税收制度" &&
      item.teacher === "蔡楠" &&
      item.classNames.includes("财政2401"),
  );
  const teachers = new Set(
    data.schedules
      .filter((item) => item.title === "中国税收")
      .map((item) => item.teacher),
  );

  assert.equal(section.length, 2);
  assert.equal(new Set(section.map((item) => item.sectionId)).size, 1);
  assert.deepEqual(
    section.map((item) => [item.weekday, item.periods]),
    [
      [1, [1, 2]],
      [3, [5, 6]],
    ],
  );
  assert.ok(teachers.size > 3);
  assert.equal(data.quality.sourceScheduleRows, 4557);
  assert.equal(data.quality.multiMeetingRows, 697);
  assert.equal(data.quality.roomScheduleRows, 5270);
  assert.ok(data.quality.allSourceScheduleRows > data.quality.sourceScheduleRows);
  assert.ok(data.schedules.length > data.quality.roomScheduleRows);
  assert.ok(
    data.schedules.every(
      (item) =>
        item.sectionId &&
        item.teacher !== undefined &&
        Array.isArray(item.weeks) &&
        item.weeks.length > 0,
    ),
  );
});

test("2026–27 spring preserves every source row and keeps the two data science classes distinct", async () => {
  const data = JSON.parse(await readFile(new URL("../public/data/course-data.json", import.meta.url), "utf8"));
  const spring = data.schedules.filter((row) => row.term === "spring");
  assert.equal(data.academicYear, "2026-2027");
  assert.equal(data.courses.filter((course) => course.terms.includes("spring")).length, 989);
  assert.equal(spring.length, 2565);
  assert.equal(new Set(spring.map((row) => row.sectionId)).size, 2214);
  assert.equal(data.unscheduled.length, 33);
  const sources = spring.flatMap((row) => row.sourceRows ?? [row.sourceRow]);
  assert.equal(sources.length, 2589);
  assert.deepEqual(new Set([...sources, ...data.unscheduled.map((row) => row.sourceRow)]),
    new Set(Array.from({ length: 2400 }, (_, i) => String(i + 2))));
  assert.ok(spring.every((row) => row.id.startsWith("s27-") && row.sequence && row.weeks.length));
  assert.equal(data.quality.unmatchedClassLabels, 0);
  const program = data.majors.find((item) => item.college === "数据科学与人工智能学院" &&
    item.name === "数据科学与大数据技术");
  assert.ok(program.aliases.includes("数智大数据") && program.aliases.includes("数科"));
  const forClass = (name) => spring.filter((row) => row.classNames.split("、").includes(name));
  const target = forClass("数智大数据2601");
  assert.equal(target.length, 17);
  assert.equal(new Set(target.map((row) => row.sectionId)).size, 15);
  assert.equal(forClass("数科2601").length, 16);
  assert.ok(target.some((row) => row.title === "离散数学"));
  assert.ok(!target.some((row) => row.title === "数学分析2"));
  assert.deepEqual(target.find((row) => row.title === "应用写作").weeks, [2,4,6,8,10,12,14,16,18]);
  assert.ok(target.every((row) => data.majorCourses.some((link) => link.term === "spring" &&
    link.majorId === program.id && link.year === 1 && link.courseId === row.courseId)));
  assert.equal(data.schedules.find((row) => row.id === "fall-59620493-01-178").room, "1014");
  assert.equal(data.schedules.find((row) => row.id === "fall-21120012-08-219").teacher, "孙轻宇");
});

test("spring co-teaching and rotating teachers preserve locations, instructors and exact weeks", async () => {
  const data = JSON.parse(await readFile(new URL("../public/data/course-data.json", import.meta.url), "utf8"));
  const shared = data.schedules.filter((row) => row.sectionId === "spring-MAN1144-01-2027s");
  assert.equal(shared.length, 2);
  assert.ok(shared.every((row) => row.teachers.length === 2 && row.sourceRows.length === 2));
  const rotating = data.schedules.filter((row) => row.sectionId === "spring-81083462F-01-2027s");
  assert.equal(new Set(rotating.map((row) => row.teacher)).size, 3);
  assert.deepEqual(rotating.flatMap((row) => row.weeks).sort((a,b) => a-b),
    Array.from({ length: 18 }, (_, i) => i + 1));
});

test("off-map sports venues remain selectable without entering room occupancy", async () => {
  const data = JSON.parse(
    await readFile(
      new URL("../public/data/course-data.json", import.meta.url),
      "utf8",
    ),
  );
  const sports = data.schedules.filter(
    (item) => item.courseId === "11180891" && item.term === "fall",
  );

  assert.ok(sports.length > 10);
  assert.ok(sports.some((item) => item.teacher === "周龙起"));
  assert.ok(
    sports.some(
      (item) =>
        item.weekday === 1 &&
        item.periods.join(",") === "1,2" &&
        item.weeks[0] === 5 &&
        item.weeks.at(-1) === 18 &&
        item.building.includes("田径场"),
    ),
  );
  assert.ok(
    sports.every(
      (item) =>
        !["之远楼", "笃行楼", "书音楼", "播慧楼", "砺金楼"].includes(
          item.building,
        ),
    ),
  );
});

test("all 47 computer culture sections are present and the drawer is not capped", async () => {
  const data = JSON.parse(
    await readFile(
      new URL("../public/data/course-data.json", import.meta.url),
      "utf8",
    ),
  );
  const sections = new Set(
    data.schedules
      .filter(
        (item) => item.courseId === "71170581" && item.term === "fall",
      )
      .map((item) => item.sectionId),
  );
  assert.equal(sections.size, 47);

  const ui = await readFile(
    new URL("../app/DufeHubV2.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(ui, /sections\.slice\(0,\s*36\)/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { indexRoomSchedules, occupiesRoomBlock, roomBlockUse } from "../app/room-occupancy.ts";
import { scheduleOccursInWeek } from "../app/teaching-week.ts";

test("actual periods independently occupy each matching block and preserve gaps", () => {
  for (const [periods, expected] of [
    [[2, 3, 4], [1, 2]], [[5, 6, 7, 8], [3, 4]], [[1, 4, 8], [1, 2, 4]],
    [[4], [2]], [[6, 7], [3]], [[8, 9, 10], [4]],
  ]) {
    const lesson = { block: 1, periods };
    assert.deepEqual([1, 2, 3, 4].filter((block) => occupiesRoomBlock(lesson, block)), expected);
    for (const block of expected) assert.equal(roomBlockUse([lesson], block).lesson, lesson);
  }
});

test("find the first actual later period even if a meeting began before the selected block", () => {
  const gap = { block: 1, periods: [2, 7] };
  const later = { block: 3, periods: [6, 7, 8] };
  assert.equal(roomBlockUse([gap], 2).nextPeriod, 7);
  assert.equal(roomBlockUse([gap, later], 2).nextPeriod, 6);
  assert.equal(roomBlockUse([later, gap], 4).lesson, later);
  assert.equal(roomBlockUse([gap], 4).nextPeriod, undefined);
  assert.equal(roomBlockUse([{ block: 4, periods: [11, 12] }], 4).nextPeriod, 11);
});

test("legacy slots keep their block, unrecognised times never claim availability", () => {
  for (const lesson of [{ block: 3 }, { block: 3, periods: [] }]) {
    assert.equal(roomBlockUse([lesson], 3).lesson, lesson);
    assert.equal(roomBlockUse([lesson], 2).nextPeriod, 5);
    assert.equal(roomBlockUse([lesson], 4).lesson, undefined);
  }
  assert.equal(roomBlockUse([], 0), null);
  assert.equal(roomBlockUse([{ block: 0 }], 3), null);
  assert.equal(roomBlockUse([{ block: 2, periods: [0] }], 2), null);
});

test("room inventory keeps buildings, semesters and effective weeks separate", () => {
  const morning = { title: "同名", building: "甲", room: "101", term: "fall", weekday: 4, block: 1, periods: [1, 2, 3, 4] };
  const weeks = Array.from({ length: 18 }, (_, i) => i + 1);
  const rows = [
    { ...morning, weeks: weeks.slice(0, 9) },
    { ...morning, building: "乙", weeks: weeks.slice(8) },
    { ...morning, building: "体育馆", weeks },
    { ...morning, term: "spring", weeks },
    { ...morning, weekday: 5, weeks },
    { ...morning, room: "102", weeks: [1, 9, 18] },
  ];
  const { schedulesByRoom } = indexRoomSchedules(rows, ["甲", "乙"], "fall");
  assert.equal(schedulesByRoom.size, 3);
  const occupied = (week) => [...schedulesByRoom].filter(([, meetings]) =>
    roomBlockUse(meetings.filter((m) => m.weekday === 4 && scheduleOccursInWeek(m, week)), 2).lesson,
  ).map(([key]) => key);
  assert.deepEqual(occupied(8), ["甲|101"]);
  assert.deepEqual(occupied(9), ["甲|101", "乙|101", "甲|102"]);
  assert.deepEqual(occupied(10), ["乙|101"]);
  assert.deepEqual(occupied(18), ["乙|101", "甲|102"]);
});

test("every bundled room and teaching date matches an independent period-by-period lookup", () => {
  const { schedules, buildings } = JSON.parse(readFileSync(new URL("../public/data/course-data.json", import.meta.url)));
  const slots = [[1, 2], [3, 4], [5, 6, 7], [8, 9, 10]];
  let corrected = 0;
  for (const term of ["fall", "spring"]) {
    const { schedulesByRoom } = indexRoomSchedules(schedules, buildings, term);
    for (const [key, rows] of schedulesByRoom) {
      for (let week = 1; week <= 18; week++) {
        for (let day = 1; day <= 7; day++) {
          const daily = rows.filter((row) => row.weekday === day && row.weeks.includes(week));
          const periods = new Set(daily.flatMap((row) => row.periods));
          for (const [i, slot] of slots.entries()) {
            const expected = slot.some((n) => periods.has(n));
            const result = roomBlockUse(daily, i + 1);
            assert.equal(Boolean(result.lesson), expected, `${term} ${key} ${week}/${day} #${i + 1}`);
            if (!expected) {
              const next = [...periods].filter((n) => n > slot.at(-1)).sort((a, b) => a - b)[0];
              assert.equal(result.nextPeriod, next);
            } else if (!daily.some((row) => row.block === i + 1)) corrected++;
          }
        }
      }
    }
  }
  assert.ok(corrected > 0);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { answer, classify } from "../public/assistant/engine.mjs";

async function readJson(path) {
  return JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
}
const catalog = await readJson("../public/data/course-data.json");
const { materials } = await readJson("../public/data/resource-manifest.json");
const options = {
  getCatalog: async () => catalog,
  getMaterials: async () => materials,
  now: new Date("2026-12-06T17:20:00+08:00"),
};

test("finds actual named course and preserves the scheduled meetings", async () => {
  const result = await answer("Python 网络数据抓取是哪位老师上课？", options);
  assert.equal(result.title, "Python网络数据抓取");
  assert.equal(result.source.href, "/?view=catalog&course=71480222");
  assert.match(result.items[0].title, /岳小婷/u);
  const ambiguous = await answer("帮我查下概率论的上课时间", options);
  assert.match(ambiguous.title, /相近的课程/u);
  assert.equal(new Set(ambiguous.items.map((item) => item.href)).size, ambiguous.items.length);
});

test("filters rooms by the stored teaching week and follows a building clarification", async () => {
  const result = await answer("明天第3节哪里有空教室？", options);
  assert.match(result.text, /2026-12-07.*第15教学周.*3–4节/u);
  assert.equal(result.items.length, 5);
  const next = await answer("之远楼呢？", { ...options, context: result.context });
  const blocked = new Set(catalog.schedules.filter((row) => row.term === "fall" && row.building === "之远楼" &&
    row.weekday === 1 && row.block === 2 && row.weeks.includes(15)).map((row) => row.room));
  const all = new Set(catalog.schedules.filter((row) => row.term === "fall" && row.building === "之远楼" && row.room).map((row) => row.room));
  assert.equal(next.items[0].title, "之远楼 · " + [...all].filter((room) => !blocked.has(room)).length + " 间排课空闲");
  for (const room of next.items[0].detail.replace(/ 等$/u, "").split("、")) assert.ok(!blocked.has(room));
  assert.match(next.note, /临时调课/u);
});

test("declines to infer rooms for invalid dates, ambiguous ranges, or untracked terms", async () => {
  for (const [question, title] of [
    ["2月30日第3节找空教室", /有效的日期/u],
    ["明天第3至6节找空教室", /明确的节次/u],
    ["2028-12-07第3节找空教室", /没有可用的学期排课/u],
  ]) {
    const result = await answer(question, options);
    assert.match(result.title, title);
    assert.equal(result.items, undefined);
  }
});

test("uses Beijing dates regardless of the device timezone", async () => {
  const result = await answer("今天第3节哪里有空教室？", { ...options, now: new Date("2026-12-06T16:01:00Z") });
  assert.match(result.text, /2026-12-07/u);
});

test("only finds public materials and does not load personal schedules", async () => {
  const result = await answer("有 Python 网络数据抓取的课件吗？", options);
  assert.ok(result.items.length);
  assert.match(result.items[0].href, /^\/materials\//u);
  const privateSchedule = await answer("我的下一节课是什么？", {
    ...options, getCatalog: () => assert.fail("personal questions need no dataset"),
  });
  assert.equal(privateSchedule.source.href, "/");
  assert.equal(privateSchedule.items, undefined);
});

test("recognizes a paraphrase and abstains on unrelated questions", async () => {
  assert.equal(classify("可以去哪儿看授课教师？").intent, "course");
  assert.equal(classify("帮我预报纽约天气").intent, "unknown");
  assert.match((await answer("帮我预报纽约天气", options)).title, /换个问法/u);
});

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createTeacherTimetableStore } from "../services/auth-api/src/teacher-timetable.mjs";
import { createTeacherStore } from "../services/auth-api/src/teacher-store.mjs";

test("college directory covers the whole visible catalog; exact filters and tied identities paginate stably", async () => {
  const db = new PGlite();
  try {
    const migrations = new URL("../ops/postgres/migrations/", import.meta.url);
    for (const file of (await readdir(migrations)).filter((file) => file.endsWith(".sql")).sort()) {
      await db.exec(await readFile(new URL(file, migrations), "utf8"));
    }
    const rows = [];
    async function add(name, college, status = "active") {
      const id = `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, "0")}`;
      await db.query(`INSERT INTO teachers (id, display_name, normalized_name, college_name, normalized_college, identity_status)
        VALUES ($1, $2, $2, $3, $3, $4)`, [id, name, college, status]);
      rows.push({ id, name, college, status });
    }
    for (let index = 0; index < 65; index += 1) await add(index < 2 ? "同名教师" : `教师${String(index).padStart(2, "0")}`, "会计学院", index === 0 ? "pending" : "active");
    await add("同名教师", "会计学院分院");
    for (let index = 0; index < 35; index += 1) await add("同名教师", `索引学院${String(index).padStart(2, "0")}`);
    await add("不可见教师", "仅撤回学院", "retired");
    await add("不可见教师", "仅待消歧学院", "ambiguous");
    const store = createTeacherStore(db);
    const colleges = await store.listPublicTeacherColleges();
    assert.equal(colleges.length, 37, "college options are not truncated to the teacher page size");
    assert.equal(colleges.find((item) => item.key === "会计学院").teacherCount, 65);
    assert.equal(colleges.reduce((sum, item) => sum + item.teacherCount, 0), 101);
    assert.ok(!colleges.some((item) => item.name.startsWith("仅")), "nonpublic identities cannot create college options");
    assert.deepEqual(colleges.map((item) => item.key), colleges.map((item) => item.key).sort());
    const firstPage = await store.listPublicTeachers({ query: "", college: "", after: null, limit: 30 });
    assert.equal(new Set(firstPage.map((item) => item.collegeName)).size, 1);
    assert.ok(colleges.some((item) => item.name === "索引学院34"), "options include colleges absent from the first teacher page");

    async function allPages(query, college, limit) {
      let after = null;
      const result = [];
      for (let pageIndex = 0; pageIndex < 200; pageIndex += 1) {
        const page = await store.listPublicTeachers({ query, college, after, limit });
        result.push(...page);
        if (page.length < limit) return result;
        after = page.at(-1).cursor;
      }
      assert.fail("cursor did not advance");
    }
    const accounting = await allPages("", "会计学院", 7);
    assert.equal(accounting.length, 65);
    assert.equal(new Set(accounting.map((item) => item.id)).size, 65);
    assert.ok(accounting.every((item) => item.collegeName === "会计学院"));
    assert.deepEqual(await allPages("", "会计", 7), [], "college matching is exact, not prefix/substring");
    assert.deepEqual(await allPages("%", "", 7), [], "name search treats wildcard input literally");
    assert.equal((await allPages("同名教师", "", 1)).length, 38, "schoolwide search keeps identities from every college");
    const tied = await allPages("同名教师", "会计学院", 1);
    assert.deepEqual(tied.map((item) => item.id), rows.slice(0, 2).map((item) => item.id), "same-college same-name teachers remain separate UUIDs");
    const all = await allPages("", "", 13);
    const expected = rows.filter((row) => ["pending", "active"].includes(row.status)).sort((a, b) => {
      for (const key of ["college", "name", "id"]) {
        if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
      }
      return 0;
    });
    assert.deepEqual(all.map((item) => item.id), expected.map((item) => item.id));
  } finally {
    await db.close();
  }
});

test("teacher timetables keep same-name UUIDs separate and preserve unlinked public meetings", async () => {
  const db = new PGlite();
  try {
    const migrations = new URL("../ops/postgres/migrations/", import.meta.url);
    for (const file of (await readdir(migrations)).filter((file) => file.endsWith(".sql")).sort()) {
      await db.exec(await readFile(new URL(file, migrations), "utf8"));
    }
    const first = "00000000-0000-4000-8000-000000000001";
    const second = "00000000-0000-4000-8000-000000000002";
    const hidden = "00000000-0000-4000-8000-000000000003";
    const catalogId = `course-v1:${"a".repeat(64)}`;
    const originId = `course-v1:${"b".repeat(64)}`;
    const names = [{ id: first, name: "同名教师", college: "会计学院", status: "active" },
      { id: second, name: "同名教师", college: "经济学院", status: "pending" },
      { id: hidden, name: "隐去教师", college: "测试学院", status: "retired" }];
    for (const { id, name, college, status } of names) {
      await db.query(`INSERT INTO teachers (id, display_name, normalized_name, college_name, normalized_college, identity_status)
        VALUES ($1, $2, $2, $3, $3, $4)`, [id, name, college, status]);
    }
    const { rows: [batch] } = await db.query(`INSERT INTO data_import_batches
      (import_type, source_filename, source_sha256, mapping_version) VALUES ('course_schedule_teachers', 'fixture', $1, 'test') RETURNING id`, ["a".repeat(64)]);
    let importRow = 0;
    async function sourceRow() {
      importRow += 1;
      const { rows: [source] } = await db.query(`INSERT INTO data_import_rows
        (batch_id,source_sheet,source_row,source_locator,content_sha256,disposition)
        VALUES ($1,'fixture',$2,$3,$4,'accepted') RETURNING id`, [batch.id, importRow, `row-${importRow}`, "b".repeat(64)]);
      return source.id;
    }
    for (const [owner, course, term, label] of [
      [names[0], "C1", "2026-2027-fall", "同名教师"],
      [names[1], "C2", "2026-2027-fall", "同名教师"],
      [names[0], "C3", "2026-2027-fall", "同名教师"],
      [names[1], "C3", "2026-2027-fall", "同名教师"],
      [names[0], "C4", "2025-2026-fall", "同名教师"],
      [names[0], "C9", "2026-2027-fall", "同名教师"],
      [names[0], "C10", "2026-2027-spring", "同名教师"],
      [names[1], "C10", "2025-2026-spring", "同名教师"],
      [names[2], "C5", "2026-2027-fall", "隐去教师"],
    ]) {
      await db.query(`INSERT INTO teacher_course_sections
        (teacher_id,term_key,course_id,course_title,section_no,course_college,teacher_name_snapshot,
         teacher_college_snapshot,source_batch_id,source_row_id)
        VALUES ($1,$2,$3,'同名课程','1','开课学院',$4,$5,$6,$7)`,
      [owner.id, term, course, label, owner.college, batch.id, await sourceRow()]);
    }
    for (const [id, catalog, teacher, status] of [
      ["inherited", originId, second, "current"],
      ["changed", originId, second, "current"],
      ["changed", catalogId, first, "current"],
      ["withdrawn", originId, first, "withdrawn"],
    ]) {
      await db.query(`INSERT INTO course_schedule_teachers
        (catalog_id,schedule_id,teacher_id,source_batch_id,source_row_id,record_status)
        VALUES ($1,$2,$3,$4,$5,$6)`, [catalog, id, teacher, batch.id, await sourceRow(), status]);
    }
    for (const id of ["inherited", "changed", "withdrawn"]) {
      await db.query("INSERT INTO catalog_schedule_origins (catalog_id,schedule_id,origin_catalog_id) VALUES ($1,$2,$3)", [catalogId, id, originId]);
    }

    const meeting = (id, courseId, teacher = "同名教师", extra = {}) => ({
      id, courseId, teacher, title: "同名课程", term: "fall", sourceRow: "1",
      sectionId: `fall-${courseId}-01-1`, weekday: 1, block: 1, weeks: [1, 9],
      timeText: "1、9周 星期一 第1–2节", building: "之远楼", room: "206", classNames: "会计2401、会计2402", ...extra,
    });
    const catalog = { catalogId, courses: [{ teachers: ["目录教师", "同名教师", "隐去教师"] }], periods: [{ block: 1, short: "1–2节", time: "08:00–09:35" }], schedules: [
      meeting("one", "C1"), meeting("one-other-time", "C1", "同名教师", { weekday: 6, weeks: [7] }),
      meeting("two", "C2", "同名教师", { sectionId: "fall-C2-03-1", courseSequence: "01", classNames: "经济2402" }),
      meeting("ambiguous", "C3"), meeting("old", "C4"),
      meeting("hidden", "C5", "隐去教师"),
      meeting("unindexed", "C6", "排课教师"),
      meeting("inherited", "C7"), meeting("changed", "C8"), meeting("withdrawn", "C9"),
      meeting("archived", "C10", "同名教师", { term: "spring", sectionId: "spring-C10-01-1" }),
      meeting("archived-source", "C11", "历史教师", { term: "spring", sectionId: "spring-C11-01-1" }),
      meeting("unknown-week", "C6", "无时段教师", { weeks: [] }),
    ] };
    let reads = 0;
    const store = createTeacherTimetableStore(db, {
      async getCatalogCurrent() { reads += 1; return { courses: { version: "revision" } }; },
      async getCatalogPublicSnapshot(version, format) {
        assert.deepEqual([version, format], ["revision", "full"]);
        return { catalogId, fullText: JSON.stringify(catalog) };
      },
    });
    const [one, two, namesFound] = await Promise.all([
      store.getTeacherTimetable({ teacherId: first }),
      store.getTeacherTimetable({ teacherId: second }),
      store.searchUnlinkedTimetableNames("教师"),
    ]);
    const ids = (result) => result.schedules.map((item) => item.id);
    assert.deepEqual(ids(one), ["one", "one-other-time", "changed", "archived"]);
    assert.equal(one.schedules.at(-1).termKey, "2026-2027-spring");
    assert.deepEqual(ids(two), ["two", "inherited"]);
    assert.equal(two.schedules[0].termKey, "2026-2027-fall");
    assert.equal(one.schedules[0].historical, false);
    assert.equal(one.schedules[0].classNames, "会计2401、会计2402");
    assert.equal(two.schedules[0].classNames, "经济2402");
    assert.deepEqual(one.schedules.map((item) => item.weeks), [[1, 9], [7], [1, 9], [1, 9]]);
    assert.deepEqual(namesFound.map((entry) => entry.name).sort(), ["同名教师", "排课教师", "目录教师", "历史教师"].sort());
    assert.equal(await store.getTeacherTimetable({ teacherId: hidden }), null);
    const found = await store.getTeacherTimetable({ sourceName: "排课教师" });
    assert.equal(found.teacherId, undefined);
    assert.deepEqual(ids(found), ["unindexed"]);
    assert.deepEqual(ids(await store.getTeacherTimetable({ sourceName: "目录教师" })), []);
    assert.deepEqual(ids(await store.getTeacherTimetable({ sourceName: "历史教师" })), ["archived-source"]);
    assert.deepEqual(ids(await store.getTeacherTimetable({ sourceName: "同名教师" })), ["ambiguous", "old", "withdrawn"]);
    assert.equal(reads, 1, "concurrent queries share the same current catalog projection");
  } finally { await db.close(); }
});

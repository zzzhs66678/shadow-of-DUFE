import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const accounting = { id: "11111111-1111-4111-8111-111111111111", displayName: "示例教师", collegeName: "会计学院", reviewCount: 6 };
const economics = { ...accounting, id: "22222222-2222-4222-8222-222222222222", collegeName: "经济学院" };
const catalog = {
  periods: [
    { block: 1, short: "1–2节", time: "08:00–09:35" },
    { block: 2, short: "3–4节", time: "09:55–11:30" },
  ],
  schedules: [
    { id: "first", title: "证券投资", courseId: "31130562", sectionId: "fall-31130562-01-10", sourceRow: "10", weekday: 4, block: 2, weeks: [1, 6], building: "之远楼", room: "506", timeText: "1、6周 星期四 第3–4节" },
    { id: "alternate", title: "第二个上课时段", courseId: "31130562", sectionId: "fall-31130562-01-10", sourceRow: "10", weekday: 6, block: 2, weeks: [7], building: "播慧楼", room: "203", timeText: "7周 星期六 第3–4节" },
    { id: "other", title: "同名教师的课程", courseId: "51130562", sectionId: "fall-51130562-01-11", sourceRow: "11", weekday: 2, block: 1, weeks: [6], building: "之远楼", room: "504", timeText: "6周 星期二 第1–2节" },
    { id: "old", title: "上学年的记录", courseId: "41130562", sectionId: "fall-41130562-01-12", sourceRow: "12", weekday: 2, block: 1, weeks: [6], building: "之远楼", room: "503", timeText: "6周 星期二 第1–2节" },
  ].map((meeting) => ({ ...meeting, term: "fall", teacher: "示例教师" })),
};

async function mockSearch(page: Page, teachers: (typeof accounting)[], historical = false) {
  await page.clock.setFixedTime(new Date(historical ? "2027-03-23T01:00:00Z" : "2026-10-08T01:00:00Z"));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: { authenticated: false } }));
  await page.route("**/api/teachers/colleges", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/teachers?*", (route) => route.fulfill({ json: { items: teachers, nextCursor: null } }));
  await page.route("**/api/teachers/timetable?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const teacherId = params.get("teacherId");
    const sourceName = params.get("sourceName");
    const periods = catalog.periods;
    const schedules = catalog.schedules.map((meeting) => ({
      ...meeting,
      location: `${meeting.building} ${meeting.room}`,
      sectionLabel: "课序 01",
      classNames: meeting.id === "other" ? "经济2402" : "会计2401、会计2402",
    }));
    if (sourceName) return route.fulfill({ json: { sourceName, periods, schedules: [
      historical ? { ...schedules[3], term: "spring" } : schedules[3],
    ] } });
    if (!teacherId) return route.fulfill({ json: { items: teachers.length ? [] : [
      { key: "示例教师", name: "示例教师" },
    ] } });
    return route.fulfill({ json: { teacherId, periods,
      schedules: teacherId === accounting.id ? [
        ...schedules.slice(0, 2),
        { ...schedules[0], id: "other-section", courseId: "51130563", sectionLabel: "课序 02", classNames: "金融2403" },
        ...(historical ? [{ ...schedules[3], term: "spring", weeks: [4], timeText: "4周 星期二 第1–2节" }] : []),
      ] : [schedules[2]],
    } });
  });
  await page.goto("/teachers?q=" + encodeURIComponent(accounting.displayName));
}

test("the archived spring schedule has the source year and no current dates", async ({ page }) => {
  await mockSearch(page, [accounting], true);
  const schedule = page.getByRole("region", { name: "一周课表", exact: true });
  const term = schedule.getByRole("combobox", { name: "学期" });
  await expect(term).toHaveValue("fall");
  await expect(term.getByRole("option", { name: /2026–2027 学年第二学期/ })).toHaveCount(0);
  await term.selectOption("spring");
  await expect(schedule.getByRole("combobox", { name: "教学周" })).toHaveValue("4");
  await expect(schedule.getByText("历史课表 · 2025–2026 学年第二学期", { exact: true }).first()).toBeVisible();
  await expect(schedule.getByRole("table").getByText("今天")).toHaveCount(0);
  await expect(schedule.getByText(/\d+\/\d+ 至 \d+\/\d+/)).toHaveCount(0);
  await schedule.getByRole("button", { name: /上学年的记录的教学班/ }).click();
  await expect(page.getByRole("dialog")).toContainText("历史课表 · 2025–2026 学年第二学期");
});

test("an archive-only result starts in the current academic term", async ({ page }) => {
  await mockSearch(page, [], true);
  const schedule = page.getByRole("region", { name: "一周排课记录", exact: true });
  const term = schedule.getByRole("combobox", { name: "学期" });
  await expect(term).toHaveValue("fall");
  await expect(schedule.getByText("本学期暂无公开排课，可切换学期查看其他记录。")).toBeVisible();
  await expect(schedule.getByRole("table")).toHaveCount(0);
  await term.selectOption("spring");
  await expect(schedule.getByRole("table")).toContainText("上学年的记录");
});

test("single search result shows the shared grid and filters meetings by exact teaching week", async ({ page }) => {
  await mockSearch(page, [accounting]);
  const schedule = page.getByRole("region", { name: "一周课表", exact: true });
  const table = schedule.getByRole("table");
  await expect(schedule.getByRole("combobox", { name: "教学周", exact: true })).toHaveValue("6");
  await expect(table.getByRole("columnheader")).toHaveCount(6);
  await expect(table.getByRole("columnheader", { name: "周四 今天" })).toBeVisible();
  await expect(table.getByRole("cell", { name: "周四3–4节，2 条课程" })).toContainText("证券投资");
  await expect(table.getByText("之远楼 506", { exact: true })).toHaveCount(2);
  await expect(table.getByText(/课号 31130562 · 课序 01/)).toBeVisible();
  await expect(table.getByText(/课号 51130563 · 课序 02/)).toBeVisible();
  await expect(table.getByText("上学年的记录")).toHaveCount(0);
  await expect(table.getByText("同名教师的课程")).toHaveCount(0);

  const lesson = table.getByRole("button", { name: /查看证券投资的教学班.*课序 02/ });
  await lesson.click();
  const detail = page.getByRole("dialog", { name: "证券投资" });
  await expect(detail).toContainText("金融2403");
  await expect(detail).toContainText("51130563");
  await expect(detail).not.toContainText("会计2401");
  await expect(detail.getByRole("button", { name: "关闭" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(lesson).toBeFocused();

  await schedule.getByRole("button", { name: "查看全周" }).click();
  await expect(table.getByRole("columnheader")).toHaveCount(8);
  await schedule.getByRole("button", { name: "收起空白周末" }).click();
  await schedule.getByRole("button", { name: "下一教学周", exact: true }).click();
  await expect(schedule.getByRole("combobox", { name: "教学周", exact: true })).toHaveValue("7");
  await expect(table.getByRole("columnheader")).toHaveCount(7);
  await expect(table.getByRole("columnheader", { name: "周六" })).toBeVisible();
  await expect(table.getByText("第二个上课时段")).toBeVisible();
  await expect(table.getByText("证券投资")).toHaveCount(0);
  const axe = await new AxeBuilder({ page }).include('[aria-labelledby$="-title"][id*="-schedule-"]').analyze();
  expect(axe.violations.filter((violation) => ["critical", "serious"].includes(violation.impact ?? ""))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("opening schedules for same-name search results keeps their teaching sections separate", async ({ page }) => {
  await mockSearch(page, [accounting, economics]);
  const first = page.getByRole("button", { name: "示例教师 会计学院", exact: true });
  const second = page.getByRole("button", { name: "示例教师 经济学院", exact: true });
  await expect(first).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await first.click();
  await expect(page.getByRole("table").getByText("证券投资", { exact: true })).toHaveCount(2);
  await second.click();
  await expect(page.getByRole("table").getByText("同名教师的课程")).toBeVisible();
  await expect(page.getByRole("table").getByText("证券投资")).toHaveCount(0);
  await page.getByRole("button", { name: /查看同名教师的课程的教学班/ }).click();
  await expect(page.getByRole("dialog")).toContainText("经济2402");
  await expect(page.getByRole("dialog")).toContainText("示例教师（经济学院）");
  await page.getByRole("dialog").getByRole("button", { name: "关闭" }).click();
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "清空教师搜索" }).click();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("schedule-only names can be found without borrowing a teacher profile or review link", async ({ page }) => {
  await mockSearch(page, []);
  await expect(page.getByRole("heading", { name: "公开课程与排课" })).toBeVisible();
  const name = page.getByRole("button", { name: "示例教师 学院待核对" });
  await expect(name).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("table").getByText("上学年的记录")).toBeVisible();
  await expect(page.getByRole("table").getByText(/课序 01/)).toBeVisible();
  await expect(page.getByRole("link", { name: /阅读评价.*示例教师/ })).toHaveCount(0);
  await page.getByRole("button", { name: /查看上学年的记录的教学班/ }).click();
  await expect(page.getByRole("dialog")).toContainText("示例教师（学院待核对）");
  await page.getByRole("dialog").getByRole("button", { name: "关闭" }).click();
  await name.click();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("teacher profile opens the same teaching section and keeps reviews available", async ({ page }) => {
  await mockSearch(page, [accounting]);
  await page.route(`**/api/teachers/${accounting.id}`, (route) => route.fulfill({
    json: { teacher: { ...accounting, courseCount: 1, sections: [], textbooks: [] } },
  }));
  await page.route(`**/api/teachers/${accounting.id}/my-review`, (route) => route.fulfill({ status: 401 }));
  await page.route(`**/api/teachers/${accounting.id}/reviews?*`, (route) => route.fulfill({
    json: { items: [], nextCursor: null },
  }));
  await page.getByRole("link", { name: /阅读评价，示例教师/ }).click();
  await expect(page.getByRole("heading", { name: "示例教师", exact: true })).toBeVisible();
  await page.getByText("查看一周课表", { exact: true }).click();
  await page.getByRole("button", { name: /查看证券投资的教学班.*课序 01/ }).click();
  const detail = page.getByRole("dialog", { name: "证券投资" });
  await expect(detail).toContainText("会计2401、会计2402");
  await detail.getByRole("button", { name: "关闭" }).click();
  await expect(page.getByRole("heading", { name: "学生评价", exact: true })).toBeAttached();
});

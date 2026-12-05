import { test, expect } from "@playwright/test";

test("campus assistant serves verified answers through its public UI", async ({ page }) => {
  const base = process.env.ASSISTANT_TEST_URL;
  test.skip(!base, "Set ASSISTANT_TEST_URL to the deployed assistant.");
  const failures = [];
  page.on("pageerror", error => failures.push(error.message));
  expect(await page.context().cookies()).toEqual([]);
  await page.goto(base!);
  await expect(page.getByRole("heading", { name: "校园学习助手" })).toBeVisible();
  expect(await page.context().cookies()).toEqual([]);

  const question = page.getByRole("textbox", { name: "向校园学习助手提问" });
  const modelReply = process.env.ASSISTANT_REQUIRE_MODEL
    ? page.waitForResponse((response) => response.url().endsWith("/assistant/api/answer") && response.request().method() === "POST")
    : null;
  await page.getByRole("button", { name: /Python 网络数据抓取是哪位老师上课/ }).click();
  if (modelReply) {
    const response = await modelReply;
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data).toMatchObject({ mode: "model", inference: "generated", model: "Qwen2.5-0.5B-Instruct" });
    expect(data.summary).toContain("岳小婷");
    await expect(page.locator(".message .summary")).toContainText("岳小婷");
  }
  await expect(page.locator(".results").getByText(/岳小婷.*春学期/)).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole("link", { name: /查看课程与全部教学班/ })).toHaveAttribute("href", "/?view=catalog&course=71480222");

  await question.fill("2026-12-07第3节找空教室");
  await question.press("Enter");
  await expect(page.getByRole("heading", { name: "按排课推算的空教室" })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(/第15教学周/)).toBeVisible();
  await question.fill("之远楼呢？");
  await page.getByRole("button", { name: /发送/ }).click();
  await expect(page.getByRole("link", { name: /之远楼.*间排课空闲/ }).last()).toBeVisible({ timeout: 25_000 });

  await page.getByRole("button", { name: "新对话" }).click();
  await expect(page.getByRole("log")).toBeEmpty();
  await expect(question).toBeFocused();
  await page.getByRole("button", { name: /有 Python 网络数据抓取的课件吗/ }).click();
  await expect(page.locator(".results a").first()).toHaveAttribute("href", /^\/materials\/[^/]+$/, { timeout: 25_000 });

  await page.setViewportSize({ width: 320, height: 714 });
  await expect(page.getByRole("button", { name: /发送/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(failures).toEqual([]);
});

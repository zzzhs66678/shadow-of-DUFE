import { expect, test } from "@playwright/test";
import { savedState } from "../fixtures/hub-experience.mjs";

test.use({ viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Shanghai" });

test("idle workspaces only refresh occasionally, edits sync once and a changed session stops the loop", async ({ page }) => {
  const userId = "sync-workspace-fixture";
  const key = `dufesh:personal-sync:v2:user:${userId}`;
  let revision = 1;
  let cloud = { ...savedState(), preferredTerm: "fall", theme: "system" };
  let changedAccount = false;
  const requests: string[] = [];
  await page.clock.install({ time: new Date("2026-10-12T07:30:00+08:00") });
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/catalog/current") return route.fulfill({ status: 404, json: {} });
    if (path === "/api/auth/session") return route.fulfill({
      json: { authenticated: true, user: { id: userId, username: "sync-student" } },
    });
    if (path !== "/api/auth/sync") return route.fulfill({ json: { devices: [], items: [], nextCursor: null } });
    expect(request.headers()["x-account-owner"]).toBe(userId);
    requests.push(request.method());
    if (changedAccount) return route.fulfill({ status: 409, json: { error: "account_changed" } });
    if (request.method() === "PUT") {
      expect(request.postDataJSON().baseRevision).toBe(revision);
      cloud = request.postDataJSON().state;
      revision++;
    }
    return route.fulfill({ json: { state: cloud, revision } });
  });
  const cachedRevision = () => page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? "{}").revision, key);
  await page.goto("/");
  await expect.poll(cachedRevision).toBe(1);
  await page.clock.fastForward(15_000);
  await page.getByRole("heading", { name: "把课表导进来吧" }).waitFor();
  expect(requests).toEqual(["GET"]);

  // A second device changes the semester. This tab applies it without a PUT.
  revision++;
  cloud.preferredTerm = "spring";
  await page.clock.fastForward(76_000);
  await expect.poll(cachedRevision).toBe(2);
  await expect(page.locator("html")).toHaveAttribute("data-term", "spring");
  expect(requests).toEqual(["GET", "GET"]);

  await page.locator(".term-switch").getByRole("button", { name: "26–27 秋" }).click();
  await expect.poll(cachedRevision).toBe(3);
  expect(cloud.preferredTerm).toBe("fall");
  await page.clock.fastForward(15_000);
  expect(requests).toEqual(["GET", "GET", "GET", "PUT"]);

  changedAccount = true;
  await page.clock.fastForward(76_000);
  await expect.poll(() => requests.length).toBe(5);
  await page.clock.fastForward(300_000);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.clock.fastForward(20_000);
  expect(requests).toEqual(["GET", "GET", "GET", "PUT", "GET"]);
  expect(await cachedRevision()).toBe(3);
});

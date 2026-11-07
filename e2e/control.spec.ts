import { expect, test, type Page } from "@playwright/test";

const PASS = "e2e-owner-passphrase";

async function signIn(page: Page) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Passphrase").fill(PASS);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

const headline = (page: Page) => page.locator("#state-headline");

test.describe.serial("Railway Control in mock mode", () => {
  test("is not usable without signing in", async ({ page, request }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);

    expect((await request.get("/api/state")).status()).toBe(401);
    const unauth = await request.post("/api/container", { data: { action: "start" }, headers: { origin: "http://localhost:3200" } });
    expect(unauth.status()).toBe(401);
    const crossSite = await request.post("/api/container", { data: { action: "start" }, headers: { origin: "https://evil.example" } });
    expect(crossSite.status()).toBe(403);
  });

  test("wrong passphrase is explained, not silently ignored", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Passphrase").fill("wrong-passphrase");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("#login-error")).toHaveText(/isn't right/);
    await expect(page.getByLabel("Passphrase")).toHaveAttribute("aria-invalid", "true");
  });

  test("start → active → stop → removed → start again, with one request per click", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const writes: string[] = [];
    page.on("request", (r) => r.method() === "POST" && r.url().endsWith("/api/container") && writes.push(r.postData() ?? ""));

    await signIn(page);
    await expect(page.getByRole("note")).toContainText("Mock mode");
    await expect(headline(page)).toHaveText("Stopped");

    // Double-click: one request.
    await page.getByRole("button", { name: "Start container" }).dblclick();
    await expect(headline(page)).toHaveText(/Requested|Initializing|Deploying/);
    const start = page.getByRole("button", { name: /Start container|Sending start/ });
    await expect(start).toBeDisabled();
    expect(writes).toHaveLength(1);

    // Unavailable, but still reachable by keyboard and explained to assistive tech.
    const lever = page.getByRole("button", { name: "Start container" });
    await expect(lever).toHaveAttribute("aria-disabled", "true");
    await expect(lever).toHaveAccessibleDescription(/start is in progress.*Railway reports a settled state/i);
    await lever.focus();
    await expect(lever).toBeFocused();
    await page.keyboard.press("Enter");
    await lever.click({ force: true });
    expect(writes).toHaveLength(1);

    // Reload mid-start: still starting, still disabled.
    await page.reload();
    await expect(headline(page)).toHaveText(/Initializing|Deploying/);
    await expect(page.getByRole("button", { name: "Start container" })).toBeDisabled();
    await expect(page.getByRole("list", { name: /Observed lifecycle/ })).toContainText("expected");

    await expect(headline(page)).toHaveText("Running", { timeout: 15_000 });
    await expect(page.locator(".state__raw")).toHaveText("SUCCESS");
    await expect(page.getByText(/Responding \(HTTP 200\)/)).toBeVisible();

    // Stop needs confirmation; Escape cancels and sends nothing.
    await page.getByRole("button", { name: "Stop container" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Nothing is deleted");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(writes).toHaveLength(1);

    await page.getByRole("button", { name: "Stop container" }).click();
    await dialog.getByRole("button", { name: "Stop container" }).click();
    await expect(headline(page)).toHaveText(/Stop requested|Removing deployment/);
    await expect(headline(page)).toHaveText("Stopped", { timeout: 15_000 });
    await expect(page.locator(".state__raw")).toHaveText("REMOVED");
    expect(JSON.parse(writes[1]!)).toMatchObject({ action: "stop" });

    // And back again, from the keyboard.
    await page.getByRole("button", { name: "Start container" }).focus();
    await page.keyboard.press("Enter");
    await expect(headline(page)).toHaveText("Running", { timeout: 15_000 });
    expect(writes).toHaveLength(3);

    // Leave the simulated container stopped.
    await page.getByRole("button", { name: "Stop container" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Stop container" }).click();
    await expect(headline(page)).toHaveText("Stopped", { timeout: 15_000 });

    expect(errors).toEqual([]);
  });

  test("works at phone width without horizontal scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await signIn(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("reduced motion stops the in-progress spinner", async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await signIn(page);
    await page.getByRole("button", { name: "Start container" }).click();
    const spinner = page.locator(".glyph__spin");
    await expect(spinner).toBeVisible();
    expect(await spinner.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    await expect(headline(page)).toHaveText("Running", { timeout: 15_000 });
    await page.getByRole("button", { name: "Stop container" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Stop container" }).click();
    await expect(headline(page)).toHaveText("Stopped", { timeout: 15_000 });
    await ctx.close();
  });
});

test.describe("an unconfirmed start (simulated timeout that never reaches Railway)", () => {
  test("stays blocked, then asks the owner instead of assuming failure", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("http://localhost:3201/login");
    await page.getByLabel("Passphrase").fill(PASS);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(headline(page)).toHaveText("Stopped");

    await page.getByRole("button", { name: "Start container" }).click();
    await expect(headline(page)).toHaveText("Confirming with Railway");
    await expect(page.getByRole("button", { name: "Start container" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Allow actions again" })).toHaveCount(0);
    await expect(page.locator(".state__raw")).toHaveCount(0); // no old deployment shown as if it were this one

    await expect(headline(page)).toHaveText("Start not confirmed", { timeout: 30_000 });
    await expect(page.getByText(/doesn't prove the start failed/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Start container" })).toBeDisabled(); // time alone changes nothing

    await page.getByRole("button", { name: "Allow actions again" }).click();
    await expect(headline(page)).toHaveText("Stopped");
    await expect(page.getByRole("button", { name: "Start container" })).toBeEnabled();
    await expect(page.locator(".log__row").first()).toContainText("Owner decision");
  });
});

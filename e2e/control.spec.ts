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
const startBtn = (page: Page) => page.getByRole("button", { name: "Start", exact: true });
const stopBtn = (page: Page) => page.getByRole("button", { name: "Stop", exact: true });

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
    // Fresh simulated data is labelled as simulated, never as Live Railway data.
    const topBar = page.getByRole("banner");
    await expect(topBar).toContainText("Simulated");
    await expect(topBar).not.toContainText("Live");
    await page.getByRole("tab", { name: "Details" }).click();
    await expect(page.getByText("From the Railway simulation, by this app's server")).toBeVisible();
    await page.getByRole("tab", { name: "Deployments" }).click();
    await expect(headline(page)).toHaveText("Stopped");

    // Double-click: one request.
    await startBtn(page).dblclick();
    await expect(headline(page)).toHaveText(/Requested|Initializing|Deploying/);
    const start = page.getByRole("button", { name: /^(Start|Starting…)$/ });
    await expect(start).toBeDisabled();
    expect(writes).toHaveLength(1);

    // Unavailable, but still reachable by keyboard and explained to assistive tech.
    const lever = startBtn(page);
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
    await expect(startBtn(page)).toBeDisabled();
    await expect(page.getByRole("list", { name: /Observed lifecycle/ })).toContainText("expected");

    await expect(headline(page)).toHaveText("Running", { timeout: 15_000 });
    await expect(page.getByTestId("raw-status")).toHaveText("SUCCESS");
    await page.getByRole("tab", { name: "Details" }).click();
    await expect(page.getByText("Simulated: responding")).toBeVisible(); // the mock probe makes no request
    await expect(page.getByText(/Responding \(HTTP 200\)/)).toHaveCount(0);
    await page.getByRole("tab", { name: "Deployments" }).click();

    // Stop needs confirmation; Escape cancels and sends nothing.
    await stopBtn(page).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Kept: the service");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(writes).toHaveLength(1);

    await stopBtn(page).click();
    await dialog.getByRole("button", { name: "Stop container" }).click();
    await expect(headline(page)).toHaveText(/Stop requested|Removing deployment/);
    await expect(headline(page)).toHaveText("Stopped", { timeout: 15_000 });
    await expect(page.getByTestId("raw-status")).toHaveText("REMOVED");
    expect(JSON.parse(writes[1]!)).toMatchObject({ action: "stop" });

    // And back again, from the keyboard.
    await startBtn(page).focus();
    await page.keyboard.press("Enter");
    await expect(headline(page)).toHaveText("Running", { timeout: 15_000 });
    expect(writes).toHaveLength(3);

    // Leave the simulated container stopped.
    await stopBtn(page).click();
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

  test("reduced motion stops the in-progress pulse", async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await signIn(page);
    await startBtn(page).click();
    const dot = page.locator("[data-pulse]").first();
    await expect(dot).toBeAttached();
    expect(await dot.evaluate((el) => getComputedStyle(el, "::after").animationName)).toBe("none");
    await expect(headline(page)).toHaveText("Running", { timeout: 15_000 });
    await stopBtn(page).click();
    await page.getByRole("dialog").getByRole("button", { name: "Stop container" }).click();
    await expect(headline(page)).toHaveText("Stopped", { timeout: 15_000 });
    await ctx.close();
  });

  test("the pulse animates when motion is allowed (so the check above is meaningful)", async ({ page }) => {
    await signIn(page);
    await startBtn(page).click();
    const dot = page.locator("[data-pulse]").first();
    await expect(dot).toBeAttached();
    expect(await dot.evaluate((el) => getComputedStyle(el, "::after").animationName)).not.toBe("none");
    await expect(headline(page)).toHaveText("Running", { timeout: 15_000 });
    await stopBtn(page).click();
    await page.getByRole("dialog").getByRole("button", { name: "Stop container" }).click();
    await expect(headline(page)).toHaveText("Stopped", { timeout: 15_000 });
  });

  test("keyboard: skip link first, and a visible focus ring on the lever", async ({ page }) => {
    await signIn(page);
    await page.goto("/"); // a fresh load: focus starts at the top of the document
    await expect(headline(page)).toBeVisible();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: /skip/i });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("main#main")).toBeAttached();
    await startBtn(page).focus();
    const outline = await startBtn(page).evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe("none");

    // Tabs follow the ARIA tabs pattern: arrow keys move between them.
    const deployments = page.getByRole("tab", { name: "Deployments" });
    await deployments.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: /Activity/ })).toBeFocused();
    await expect(page.getByRole("tab", { name: /Activity/ })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toContainText("Project");
  });

  test("security headers and strict API input handling", async ({ page, request }) => {
    const res = await request.get("/login");
    const csp = res.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(res.headers()["x-frame-options"]).toBe("DENY");
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");

    await signIn(page);
    const api = page.request;
    const origin = { origin: "http://localhost:3200" };
    expect((await api.get("/api/container")).status()).toBe(405);
    const notJson = await api.post("/api/container", { data: "action=start", headers: { ...origin, "content-type": "application/x-www-form-urlencoded" } });
    expect(notJson.status()).toBe(415);
    const tooBig = await api.post("/api/container", { data: { action: "start", pad: "x".repeat(4096) }, headers: origin });
    expect(tooBig.status()).toBe(413);
    const bad = await api.post("/api/container", { data: { action: "explode" }, headers: origin });
    expect(bad.status()).toBe(400);
    expect((await bad.json()).error.kind).toBe("invalid_request");
    // None of this reached Railway: the simulated service is still stopped.
    await page.reload();
    await expect(headline(page)).toHaveText("Stopped");
  });
});

test.describe("an unconfirmed start (simulated timeout that never reaches Railway)", () => {
  test("stays blocked, then asks the owner instead of assuming failure", async ({ page }) => {
    test.setTimeout(60_000);
    const starts: string[] = [];
    page.on("request", (r) => r.method() === "POST" && r.url().endsWith("/api/container") && /"start"/.test(r.postData() ?? "") && starts.push(r.url()));
    await page.goto("http://localhost:3201/login");
    await page.getByLabel("Passphrase").fill(PASS);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(headline(page)).toHaveText("Stopped");

    await startBtn(page).click();
    await expect(headline(page)).toHaveText("Confirming with Railway");
    await expect(startBtn(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: "Allow actions again" })).toHaveCount(0);
    await expect(page.getByTestId("raw-status")).toHaveCount(0); // no old deployment shown as if it were this one

    await expect(headline(page)).toHaveText("Start not confirmed", { timeout: 30_000 });
    await expect(page.getByText(/doesn't prove the start failed/)).toBeVisible();
    await expect(startBtn(page)).toBeDisabled(); // time alone changes nothing
    await expect(page.getByTestId("decision-risk")).toContainText("could create a second one");
    await expect(page.getByTestId("decision-risk")).toContainText("sends nothing to Railway");
    // The card never claims Railway accepted a start it didn't answer.
    await expect(page.getByText("Accepted by Railway, not listed yet")).toHaveCount(0);
    await expect(page.getByText("Sent, but Railway gave no clear answer")).toBeVisible();
    const startsBefore = starts.length;

    await page.getByRole("button", { name: "Allow actions again" }).click();
    await expect(headline(page)).toHaveText("Stopped");
    await expect(startBtn(page)).toBeEnabled();
    await page.getByRole("tab", { name: /Activity/ }).click();
    await expect(page.getByRole("list", { name: "Activity" }).getByRole("listitem").first()).toContainText("Owner decision");
    await expect(page.getByRole("list", { name: "Activity" }).getByRole("listitem").first()).toContainText("Nothing was resent");
    expect(starts.length).toBe(startsBefore); // allowing actions sent no start
  });
});

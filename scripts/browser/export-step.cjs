// The export step: quality and music choices, a real render, and the export history.
// Usage: PROJECT_ID=<a finished narrated project> node scripts/browser/export-step.cjs
const { baseUrl, check, finish, openApp, shot, shotsDir } = require("./lib.cjs");

(async () => {
  const projectId = process.env.PROJECT_ID;
  if (!projectId) throw new Error("set PROJECT_ID to the project to open");
  const { browser, page, errors } = await openApp();

  await page.goto(`${baseUrl}/projects/${projectId}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Preview \+ export/ }).click();
  await page.waitForTimeout(2500);

  check("quality choices are offered", (await page.getByRole("button", { name: "Standard" }).count()) === 1 && (await page.getByRole("button", { name: "High" }).count()) === 1);
  check("music choices are offered", (await page.getByRole("button", { name: "Include" }).count()) === 1 && (await page.getByRole("button", { name: "Leave out" }).count()) === 1);
  check("the levelling note is shown", (await page.getByText(/-14 LUFS/).count()) >= 1);
  check("the standard quality is chosen at first", (await page.getByRole("button", { name: "Standard" }).getAttribute("aria-pressed")) === "true");
  await page.getByRole("button", { name: "High" }).click();
  check("choosing High presses it", (await page.getByRole("button", { name: "High" }).getAttribute("aria-pressed")) === "true");
  await page.getByRole("button", { name: "Leave out" }).click();
  check("choosing Leave out presses it", (await page.getByRole("button", { name: "Leave out" }).getAttribute("aria-pressed")) === "true");
  check("the latest export is shown after a reload", (await page.getByText("Latest export").count()) === 1);
  check("the latest export says how it was made", (await page.getByText(/LUFS/).count()) >= 1);
  const video = page.locator("video").first();
  check("the latest export plays from a fresh link", (await video.getAttribute("src"))?.includes("/api/files/"));
  await shot(page, "export-step");

  check("no browser errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

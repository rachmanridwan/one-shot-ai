// Script versions: the version bar on the script step, switching, renaming and duplicating.
// Free: nothing here generates or charges. It does leave a copied version on the project.
// Usage: PROJECT_ID=<a narrated project with a script> node scripts/browser/versions.cjs
const { baseUrl, check, finish, openApp, shot } = require("./lib.cjs");

(async () => {
  const projectId = process.env.PROJECT_ID;
  if (!projectId) throw new Error("set PROJECT_ID to the project to open");
  const { browser, page, errors } = await openApp();

  await page.goto(`${baseUrl}/projects/${projectId}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /A\/V script/ }).click();
  await page.waitForTimeout(1500);

  const select = page.getByLabel("Script version");
  check("the version bar is shown on the script step", (await select.count()) === 1);
  const before = await select.locator("option").count();
  const firstScene = (await page.getByText(/^01$/).first().locator("xpath=ancestor::*[contains(@class,'space-y-2')][1]").textContent())?.slice(0, 40) ?? "";
  await shot(page, "versions-1-before");

  await page.getByRole("button", { name: "Duplicate" }).click();
  await page.waitForFunction((n) => document.querySelectorAll("#script-version option").length === n, before + 1, { timeout: 8000 });
  check("duplicating adds a version", (await select.locator("option").count()) === before + 1);
  check("the copy is the one in use", ((await select.locator("option:checked").textContent()) ?? "").includes("Version"));
  await shot(page, "versions-2-duplicated");

  await page.getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("Version name").fill("Calm take");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForFunction(() => document.querySelector("#script-version")?.textContent?.includes("Calm take"), null, { timeout: 8000 });
  check("renaming shows the new name in the list", ((await select.textContent()) ?? "").includes("Calm take"));

  await select.selectOption({ index: 0 });
  await page.waitForTimeout(1500);
  check("switching to the first version selects it", (await select.locator("option:checked").textContent())?.includes("Calm take") === false);
  check("the script scenes are still shown after switching", (await page.getByText(/scenes/).count()) >= 1);
  await shot(page, "versions-3-switched");

  check("regenerating says it keeps this version", (await page.getByText(/adds a new version and keeps this one/).count()) >= 1);
  check("no browser errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

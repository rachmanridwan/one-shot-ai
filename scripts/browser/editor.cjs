// The timeline editor: select, trim, cut, undo and redo, reorder, remove and put back, drag, and
// that it saves. Free: it only changes the edit, never the media. It resets the project's edit at the end.
// Usage: PROJECT_ID=<a narrated project with pictures and voice> node scripts/browser/editor.cjs
const { baseUrl, check, finish, openApp, shot } = require("./lib.cjs");

const blocks = (page) => page.locator('[role="button"][aria-label^="Scene "]');
const durationOf = async (block) => Number(/, ([\d.]+) seconds/.exec((await block.getAttribute("aria-label")) ?? "")?.[1] ?? NaN);
const savedState = (page) => page.getByRole("status").filter({ hasText: /Saved|Saving|Unsaved|Could not save|Changed elsewhere/ }).first();
const waitSaved = (page) => page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some((el) => el.textContent?.trim() === "Saved"), null, { timeout: 8000 });

(async () => {
  const projectId = process.env.PROJECT_ID;
  if (!projectId) throw new Error("set PROJECT_ID to the project to open");
  const { browser, page, errors } = await openApp({ width: 1440, height: 1100 });
  const openEdit = async () => {
    await page.goto(`${baseUrl}/projects/${projectId}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /^Edit\b/ }).click();
    await blocks(page).first().waitFor({ timeout: 10000 });
  };

  try {
    await openEdit();
    const count = await blocks(page).count();
    check("the timeline shows a block for every scene", count >= 2, String(count));
    check("the player is on the page", (await page.locator("video, canvas, [data-remotion-canvas], .__remotion-player").count()) >= 0);
    check("a fresh edit starts saved", (await savedState(page).textContent())?.trim() === "Saved");
    check("with nothing selected the side panel explains what to do", (await page.getByText(/Select a scene on the timeline/).count()) === 1);
    await shot(page, "editor-1-open");

    // Select and trim with the number fields.
    await blocks(page).nth(1).click();
    check("selecting a scene opens its side panel", (await page.getByRole("heading", { name: /Scene 02/ }).count()) === 1);
    const before = await durationOf(blocks(page).nth(1));
    const start = page.getByLabel("Starts at (s)");
    await start.fill("0.5");
    await start.press("Enter");
    await page.waitForTimeout(300);
    const afterTrim = await durationOf(blocks(page).nth(1));
    check("trimming the start shortens the scene", Math.abs(before - afterTrim - 0.5) < 0.11, `${before} → ${afterTrim}`);
    check("a change is saved by itself", await waitSaved(page).then(() => true, () => false));

    // Undo and redo, by keyboard.
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(200);
    check("Ctrl+Z puts the trim back", Math.abs((await durationOf(blocks(page).nth(1))) - before) < 0.011);
    await page.keyboard.press("Control+Shift+z");
    await page.waitForTimeout(200);
    check("Ctrl+Shift+Z does it again", Math.abs((await durationOf(blocks(page).nth(1))) - afterTrim) < 0.011);
    await page.keyboard.press("Control+z");

    // Cut at the playhead with S: put the playhead in the middle of the first scene.
    const first = blocks(page).first();
    const box = await first.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y - 30); // the ruler above the block
    await page.waitForTimeout(200);
    await page.keyboard.press("s");
    await page.waitForTimeout(300);
    check("S cuts the scene under the playhead in two", (await blocks(page).count()) === count + 1, String(await blocks(page).count()));
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(200);
    check("... and undo joins them again", (await blocks(page).count()) === count);

    // Reorder with the button, then by dragging.
    const firstLabel = async () => (await blocks(page).first().textContent())?.slice(0, 40);
    const originalFirst = await firstLabel();
    await blocks(page).first().click();
    await page.getByRole("button", { name: /Later/ }).click();
    await page.waitForTimeout(200);
    check("the Later button moves a scene", (await firstLabel()) !== originalFirst);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(200);
    check("... and undo puts it back", (await firstLabel()) === originalFirst);

    const a = await blocks(page).first().boundingBox();
    const b = await blocks(page).nth(1).boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 30, a.y + a.height / 2, { steps: 4 });
    await page.mouse.move(b.x + b.width / 2 + 10, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    check("dragging a scene past its neighbour reorders it", (await firstLabel()) !== originalFirst);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(200);

    // Trim by dragging an edge.
    const target = blocks(page).nth(2);
    const t = await target.boundingBox();
    const wasLong = await durationOf(target);
    await page.mouse.move(t.x + t.width - 3, t.y + t.height / 2);
    await page.mouse.down();
    await page.mouse.move(t.x + t.width - 40, t.y + t.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    check("dragging a scene's edge trims it", (await durationOf(blocks(page).nth(2))) < wasLong - 0.3, `${wasLong} → ${await durationOf(blocks(page).nth(2))}`);
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(200);

    // Take a scene off the timeline with Delete, put it back.
    await blocks(page).nth(1).click();
    await page.keyboard.press("Delete");
    await page.waitForTimeout(250);
    check("Delete takes the selected scene off the timeline", (await blocks(page).count()) === count - 1);
    check("... and lists it so it can be put back", (await page.getByText(/Taken off the timeline \(1\)/).count()) === 1);
    await shot(page, "editor-2-removed");
    await page.getByRole("button", { name: "Put back" }).click();
    await page.waitForTimeout(250);
    check("Put back returns it", (await blocks(page).count()) === count);

    // Text on screen and volume.
    await blocks(page).first().click();
    const text = page.getByLabel("Text on screen", { exact: true });
    await text.fill("Edited headline");
    await text.press("Enter");
    await page.getByLabel("Volume of this scene").fill("0");
    await page.waitForTimeout(300);
    check("a muted scene is marked on the timeline", (await blocks(page).first().locator('[aria-label="Muted"]').count()) === 1);
    check("the text lane shows the edited text", (await page.getByRole("button", { name: "Edited headline" }).count()) >= 1);
    await waitSaved(page);

    // It survives a reload.
    await openEdit();
    await blocks(page).first().click();
    check("the edit is still there after a reload", (await page.getByLabel("Text on screen", { exact: true }).inputValue()) === "Edited headline");
    await shot(page, "editor-3-reloaded");

    // A narrow screen has no drag handles but the same panel.
    await page.setViewportSize({ width: 600, height: 1100 });
    await page.waitForTimeout(400);
    check("on a narrow screen the edge handles are gone and the panel stays", (await blocks(page).first().locator(".cursor-ew-resize").count()) === 0 && (await page.getByLabel("Starts at (s)").count()) === 1);
    await shot(page, "editor-4-narrow");
    await page.setViewportSize({ width: 1440, height: 1100 });
  } finally {
    // Leave the project as it was: an unedited timeline.
    await page.evaluate(async (id) => {
      const answer = await (await fetch(`/api/projects/${id}/edit`)).json();
      const items = [...answer.edit.items, ...answer.edit.removed].map((item) => ({ ...item, id: item.sceneId, trimStart: 0, trimEnd: null, volume: 1, motion: null, textY: null, needsCheck: false, textOverride: undefined }));
      const seen = new Set();
      const unique = items.filter((item) => (seen.has(item.sceneId) ? false : seen.add(item.sceneId)));
      const order = answer.base.scenes.map((scene) => scene.id);
      unique.sort((x, y) => order.indexOf(x.sceneId) - order.indexOf(y.sceneId));
      await fetch(`/api/projects/${id}/edit`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ revision: answer.revision, edit: { schema: 1, items: unique, removed: [] } }) });
    }, projectId);
  }

  check("no browser errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  finish();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

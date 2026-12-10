/**
 * Shared bits for the browser checks in this folder. They drive a running dev stack in
 * Microsoft Edge (no browser download) and never spend money: they only read, and press free
 * buttons such as Render. Settings come from the repo's root .env:
 *   WEB_PORT (default 5173), AUTH_PASSWORD and OWNER_EMAIL to sign in.
 *
 *   node scripts/browser/export-step.cjs
 */
const { chromium } = require("playwright-core");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "..");

function readEnv() {
  const values = {};
  const file = path.join(root, ".env");
  if (!fs.existsSync(file)) return values;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) values[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
  }
  return values;
}

const env = readEnv();
const baseUrl = process.env.WEB_URL || `http://localhost:${env.WEB_PORT || 5173}`;
const shotsDir = process.env.SHOTS_DIR || path.join(os.tmpdir(), "one-shot-ai-shots");
fs.mkdirSync(shotsDir, { recursive: true });

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? "  " + detail : ""}`);
}

/** Opens Edge, signs in and returns a page that records browser errors in `errors`. */
async function openApp({ width = 1440, height = 1000 } = {}) {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/favicon/.test(message.location().url)) errors.push(message.text().slice(0, 200));
  });
  await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
  await page.fill("#email", env.OWNER_EMAIL || "owner@localhost.localdomain");
  await page.fill("#password", env.AUTH_PASSWORD || "");
  await Promise.all([page.waitForURL((url) => !url.pathname.startsWith("/login")), page.click('button[type="submit"]')]);
  await page.waitForLoadState("networkidle");
  return { browser, page, errors };
}

const shot = (page, name) => page.screenshot({ path: path.join(shotsDir, `${name}.png`) });

function finish(failuresOverride) {
  const count = failuresOverride ?? failures;
  console.log(count === 0 ? "browser: all checks passed" : `browser: ${count} failed`);
  process.exit(count === 0 ? 0 : 1);
}

module.exports = { baseUrl, check, finish, openApp, shot, shotsDir };

/*
  Phase 3: jobs-to-be-done walkthroughs, driven end to end in the browser on
  the KEYLESS capture server (chat and agents run the deterministic mock;
  scans and test sends hit their no-key paths, which is itself recorded).

  Each step logs ok/failed plus a screenshot, so friction is evidence, not
  recollection. Output: docs/audit/<date>/jtbd/<profile>/NN-<step>.png and
  docs/audit/<date>/jtbd/log.json.

  Usage: node e2e/audit/jtbd.mjs [baseUrl] [outDir]
*/
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [baseUrl = "http://localhost:3120", outRoot = "docs/audit/2026-12-05"] = process.argv.slice(2);
const OUT_DIR = path.join(outRoot, "jtbd");
mkdirSync(OUT_DIR, { recursive: true });
const IMPORT_HTML = readFileSync(path.resolve("e2e/fixtures/html-import/editorial-newsletter.html"), "utf8");
const log = [];
const browser = await chromium.launch();

async function newVisitor({ chatOpen = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
  await context.addInitScript((isChatOpen) => {
    if (localStorage.getItem("flock:tour-progress") === null) {
      localStorage.setItem("flock:tour-progress", JSON.stringify({ status: "dismissed", resumeStopId: null }));
    }
    if (isChatOpen) {
      localStorage.setItem("flock:panel-preferences", JSON.stringify({ isChatPanelExpanded: true, isRightRailExpanded: true }));
    }
  }, chatOpen);
  const page = await context.newPage();
  return { context, page };
}

function makeWalker(profile, page) {
  let index = 0;
  mkdirSync(path.join(OUT_DIR, profile), { recursive: true });
  return async function step(name, action, { friction } = {}) {
    index += 1;
    const file = path.join(profile, `${String(index).padStart(2, "0")}-${name}.png`);
    const entry = { profile, step: name, file };
    const startedAt = Date.now();
    try {
      await action();
      entry.ok = true;
    } catch (error) {
      entry.ok = false;
      entry.error = String(error).split("\n")[0].slice(0, 240);
    }
    entry.ms = Date.now() - startedAt;
    if (friction !== undefined) {
      entry.friction = friction;
    }
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT_DIR, file) }).catch(() => {});
    log.push(entry);
    console.log(`${entry.ok ? "✓" : "✗"} ${profile} ${name}${entry.error ? `  ${entry.error}` : ""}`);
  };
}

async function waitForCanvas(page) {
  await page.waitForURL(/\/studio\?doc=/, { timeout: 120_000 });
  await page.getByTestId("draft-frames-canvas").waitFor({ timeout: 90_000 });
  await page.waitForTimeout(2500);
}

/* 1. Solo founder: land, scan own site, pick a draft, edit copy, test send. */
{
  const { context, page } = await newVisitor();
  const step = makeWalker("solo-founder", page);
  await step("land", async () => {
    await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" });
    await waitForCanvas(page);
  });
  await step("find-where-to-scan-own-site", async () => {
    await page.getByRole("button", { name: "Not now" }).click({ timeout: 8000 }).catch(() => {});
    await page.getByTestId("theme-menu-trigger").click();
  });
  await step("open-brand-kit", async () => {
    await page.getByTestId("brand-menu-brand-kit").click();
    await page.getByTestId("brand-kit-panel").waitFor({ timeout: 15_000 });
  });
  await step("enter-own-site", async () => {
    await page.getByTestId("brand-kit-url-input").fill("allbirds.com");
  });
  await step("scan", async () => {
    await page.getByTestId("brand-kit-generate-button").click();
    await page.waitForTimeout(15_000);
  });
  await step("close-kit", async () => {
    await page.keyboard.press("Escape");
  });
  await step("pick-next-draft", async () => {
    await page.getByTestId("draft-selector-next").click();
  });
  await step("edit-headline-copy", async () => {
    const heading = page.locator("[data-block-type=heading]").first();
    await heading.dblclick();
    await page.waitForTimeout(600);
    await page.keyboard.press("Meta+a");
    await page.keyboard.type("Shoes for the long weekend");
    await page.keyboard.press("Escape");
  });
  await step("open-test-send", async () => {
    await page.getByTestId("send-test-email-trigger").click();
  });
  await step("send-test", async () => {
    const dialog = page.getByRole("dialog", { name: /send a test/i });
    await dialog.getByRole("textbox").first().fill("founder@example.com");
    await dialog.getByRole("button", { name: /^send/i }).last().click();
    await page.waitForTimeout(5000);
  });
  await context.close();
}

/* 2. Lifecycle marketer: brand kit, 3 drafts, run agents, apply fixes, compare versions. */
{
  const { context, page } = await newVisitor({ chatOpen: true });
  const step = makeWalker("lifecycle-marketer", page);
  await step("land-on-canvas", async () => {
    await page.goto(`${baseUrl}/start?brand=patagonia`, { waitUntil: "domcontentloaded" });
    await waitForCanvas(page);
  });
  await step("open-brand-kit", async () => {
    await page.getByTestId("theme-menu-trigger").click();
    await page.getByTestId("brand-menu-brand-kit").click();
    await page.getByTestId("brand-kit-panel").waitFor({ timeout: 15_000 });
  });
  await step("close-brand-kit", async () => page.keyboard.press("Escape"));
  for (let draftIndex = 1; draftIndex <= 3; draftIndex += 1) {
    await step(`new-draft-${draftIndex}`, async () => {
      await page.getByTestId("draft-selector-trigger").click();
      await page.getByRole("menuitem", { name: /new draft/i }).click();
      await page.waitForTimeout(2500);
    });
  }
  await step("run-agents", async () => {
    const yes = page.getByRole("button", { name: "Yes, review it" });
    if (await yes.isVisible().catch(() => false)) {
      await yes.click();
    } else {
      await page.locator('[data-testid="presence-avatar"][data-presence-user^="persona"]').first().hover();
      await page.getByTestId("persona-check-now").click();
    }
    await page.getByTestId("persona-finding-card").first().waitFor({ timeout: 60_000 });
  });
  await step("apply-a-fix", async () => {
    await page.getByTestId("persona-finding-card").first().getByRole("button", { name: /apply/i }).first().click();
    await page.waitForTimeout(2000);
  });
  await step("open-history-to-compare", async () => {
    await page.getByTestId("history-open-button").click();
    await page.getByTestId("history-panel").waitFor({ timeout: 15_000 });
  });
  await step("preview-older-version", async () => {
    await page.getByTestId("history-row").nth(1).click();
    await page.waitForTimeout(1500);
  });
  await context.close();
}

/* 3. Agency designer: two brand kits, canvas per client, groups per campaign, saved sections, library. */
{
  const { context, page } = await newVisitor();
  const step = makeWalker("agency-designer", page);
  await step("client-a-canvas", async () => {
    await page.goto(`${baseUrl}/start?brand=allbirds`, { waitUntil: "domcontentloaded" });
    await waitForCanvas(page);
    await page.getByRole("button", { name: "Not now" }).click({ timeout: 8000 }).catch(() => {});
  });
  await step("look-for-second-brand-kit", async () => {
    await page.getByTestId("theme-menu-trigger").click();
  });
  await step("brand-page-kits", async () => {
    await page.keyboard.press("Escape");
    await page.goto(`${baseUrl}/brand/identity`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(4000);
  });
  await step("dashboard-new-canvas-for-client-b", async () => {
    await page.goto(`${baseUrl}/dashboard`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3000);
    await page.getByRole("link", { name: /new email/i }).or(page.getByRole("button", { name: /new email/i })).first().click();
    await waitForCanvas(page);
  });
  await step("client-b-brand-gate", async () => {
    await page.getByTestId("brand-onboarding-gate").waitFor({ timeout: 15_000 });
  });
  await step("skip-brand", async () => page.getByTestId("brand-onboarding-skip").click());
  await step("create-campaign-group", async () => {
    await page.getByRole("button", { name: "Create new group" }).first().click();
    await page.waitForTimeout(1500);
  });
  await step("save-a-section", async () => {
    const block = page.locator("[data-block-type=section]").first();
    await block.click({ force: true });
    await page.locator('[data-testid^="save-section-"]').first().click({ timeout: 10_000 });
    await page.waitForTimeout(1500);
  });
  await step("open-saved-sections", async () => {
    await page.keyboard.press("Escape");
    await page.getByTestId("open-saved-sections-manager").click();
  });
  await step("open-library", async () => {
    await page.keyboard.press("Escape");
    await page.getByTestId("theme-menu-trigger").click();
    await page.getByTestId("brand-menu-library").click();
    await page.getByTestId("library-panel").waitFor({ timeout: 15_000 });
  });
  await context.close();
}

/* 4. Reviewer/approver: open a shared link, comment, hand to agent, check result. */
{
  const owner = await newVisitor();
  const shareStep = makeWalker("reviewer", owner.page);
  let shareUrl = null;
  await shareStep("owner-copies-canvas-link", async () => {
    await owner.page.goto(`${baseUrl}/start?brand=starbucks`, { waitUntil: "domcontentloaded" });
    await waitForCanvas(owner.page);
    await owner.page.getByRole("button", { name: "Not now" }).click({ timeout: 8000 }).catch(() => {});
    await owner.page.getByTestId("draft-selector-trigger").click();
    await owner.page.getByRole("menuitem", { name: /copy canvas link/i }).click();
    shareUrl = await owner.page.evaluate(() => navigator.clipboard.readText());
  });
  await owner.context.close();

  const { context, page } = await newVisitor({ chatOpen: true });
  const step = makeWalker("reviewer", page);
  await step("open-shared-link", async () => {
    await page.goto(shareUrl ?? `${baseUrl}/start`, { waitUntil: "domcontentloaded" });
    await waitForCanvas(page);
  });
  await step("turn-on-comments", async () => page.getByTestId("comments-mode-toggle").click());
  await step("click-block-to-comment", async () => {
    await page.locator("[data-block-type=heading]").first().click({ force: true });
    await page.getByTestId("comment-composer").waitFor({ timeout: 10_000 });
  });
  await step("write-comment", async () => {
    await page.getByTestId("comment-composer-input").fill("Shorter, warmer headline please.");
    await page.getByTestId("comment-composer-submit").click();
    await page.waitForTimeout(1500);
  });
  await step("open-review", async () => {
    await page.keyboard.press("c");
    await page.getByTestId("comments-review-trigger").click();
  });
  await step("hand-to-agent", async () => {
    await page.getByTestId("comments-fix-all-button").click();
    await page.waitForTimeout(8000);
  });
  await step("check-result", async () => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(3000);
  });
  await context.close();
}

/* 5. Developer/ops: import HTML, fix issues, preview mobile, export. */
{
  const { context, page } = await newVisitor();
  const step = makeWalker("developer-ops", page);
  await step("land", async () => {
    await page.goto(`${baseUrl}/start?brand=patagonia`, { waitUntil: "domcontentloaded" });
    await waitForCanvas(page);
    await page.getByRole("button", { name: "Not now" }).click({ timeout: 8000 }).catch(() => {});
  });
  await step("find-import", async () => page.getByTestId("theme-menu-trigger").click());
  await step("open-import", async () => page.getByTestId("brand-menu-html-import").click());
  await step("paste-html", async () => {
    await page.getByRole("dialog").getByRole("textbox").first().fill(IMPORT_HTML);
  });
  await step("preview-conversion", async () => {
    await page.getByRole("button", { name: "Preview conversion" }).click();
    await page.getByTestId("html-import-converted-email").waitFor({ timeout: 60_000 });
  });
  await step("confirm-import", async () => {
    await page.getByRole("dialog").getByRole("button", { name: /import|create|add/i }).last().click();
    await page.waitForTimeout(4000);
  });
  await step("preview-mobile", async () => {
    await page.getByRole("button", { name: "Mobile viewport" }).first().click();
  });
  await step("export-html", async () => {
    await page.getByTestId("html-preview-trigger").click();
    await page.getByTestId("html-preview-tab-html").click();
  });
  await step("copy-html", async () => page.getByTestId("html-preview-copy").click());
  await context.close();
}

writeFileSync(path.join(OUT_DIR, "log.json"), JSON.stringify(log, null, 2));
await browser.close();
console.log(`steps: ${log.length}, failed: ${log.filter((entry) => !entry.ok).length}`);

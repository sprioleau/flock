/*
  Before/after capture for audit items 22 and 23 (owner review, Dec 8).

  22  Logo panel: "Confirm this logo" leads as a soft primary button.
  23  Asset Library: one tab bar, the upload actions in a header row above it.

  Runs against the auth-on dev server (:3120). Before shots are taken with
  the pre-change files checked out so the server hot-reloads between phases.

  Usage:
    node e2e/audit/round4.mjs <before|after>
*/
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const phase = process.argv[2];
if (phase !== "before" && phase !== "after") {
  throw new Error("usage: round4.mjs <before|after>");
}
const BASE_URL = "http://localhost:3120";
const STATE_DIR = path.resolve("docs/audit/2026-12-05/.state");
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const OUT_DIR = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/final");
const TOUR_DISMISSED = JSON.stringify({ status: "dismissed", resumeStopId: null });

const LOCAL = {
  theme: "light",
  "flock:tour-progress": TOUR_DISMISSED,
  flock_enabled_agents: "[]",
  [`flock:agent-review-prompt:${BOOT.anonCanvasId}`]: "no",
  [`flock:brand-onboarding-dismissed:${BOOT.anonSessionId}`]: "1",
  "flock:panel-preferences": JSON.stringify({ isChatPanelExpanded: false, isRightRailExpanded: true }),
};

async function newPage(browser) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "light",
    storageState: path.join(STATE_DIR, "anon.json"),
  });
  await context.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
  }, LOCAL);
  return { context, page: await context.newPage() };
}

async function openStudio(page) {
  await page.goto(`${BASE_URL}/studio?doc=${BOOT.anonDocumentId}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => Object.values(window.__flockEditorStore?.getState().doc ?? {}).some((block) => block.type === "image"),
    undefined,
    { timeout: 90_000 },
  );
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(2500);
}

async function captureLogoConfirm(browser) {
  const { context, page } = await newPage(browser);
  await openStudio(page);
  await page.evaluate(() => {
    const store = window.__flockEditorStore;
    const block = Object.values(store.getState().doc).find(
      (candidate) => candidate.type === "image" && candidate.properties.role === "logo",
    );
    store.getState().selectBlock(block.id);
  });
  await page.getByRole("tab", { name: "Properties" }).click().catch(() => {});
  const confirm = page.getByTestId("brand-logo-prompt-confirm-logo");
  await confirm.waitFor({ timeout: 20_000 });
  await page.waitForTimeout(800);
  const source = page.getByText("Source", { exact: true }).first();
  const top = (await source.boundingBox()).y;
  const confirmBox = await confirm.boundingBox();
  const panelBox = await page.locator('[data-slot="panel-field"]').filter({ has: source }).first().boundingBox();
  await page.screenshot({
    path: path.join(OUT_DIR, `22-logo-confirm-${phase}.png`),
    clip: { x: panelBox.x - 16, y: top - 16, width: panelBox.width + 32, height: confirmBox.y + confirmBox.height - top + 32 },
  });
  await context.close();
}

async function openLibrary(page) {
  const opener = page.getByTestId("library-open-button").first();
  if (await opener.isVisible().catch(() => false)) {
    await opener.click();
  } else {
    await page.getByTestId("theme-menu-trigger").first().click({ timeout: 10_000 });
    await page.getByTestId("brand-menu-library").first().click({ timeout: 10_000 });
  }
  const panel = page.getByTestId("library-panel").first();
  await panel.waitFor({ timeout: 15_000 });
  await page.waitForTimeout(2500);
  return panel;
}

async function captureLibraryTabs(browser) {
  const { context, page } = await newPage(browser);
  await openStudio(page);
  const panel = await openLibrary(page);
  const box = await panel.boundingBox();
  await page.screenshot({
    path: path.join(OUT_DIR, `23-library-tabs-${phase}.png`),
    clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 360) },
  });
  if (phase === "after") {
    /*
      Stand on another tab, then upload, so the "View in Uploaded" call to
      action shows. The uploaded file is a small PNG passed as UPLOAD_PNG.
    */
    await page.getByRole("tab", { name: /Generated/ }).click();
    await page.waitForTimeout(500);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Upload image to your library" }).click();
    await (await chooser).setFiles(process.env.UPLOAD_PNG);
    await page.getByTestId("library-upload-cta").waitFor({ timeout: 30_000 });
    await page.waitForTimeout(600);
    const uploadBox = await panel.boundingBox();
    await page.screenshot({
      path: path.join(OUT_DIR, "23-library-tabs-after-upload.png"),
      clip: { x: uploadBox.x, y: uploadBox.y, width: uploadBox.width, height: Math.min(uploadBox.height, 360) },
    });
    await page.getByTestId("library-upload-cta").click();
    await page.waitForTimeout(1200);
    const viewBox = await panel.boundingBox();
    await page.screenshot({
      path: path.join(OUT_DIR, "23-library-tabs-after-view.png"),
      clip: { x: viewBox.x, y: viewBox.y, width: viewBox.width, height: Math.min(viewBox.height, 520) },
    });
    /*
      The upload stays in the local fixture library: the local backend
      cannot run the in-use check, so delete is refused there.
    */
  }
  await context.close();
}

const browser = await chromium.launch();
for (const [label, run] of [["22", captureLogoConfirm], ["23", captureLibraryTabs]]) {
  try {
    await run(browser);
    console.log(`ok  ${label}`);
  } catch (error) {
    console.log(`ERR ${label} ${String(error).split("\n")[0]}`);
  }
}
await browser.close();

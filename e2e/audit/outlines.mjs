/*
  Plate 28 capture: level-coloured outlines, the Layers panel and the image
  Width slider.

  Usage:
    node e2e/audit/outlines.mjs <label>
  Output:
    ~/dev/sprioleau.dev/.flock-audit-round2/final/28-*-<label>.png
  Prints, for the selected image, how far its outline reaches past its
  parent column on each side (should be <= 0 everywhere).
*/
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const label = process.argv[2] ?? "probe";
const STATE_DIR = path.resolve("docs/audit/2026-12-05/.state");
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const OUT_DIR = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/final");
const out = (name) => path.join(OUT_DIR, `28-${name}-${label}.png`);

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  storageState: path.join(STATE_DIR, "anon.json"),
});
await context.addInitScript(({ canvasId, sessionId, theme }) => {
  const entries = {
    theme,
    "flock:tour-progress": JSON.stringify({ status: "dismissed", resumeStopId: null }),
    [`flock:agent-review-prompt:${canvasId}`]: "no",
    [`flock:brand-onboarding-dismissed:${sessionId}`]: "1",
    flock_enabled_agents: "[]",
  };
  for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
}, { canvasId: BOOT.anonCanvasId, sessionId: BOOT.anonSessionId, theme: process.env.THEME ?? "light" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await page.goto(`http://localhost:3120/studio?doc=${BOOT.anonDocumentId}`, { waitUntil: "domcontentloaded" });
await page.getByTestId("draft-frame").first().waitFor({ timeout: 120_000 });
await page.waitForTimeout(4000);
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });

const ids = await page.evaluate(() => {
  const doc = window.__flockEditorStore.getState().doc;
  const parentOf = (id) => doc[id]?.parentId;
  const blocks = Object.values(doc);
  const image =
    blocks.find((block) => block.type === "image" && doc[block.parentId]?.type === "column") ??
    blocks.find((block) => block.type !== "column" && doc[block.parentId]?.type === "column");
  if (image === undefined) return { counts: blocks.map((block) => block.type).join(",") };
  const column = parentOf(image?.id);
  const row = parentOf(column);
  const section = parentOf(row);
  return { image: image?.id, column, row, section };
});
console.log("ids:", JSON.stringify(ids));
const frame = '[data-testid="draft-frame"][data-active="true"]';
const shell = (id) => page.locator(`${frame} [data-block-id="${id}"]`).first();
const select = async (id) => {
  await page.evaluate((blockId) => window.__flockEditorStore.getState().selectBlock(blockId), id);
  await page.waitForTimeout(500);
};

await shell(ids.image).scrollIntoViewIfNeeded();
await shell(ids.image).click();
await page.waitForTimeout(600);
const overflow = await page.evaluate(({ imageId, columnId }) => {
  const image = document.querySelector(`[data-testid="draft-frame"][data-active="true"] [data-block-id="${imageId}"]`);
  const column = document.querySelector(`[data-testid="draft-frame"][data-active="true"] [data-block-id="${columnId}"]`);
  const r = image.getBoundingClientRect();
  const c = column.getBoundingClientRect();
  const after = getComputedStyle(image, "::after");
  const outline = {
    left: r.left + parseFloat(after.left),
    right: r.right - parseFloat(after.right),
    top: r.top + parseFloat(after.top),
    bottom: r.bottom - parseFloat(after.bottom),
  };
  return {
    left: Math.round(c.left - outline.left),
    right: Math.round(outline.right - c.right),
    top: Math.round(c.top - outline.top),
    bottom: Math.round(outline.bottom - c.bottom),
    color: after.borderTopColor,
  };
}, { imageId: ids.image, columnId: ids.column });
console.log("image outline past column (px, <=0 is inside):", JSON.stringify(overflow));
const box = await shell(ids.section).boundingBox();
const clip = { x: Math.max(0, box.x - 40), y: Math.max(0, box.y - 60), width: Math.min(box.width + 80, 1440 - Math.max(0, box.x - 40)), height: box.height + 140 };
await page.screenshot({ path: out("image"), clip });

const openLayers = page.getByRole("button", { name: "Open layers" });
if (await openLayers.count()) {
  await openLayers.first().click();
} else {
  await page.getByRole("tab", { name: "Layers" }).first().click();
}
await page.waitForTimeout(800);
for (const level of ["column", "row", "section"]) {
  await select(ids[level]);
  const color = await page.evaluate((id) => getComputedStyle(document.querySelector(`[data-testid="draft-frame"][data-active="true"] [data-block-id="${id}"]`), "::after").borderTopColor, ids[level]);
  console.log(`${level} outline:`, color);
  await page.screenshot({ path: out(level) });
}
const layers = await page.getByTestId("layers-panel").boundingBox();
if (layers) {
  await page.screenshot({ path: out("layers"), clip: { x: layers.x, y: layers.y, width: layers.width, height: Math.min(layers.height, 420) } });
}

await select(ids.image);
const panel = page.getByText("Width", { exact: true }).first();
await panel.scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
const pbox = await page.locator('[data-slot="slider"]').first().boundingBox();
await page.screenshot({ path: out("width"), clip: { x: pbox.x - 24, y: pbox.y - 140, width: pbox.width + 48, height: 260 } });
await page.locator('[data-slot="slider"] [role="slider"], [data-slot="slider-thumb"] input').first().focus();
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(300);
await page.screenshot({ path: out("width-focus"), clip: { x: pbox.x - 24, y: pbox.y - 140, width: pbox.width + 48, height: 260 } });
console.log("errors:", errors.length ? errors : "none");
await browser.close();

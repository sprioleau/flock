/*
  Plate 25 capture: the inline formatting toolbar.

  Usage:
    node e2e/audit/bubble.mjs <label> [--interact]
  Output:
    ~/dev/sprioleau.dev/.flock-audit-round2/final/25-bubble-<label>.png
  Prints the toolbar's on-screen width. With --interact it also opens the
  alignment control, picks Center by keyboard and opens the color tabs.
*/
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const label = process.argv[2] ?? "probe";
const isInteract = process.argv.includes("--interact");
const STATE_DIR = path.resolve("docs/audit/2026-12-05/.state");
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const OUT_DIR = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/final");

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  storageState: path.join(STATE_DIR, "anon.json"),
});
await context.addInitScript(({ canvasId, sessionId }) => {
  const entries = {
    theme: "light",
    "flock:tour-progress": JSON.stringify({ status: "dismissed", resumeStopId: null }),
    [`flock:agent-review-prompt:${canvasId}`]: "no",
    [`flock:brand-onboarding-dismissed:${sessionId}`]: "1",
    flock_enabled_agents: "[]",
  };
  for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
}, { canvasId: BOOT.anonCanvasId, sessionId: BOOT.anonSessionId });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await page.goto(`http://localhost:3120/studio?doc=${BOOT.anonDocumentId}`, { waitUntil: "domcontentloaded" });
await page.getByTestId("draft-frame").first().waitFor({ timeout: 120_000 });
await page.waitForTimeout(4000);
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
const blockId = await page.evaluate(() => {
  const store = window.__flockEditorStore;
  return Object.values(store.getState().doc).find((block) => block.type === "text")?.id;
});
const block = page.locator(`[data-testid="draft-frame"][data-active="true"] [data-block-id="${blockId}"]`).first();
await block.scrollIntoViewIfNeeded();
await block.click();
await page.waitForTimeout(400);
await block.dblclick();
await page.waitForTimeout(800);
await page.keyboard.press("ControlOrMeta+a");
await page.waitForTimeout(800);
const measure = async () =>
  page.evaluate(() => {
    const menu = document.querySelector("[data-re-bubble-menu]");
    const text = document.querySelector("[data-inline-text-editor] .ProseMirror");
    if (menu === null) return null;
    const r = menu.getBoundingClientRect();
    const t = text?.getBoundingClientRect();
    return {
      width: Math.round(r.width),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      textTop: t ? Math.round(t.top) : null,
      textBottom: t ? Math.round(t.bottom) : null,
      parentIsBody: menu.parentElement?.closest("[data-testid=draft-frame]") === null,
    };
  });
console.log("toolbar:", JSON.stringify(await measure()));
await page.screenshot({ path: path.join(OUT_DIR, `25-bubble-${label}.png`) });

if (process.argv.includes("--reset-align")) {
  /*
    Clicking the active alignment clears it back to the block's own.
  */
  const alignment = page.getByRole("button", { name: /^Alignment:/ });
  const current = (await alignment.getAttribute("aria-label")).replace("Alignment: ", "");
  if (current !== "Default") {
    await alignment.click();
    await page.getByRole("radio", { name: current }).click();
    await page.waitForTimeout(400);
  }
  console.log("alignment reset:", await alignment.getAttribute("aria-label"));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1500);
}

if (isInteract) {
  const alignment = page.getByRole("button", { name: /^Alignment:/ });
  console.log("alignment label before:", await alignment.getAttribute("aria-label"));
  await alignment.click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT_DIR, `25-bubble-${label}-align.png`) });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  console.log("alignment label after:", await alignment.getAttribute("aria-label"));
  await page.getByRole("button", { name: /^Color/ }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT_DIR, `25-bubble-${label}-color.png`) });
  await page.getByRole("tab", { name: "Highlight" }).click();
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "More text styles" }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT_DIR, `25-bubble-${label}-more.png`) });
  await page.keyboard.press("Escape");
  console.log("still editing:", await page.locator("[data-inline-text-editor] .ProseMirror").count());
}
console.log("page errors:", errors.length ? errors : "none");
await browser.close();

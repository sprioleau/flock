/*
  Probe: select the first block of the active draft and report where its
  name tag sits relative to the draft's title bar.
  Usage: node e2e/audit/top-label-probe.mjs <name> [zoomOutSteps]
*/
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const STATE_DIR = path.resolve("docs/audit/2026-12-05/.state");
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const name = process.argv[2] ?? "probe";
const OUT = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/final");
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
    "flock:panel-preferences": JSON.stringify({ isChatPanelExpanded: false, isRightRailExpanded: true }),
  };
  for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
}, { canvasId: BOOT.anonCanvasId, sessionId: BOOT.anonSessionId });
const page = await context.newPage();
await page.goto(`http://localhost:3120/studio?doc=${BOOT.anonDocumentId}`, { waitUntil: "domcontentloaded" });
await page.getByTestId("draft-frame").first().waitFor({ timeout: 120_000 });
await page.waitForTimeout(4000);
const steps = Number(process.argv[3] ?? 0);
for (let i = 0; i < steps; i += 1) {
  await page.getByRole("button", { name: /zoom out/i }).first().click().catch(() => {});
  await page.waitForTimeout(300);
}
await page.waitForTimeout(800);
const logo = page.locator('[data-testid="draft-frame"][data-active="true"] [data-block-type]:not([data-block-type=section]):not([data-block-type=columns]):not([data-block-type=column]):not([data-block-type=row])').first();
console.log(await logo.getAttribute("data-block-type")); await logo.click({ position: { x: 10, y: 10 } });
await page.waitForTimeout(1200);
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
const report = await page.evaluate(() => {
  const frame = document.querySelector('[data-testid="draft-frame"][data-active="true"]');
  const tag = frame.querySelector('[data-testid^="block-tag-"]');
  const title = frame.querySelector('[data-testid="draft-frame"] > * > *') ;
  const shell = tag?.closest("[data-block-id]");
  const root = shell?.closest("[data-dnd-canvas-root]");
  const r = (el) => el && el.getBoundingClientRect().toJSON();
  return { side: tag?.dataset.side, tag: r(tag), shell: r(shell), root: r(root), zoom: getComputedStyle(frame).getPropertyValue("--canvas-zoom") };
});
console.log(JSON.stringify(report));
await page.screenshot({ path: path.join(OUT, `${name}.png`) });
await browser.close();

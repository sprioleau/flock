/*
  Agent presence restyle, before and after. Keyless capture server, so the
  review is the deterministic mock and spends nothing. Three agents run at
  once. "after" sets the flock:presence-style preference to "pill".

  Usage: node e2e/audit/presence-restyle.mjs <before|after> [baseUrl] [outDir]
*/
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [
  variant = "before",
  baseUrl = "http://localhost:3120",
  outDir = "docs/audit/2026-12-05/presence",
] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
await page.addInitScript((isPill) => {
  localStorage.setItem("flock:tour-progress", JSON.stringify({ status: "dismissed", resumeStopId: null }));
  localStorage.setItem(
    "flock_enabled_agents",
    JSON.stringify(["builtin/tone-police", "builtin/styling-recommender", "builtin/qa-reviewer"]),
  );
  if (isPill) {
    localStorage.setItem("flock:presence-style", "pill");
  } else {
    localStorage.removeItem("flock:presence-style");
  }
}, variant === "after");
await page.goto(`${baseUrl}/start`, { waitUntil: "domcontentloaded" });
await page.waitForURL(/\/studio/, { timeout: 120_000 });
await page.getByTestId("presence-facepile").waitFor({ timeout: 60_000 });
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await page.getByRole("button", { name: "Yes, review it" }).click({ timeout: 30_000 });

/*
  Sample the canvas while the agents work and keep the frame with the most
  agent presence on screen.
*/
let best = { score: -1, index: -1 };
for (let index = 0; index < 70; index += 1) {
  await page.waitForTimeout(700);
  const scene = await page.evaluate(() => {
    const isOnScreen = (rect) =>
      rect.width > 0 && rect.bottom > 60 && rect.top < window.innerHeight - 10 && rect.left > 60 && rect.right < window.innerWidth - 480;
    const rects = [];
    for (const element of document.querySelectorAll('[data-testid="persona-cursor"]')) {
      const rect = element.getBoundingClientRect();
      if (getComputedStyle(element).opacity !== "0" && isOnScreen(rect)) {
        rects.push(rect);
      }
    }
    for (const element of document.querySelectorAll('[data-testid="block-presence-indicator"]')) {
      const rect = element.getBoundingClientRect();
      if (isOnScreen(rect)) {
        rects.push(rect);
      }
    }
    if (rects.length === 0) {
      return { score: 0, box: null };
    }
    const left = Math.min(...rects.map((rect) => rect.left));
    const top = Math.min(...rects.map((rect) => rect.top));
    const right = Math.max(...rects.map((rect) => rect.right));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    return { score: rects.length, box: { left, top, right, bottom } };
  });
  if (scene.score > best.score) {
    best = { score: scene.score, index };
    await page.screenshot({ path: path.join(outDir, `${variant}-full.png`) });
    if (scene.box !== null) {
      const x = Math.max(0, scene.box.left - 120);
      const y = Math.max(0, scene.box.top - 90);
      const width = Math.min(1440 - x, Math.max(520, scene.box.right - scene.box.left + 300));
      const height = Math.min(900 - y, Math.max(300, scene.box.bottom - scene.box.top + 200));
      await page.screenshot({ path: path.join(outDir, `${variant}-canvas.png`), clip: { x, y, width, height } });
    }
  }
}
console.log(`${variant}: best score ${best.score} at sample ${best.index}`);
await browser.close();

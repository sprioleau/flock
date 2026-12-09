/*
  Writes the Flock logo PNGs (black and white, 2x) and plain gradient
  placeholders for any product shot that does not exist yet.
*/
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const OUT = path.resolve("apps/web/public/flock-demo");
const svg = readFileSync(path.resolve("apps/web/public/assets/flock-logo_full_horizontal.svg"), "utf8");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 431, height: 112 }, deviceScaleFactor: 2 });
for (const [name, color] of [["flock-logo.png", "black"], ["flock-logo-white.png", "white"]]) {
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replaceAll('fill="black"', `fill="${color}"`)}</body></html>`);
  await page.locator("svg").screenshot({ path: path.join(OUT, name), omitBackground: true });
}
const shots = [
  ["hero-canvas.jpg", 600, 380], ["hero-agents.jpg", 600, 380], ["hero-brand.jpg", 600, 380],
  ["feature-blocks.jpg", 520, 400], ["feature-toolbar.jpg", 520, 400], ["feature-drafts.jpg", 520, 400],
  ["feature-suggestions.jpg", 520, 400], ["feature-chat.jpg", 520, 400], ["feature-library.jpg", 520, 400],
  ["feature-send.jpg", 520, 400],
];
for (const [name, width, height] of shots) {
  if (existsSync(path.join(OUT, name))) continue;
  await page.setViewportSize({ width, height });
  await page.setContent(`<html><body style="margin:0;width:${width}px;height:${height}px;background:linear-gradient(135deg,#a3e635,#14b8a6)"></body></html>`);
  await page.screenshot({ path: path.join(OUT, name), type: "jpeg", quality: 80 });
}
await browser.close();

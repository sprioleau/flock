/*
  Part A: catch an agent's block presence chip (AgentAvatar inside the
  chip) while a review runs. Keyless capture server, so the review is the
  deterministic mock and spends nothing.
*/
import path from "node:path";
import { chromium } from "@playwright/test";

const [baseUrl = "http://localhost:3120", outDir = "docs/audit/2026-12-05/part-a"] =
  process.argv.slice(2);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
await page.addInitScript(() => {
  localStorage.setItem("flock:tour-progress", JSON.stringify({ status: "dismissed", resumeStopId: null }));
});
await page.goto(`${baseUrl}/start`, { waitUntil: "domcontentloaded" });
await page.waitForURL(/\/studio/, { timeout: 120_000 });
await page.getByTestId("presence-facepile").waitFor({ timeout: 60_000 });
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
const yes = page.getByRole("button", { name: "Yes, review it" });
if (await yes.isVisible().catch(() => false)) {
  await yes.click();
} else {
  await page.getByTestId("agent-collaborators-button").click().catch(() => {});
}
const chip = page.getByTestId("block-presence-label").first();
try {
  await chip.waitFor({ timeout: 90_000 });
  const box = await chip.boundingBox();
  await page.screenshot({
    path: path.join(outDir, "avatar-block-presence.png"),
    clip: { x: box.x - 220, y: box.y - 40, width: 520, height: 180 },
  });
  console.log("shot block presence");
} catch {
  console.log("no block presence chip appeared within 90s");
  await page.screenshot({ path: path.join(outDir, "avatar-block-presence-missing.png") });
}
await browser.close();

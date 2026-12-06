/*
  Part A screenshots for agent thumbnails: every surface AgentAvatar now
  draws, plus the editor's crop step. Runs against the keyless capture
  server so nothing here can spend model quota.

  Usage: node e2e/audit/part-a-avatars.mjs <baseUrl> <outDir>
*/
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [baseUrl = "http://localhost:3120", outDir = "docs/audit/2026-12-05/part-a"] =
  process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const SAMPLE_IMAGE = path.resolve("apps/web/public/assets/flock-social-card.png");

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
await page.addInitScript(() => {
  localStorage.setItem("flock:tour-progress", JSON.stringify({ status: "dismissed", resumeStopId: null }));
});

async function hideDevChrome() {
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
}

async function shot(name, locator, padding = 12) {
  await hideDevChrome();
  const file = path.join(outDir, `${name}.png`);
  if (locator === undefined) {
    await page.screenshot({ path: file });
  } else {
    const box = await locator.boundingBox();
    if (box === null) {
      console.log("skip (not visible):", name);
      return;
    }
    await page.screenshot({
      path: file,
      clip: {
        x: Math.max(0, box.x - padding),
        y: Math.max(0, box.y - padding),
        width: box.width + padding * 2,
        height: box.height + padding * 2,
      },
    });
  }
  console.log("shot", file);
}

await page.goto(`${baseUrl}/start`, { waitUntil: "domcontentloaded" });
await page.waitForURL(/\/studio/, { timeout: 120_000 });
await page.getByTestId("presence-facepile").waitFor({ timeout: 60_000 });
await page.waitForTimeout(4000);

const facepile = page.getByTestId("presence-facepile");
await shot("avatar-facepile", facepile, 16);

const reviewPrompt = page.getByTestId("agent-review-prompt");
if (await reviewPrompt.isVisible().catch(() => false)) {
  await shot("avatar-review-prompt", reviewPrompt);
  await page.getByRole("button", { name: "Not now" }).click();
}

const personaAvatar = facepile.locator('[data-presence-user^="persona:"]').first();
await personaAvatar.hover();
const hoverCard = page.getByTestId("persona-hover-card");
await hoverCard.waitFor({ timeout: 10_000 }).catch(() => {});
await shot("avatar-hover-card", hoverCard);

await personaAvatar.click();
await page.waitForTimeout(1500);
await shot("avatar-recommendations-dialog");
await page.keyboard.press("Escape");
await page.waitForTimeout(500);

/*
  Agent editor: open the picker the way a visitor does.
*/
await page.getByTestId("agent-collaborators-button").click();
await page.waitForTimeout(800);
const manageItem = page.getByRole("menuitem", { name: /manage|agents|settings/i }).first();
if (await manageItem.isVisible().catch(() => false)) {
  await manageItem.click();
}
const picker = page.getByTestId("persona-picker");
await picker.waitFor({ timeout: 10_000 });
await page.waitForTimeout(1000);
await shot("avatar-agent-picker", picker);

await page.getByRole("button", { name: "Edit Tone Police" }).click();
await page.waitForTimeout(500);
await page.locator('[data-testid^="persona-edit-"]').first().click();
await page.waitForTimeout(800);
await shot("avatar-agent-editor-thumbnail-field", picker);

await page.locator('[data-testid^="persona-thumbnail-file-"]').first().setInputFiles(SAMPLE_IMAGE);
const crop = page.getByTestId("persona-thumbnail-crop");
await crop.waitFor({ timeout: 10_000 });
await page.waitForTimeout(800);
/* Zoom in and drag, as a visitor framing the square would. */
const cropArea = crop.locator(".reactEasyCrop_Container");
const cropBox = await cropArea.boundingBox();
if (cropBox !== null) {
  await page.mouse.move(cropBox.x + cropBox.width / 2, cropBox.y + cropBox.height / 2);
  await page.mouse.wheel(0, -400);
  await page.mouse.down();
  await page.mouse.move(cropBox.x + cropBox.width / 2 + 30, cropBox.y + cropBox.height / 2 + 10, { steps: 8 });
  await page.mouse.up();
}
await page.waitForTimeout(500);
await shot("avatar-crop-step", crop);
await page.getByTestId("persona-thumbnail-apply").click();
await page.waitForTimeout(1000);
await shot("avatar-agent-editor-image-preview", picker);

/*
  Save: a built-in is copy-on-edit, so the image lands on the visitor's copy
  and every surface picks it up from there.
*/
await page.locator('[data-testid^="persona-editor-save-"]').first().click();
await page.waitForTimeout(2500);
await shot("avatar-agent-picker-after-save", picker);
await page.keyboard.press("Escape");
await page.waitForTimeout(1000);
await shot("avatar-facepile-after-save", page.getByTestId("presence-facepile"), 16);

await browser.close();

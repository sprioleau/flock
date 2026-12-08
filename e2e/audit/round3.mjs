/*
  Before/after capture for audit items 19 to 21 (added after the final run).

  19  Image and logo blocks: a From URL source right in the Properties panel.
  20  Brand kit chat card: one spacing step between every row.
  21  Brand kit chat card: "View your brand" ends in a Lucide icon.

  Both phases run against the auth-on dev server (:3120). The before shots
  are taken with the pre-change component files checked out, so the server
  hot-reloads between phases. Items 20 and 21 render the card with
  renderToStaticMarkup (CARD_HTML) and mount it inside the real chat panel,
  so it picks up the app's own styles: a completed brand kit job needs a
  live site scan, which this script does not run.

  Usage:
    CARD_HTML=/path/card.html node e2e/audit/round3.mjs <before|after>
*/
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const phase = process.argv[2];
if (phase !== "before" && phase !== "after") {
  throw new Error("usage: round3.mjs <before|after>");
}
const BASE_URL = "http://localhost:3120";
const STATE_DIR = path.resolve("docs/audit/2026-12-05/.state");
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const OUT_DIR = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/final");
const CARD_HTML = readFileSync(process.env.CARD_HTML, "utf8");
const TOUR_DISMISSED = JSON.stringify({ status: "dismissed", resumeStopId: null });

function localFor({ isChatOpen }) {
  return {
    theme: "light",
    "flock:tour-progress": TOUR_DISMISSED,
    flock_enabled_agents: "[]",
    [`flock:agent-review-prompt:${BOOT.anonCanvasId}`]: "no",
    [`flock:brand-onboarding-dismissed:${BOOT.anonSessionId}`]: "1",
    "flock:panel-preferences": JSON.stringify({
      isChatPanelExpanded: isChatOpen,
      isRightRailExpanded: true,
    }),
  };
}

async function openStudio(page) {
  await page.goto(`${BASE_URL}/studio?doc=${BOOT.anonDocumentId}`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("draft-frames-canvas").or(page.getByTestId("editor-canvas")).first()
    .waitFor({ timeout: 90_000 });
  await page.waitForFunction(
    () => Object.keys(window.__flockEditorStore?.getState().doc ?? {}).length > 0,
    undefined,
    { timeout: 30_000 },
  );
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(2500);
}

function pad(box, amount) {
  return {
    x: Math.max(0, box.x - amount),
    y: Math.max(0, box.y - amount),
    width: box.width + amount * 2,
    height: box.height + amount * 2,
  };
}

async function newPage(browser, local) {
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
  }, local);
  return { context, page: await context.newPage() };
}

async function captureImageSource(browser) {
  const { context, page } = await newPage(browser, localFor({ isChatOpen: false }));
  await openStudio(page);
  await page.waitForFunction(
    () => Object.values(window.__flockEditorStore.getState().doc).some((block) => block.type === "image"),
    undefined,
    { timeout: 30_000 },
  );
  const selected = await page.evaluate(() => {
    const store = window.__flockEditorStore;
    const blocks = Object.values(store.getState().doc);
    const block =
      blocks.find((candidate) => candidate.type === "image" && candidate.properties.role === "logo") ??
      blocks.find((candidate) => candidate.type === "image");
    if (block === undefined) {
      return null;
    }
    store.getState().selectBlock(block.id);
    return block.properties.role ?? "image";
  });
  if (selected === null) {
    throw new Error("no image block to select");
  }
  await page.getByRole("tab", { name: "Properties" }).click().catch(() => {});
  await page.waitForTimeout(1500);
  const source = page.getByText("Source", { exact: true }).first();
  await source.waitFor({ timeout: 15_000 });
  const panel = page.locator('[data-slot="panel-field"]').filter({ has: source }).first();
  const box = await panel.boundingBox();
  const clip = { x: box.x - 16, y: box.y - 16, width: box.width + 32, height: 150 };
  await page.screenshot({ path: path.join(OUT_DIR, `19-image-url-${phase}.png`), clip });
  if (phase === "after") {
    await page.getByRole("button", { name: "Use an image from a web address" }).click();
    await page.getByLabel("Image web address").fill("https://www.allbirds.com/logo.png");
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT_DIR, "19-image-url-after-row.png"), clip });
  }
  await context.close();
  return selected;
}

async function captureBrandCard(browser) {
  const { context, page } = await newPage(browser, localFor({ isChatOpen: true }));
  await openStudio(page);
  await page.evaluate((html) => {
    const composer = document.querySelector('[data-testid="chat-composer"]');
    const scroller = composer?.parentElement?.querySelector(".overflow-y-auto");
    if (scroller === null || scroller === undefined) {
      throw new Error("chat scroller not found");
    }
    const host = document.createElement("div");
    host.id = "audit-card-host";
    host.className = "p-3";
    host.innerHTML = html;
    scroller.prepend(host);
  }, CARD_HTML);
  await page.waitForTimeout(1500);
  const card = page.locator("#audit-card-host [data-testid=brand-kit-chat-artifact]");
  const box = await card.boundingBox();
  await page.screenshot({ path: path.join(OUT_DIR, `20-brand-card-spacing-${phase}.png`), clip: pad(box, 12) });
  const footer = page.locator("#audit-card-host").getByText("View your brand").first();
  const footerBox = await footer.boundingBox();
  await page.screenshot({
    path: path.join(OUT_DIR, `21-view-brand-icon-${phase}.png`),
    clip: { x: box.x, y: footerBox.y - 24, width: box.width, height: footerBox.height + 40 },
  });
  await context.close();
}

const browser = await chromium.launch();
for (const [label, run] of [["19", captureImageSource], ["20-21", captureBrandCard]]) {
  try {
    const result = await run(browser);
    console.log(`ok  ${label}${result ? ` (${result})` : ""}`);
  } catch (error) {
    console.log(`ERR ${label} ${String(error).split("\n")[0]}`);
  }
}
await browser.close();

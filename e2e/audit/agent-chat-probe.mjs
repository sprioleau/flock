/*
  Agent chat probe: a SMALL, fixed number of REAL model calls against the
  keyed audit server (default :3110), recording every /api/chat and
  /api/personas exchange and screenshotting the chat panel where agent
  suggestions and errors appear.

  Budget (free Gemini tier, shared with production): 1 chat turn plus one
  "check now" each for Tone Police, Styling Recommender and one custom
  agent. Agents are otherwise disabled so nothing runs on its own.

  Usage: node e2e/audit/agent-chat-probe.mjs [baseUrl] [outDir]
*/
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [baseUrl = "http://localhost:3110", outDir = "docs/audit/2026-12-05/agent-chat"] =
  process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

const log = [];
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(() => {
  localStorage.setItem("flock:tour-progress", JSON.stringify({ status: "dismissed", resumeStopId: null }));
  localStorage.setItem(
    "flock:panel-preferences",
    JSON.stringify({ isChatPanelExpanded: true, isRightRailExpanded: true }),
  );
  /* Nobody runs unless the probe asks. */
  if (localStorage.getItem("flock_enabled_agents") === null) {
    localStorage.setItem("flock_enabled_agents", "[]");
  }
});
const page = await context.newPage();
page.on("console", (message) => {
  if (message.type() === "error" || message.type() === "warning") {
    log.push({ kind: `console.${message.type()}`, text: message.text().slice(0, 500) });
  }
});
page.on("response", async (response) => {
  const url = response.url();
  if (!/\/api\/(chat|personas)/.test(url)) {
    return;
  }
  let body = "";
  try {
    body = (await response.text()).slice(0, 4000);
  } catch {
    body = "(stream not readable)";
  }
  log.push({
    kind: "response",
    url: url.replace(baseUrl, ""),
    status: response.status(),
    model: response.headers()["x-flock-model"] ?? null,
    body,
  });
});

let shotIndex = 0;
async function shot(name) {
  shotIndex += 1;
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
  await page.screenshot({ path: path.join(outDir, `${String(shotIndex).padStart(2, "0")}-${name}.png`) });
}

/* A plain studio draft: the onboarding gate, skipped. */
await page.goto(`${baseUrl}/start?brand=starbucks`, { waitUntil: "domcontentloaded" });
await page.waitForURL(/\/studio\?doc=/, { timeout: 120_000 });
await page.getByTestId("draft-frames-canvas").waitFor({ timeout: 90_000 });
await page.waitForTimeout(3000);
const notNow = page.getByRole("button", { name: "Not now" });
if (await notNow.isVisible().catch(() => false)) {
  await notNow.click();
}
await shot("studio-ready");

/* 1. One real chat turn. */
const composer = page.getByRole("textbox", { name: "Chat message" });
await composer.fill("Make the hero headline warmer and a little shorter.");
await shot("chat-typed");
await page.getByTestId("chat-composer-send").click();
const turnStartedAt = Date.now();
await page.waitForTimeout(5000);
await shot("chat-streaming");
/* Wait for the turn to settle: send button back to idle. */
await page
  .getByRole("button", { name: "Send message" })
  .waitFor({ timeout: 120_000 })
  .catch(() => log.push({ kind: "note", text: "chat turn did not settle in 120s" }));
log.push({ kind: "timing", text: `chat turn settled after ${Date.now() - turnStartedAt}ms` });
await page.waitForTimeout(2000);
await shot("chat-settled");

/* 2-4. Agent checks, one at a time, from the facepile hover card. */
async function enableOnly(slugs) {
  await page.evaluate((list) => {
    localStorage.setItem("flock_enabled_agents", JSON.stringify(list));
    window.dispatchEvent(new StorageEvent("storage", { key: "flock_enabled_agents" }));
  }, slugs);
  await page.reload();
  await page.getByTestId("draft-frames-canvas").waitFor({ timeout: 90_000 });
  await page.waitForTimeout(3000);
  const promptNotNow = page.getByRole("button", { name: "Not now" });
  if (await promptNotNow.isVisible().catch(() => false)) {
    await promptNotNow.click();
  }
}

async function checkNow(slug, label) {
  await enableOnly([slug]);
  const avatar = page.locator(`[data-presence-user*="${slug}"]`).first();
  await avatar.waitFor({ timeout: 30_000 });
  await avatar.hover();
  await page.getByTestId("persona-hover-card").waitFor({ timeout: 10_000 });
  await page.getByTestId("persona-check-now").click();
  const startedAt = Date.now();
  await page.waitForTimeout(4000);
  await shot(`${label}-running`);
  await page
    .locator(`[data-presence-user*="${slug}"] [data-testid="persona-status-dot"][data-status="idle"]`)
    .waitFor({ timeout: 120_000 })
    .catch(() => log.push({ kind: "note", text: `${label} did not return to idle in 120s` }));
  log.push({ kind: "timing", text: `${label} check settled after ${Date.now() - startedAt}ms` });
  await page.waitForTimeout(3000);
  await shot(`${label}-settled`);
}

await checkNow("builtin/tone-police", "tone-police");
await checkNow("builtin/styling-recommender", "styling-recommender");

/* A custom agent, created through the editor. */
await page.getByTestId("agent-collaborators-button").click();
await page.getByRole("menuitem", { name: "Choose agents" }).click();
await page.getByTestId("persona-create-button").click();
await page.getByTestId("persona-form-name-new").fill("Link Checker");
await page.getByTestId("persona-form-intro-new").fill(
  "You are the Link Checker. Your single job is making sure every link and button in the email has clear, specific text.",
);
await page.getByTestId("persona-form-section-new-0").fill(
  "- Buttons or links that say 'click here' or 'learn more' with no context.\n- Buttons whose label does not say where they go.",
);
await page.getByTestId("persona-form-section-new-1").fill(
  "Quote the vague label and propose a specific one. At most two findings per pass.",
);
await shot("custom-agent-form");
await page.getByTestId("persona-create-save").click();
await page.waitForTimeout(2000);
await page.keyboard.press("Escape");
const customSlug = await page.evaluate(() =>
  JSON.parse(localStorage.getItem("flock_enabled_agents") ?? "[]").find((slug) => slug.startsWith("user/")),
);
log.push({ kind: "note", text: `custom agent slug: ${customSlug}` });
if (customSlug !== undefined) {
  await checkNow(customSlug, "custom-agent");
}

/* Findings as they land in the chat panel's suggestions tray. */
await enableOnly([]);
await shot("suggestions-after-checks");

writeFileSync(path.join(outDir, "probe-log.json"), JSON.stringify(log, null, 2));
await browser.close();
console.log(`log entries: ${log.length}`);

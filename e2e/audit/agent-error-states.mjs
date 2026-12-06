/*
  Agent chat ERROR states, forced by intercepting the routes on the keyless
  capture server (zero model calls): rate limit, server error and network
  drop for a chat turn, and a failed persona check.
*/
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [baseUrl = "http://localhost:3120", outDir = "docs/audit/2026-12-05/agent-chat"] =
  process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();

async function openPage(enabledAgents) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript((agents) => {
    localStorage.setItem("flock:tour-progress", JSON.stringify({ status: "dismissed", resumeStopId: null }));
    localStorage.setItem("flock:panel-preferences", JSON.stringify({ isChatPanelExpanded: true, isRightRailExpanded: true }));
    localStorage.setItem("flock_enabled_agents", JSON.stringify(agents));
  }, enabledAgents);
  const page = await context.newPage();
  await page.goto(`${baseUrl}/start?brand=allbirds`, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/studio\?doc=/, { timeout: 120_000 });
  await page.getByTestId("draft-frames-canvas").waitFor({ timeout: 90_000 });
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: "Not now" }).click({ timeout: 3000 }).catch(() => {});
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  return { context, page };
}

const chatCases = [
  ["chat-error-rate-limit", (route) => route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "rate_limited", message: "Too many requests" }) })],
  ["chat-error-server", (route) => route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" })],
  ["chat-error-network", (route) => route.abort("failed")],
];
for (const [name, handler] of chatCases) {
  const { context, page } = await openPage([]);
  await page.route(/\/api\/chat/, handler);
  await page.getByRole("textbox", { name: "Chat message" }).fill("Make the hero headline warmer.");
  await page.getByTestId("chat-composer-send").click();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log("shot", name);
  await context.close();
}

{
  const { context, page } = await openPage(["builtin/tone-police"]);
  await page.route(/\/api\/personas/, (route) =>
    route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ isOk: false, error: "model_error" }) }),
  );
  const avatar = page.locator('[data-presence-user*="builtin/tone-police"]').first();
  await avatar.hover({ timeout: 30_000 });
  await page.getByTestId("persona-check-now").click({ timeout: 10_000 });
  await page.waitForTimeout(5000);
  await page.screenshot({ path: path.join(outDir, "persona-error-server.png") });
  await avatar.hover();
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(outDir, "persona-error-hover-card.png") });
  console.log("shot persona errors");
  await context.close();
}
await browser.close();

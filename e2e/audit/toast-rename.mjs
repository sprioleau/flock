/*
  Plates 30 and 31: the test-send toasts and the optimistic draft rename.

  Usage:
    node e2e/audit/toast-rename.mjs <label>
  The send route is mocked here, so no email goes out.
  Output: ~/dev/sprioleau.dev/.flock-audit-round2/final/3x-*-<label>.png
*/
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const label = process.argv[2] ?? "probe";
const STATE_DIR = path.resolve("docs/audit/2026-12-05/.state");
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const OUT_DIR = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/final");
const out = (name) => path.join(OUT_DIR, `${name}-${label}.png`);

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  storageState: path.join(STATE_DIR, "anon.json"),
});
await context.addInitScript(({ canvasId, sessionId }) => {
  const entries = {
    theme: "dark",
    "flock:tour-progress": JSON.stringify({ status: "dismissed", resumeStopId: null }),
    [`flock:agent-review-prompt:${canvasId}`]: "no",
    [`flock:brand-onboarding-dismissed:${sessionId}`]: "1",
    flock_enabled_agents: "[]",
  };
  try {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
  } catch {
    /* Sandboxed preview iframes have no storage. */
  }
}, { canvasId: BOOT.anonCanvasId, sessionId: BOOT.anonSessionId });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
let sendReply = { status: 200, body: { messageId: "mock", to: ["pat@example.com"] } };
await page.route("**/api/send-test-email", (route) =>
  route.fulfill({ status: sendReply.status, contentType: "application/json", body: JSON.stringify(sendReply.body) }),
);
await page.goto(`http://localhost:3120/studio?doc=${BOOT.anonDocumentId}`, { waitUntil: "domcontentloaded" });
await page.getByTestId("draft-frame").first().waitFor({ timeout: 120_000 });
await page.waitForTimeout(4000);
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });

/* Rename: instant name, then the saved checkmark. */
const label0 = page.locator('[data-testid="draft-frame"][data-active="true"] [data-testid="draft-frame-label"]').first();
const oldName = await label0.innerText();
await label0.dblclick();
const input = page.getByTestId("draft-frame-rename");
await input.fill(oldName === "Hero launch" ? "Hero launch v2" : "Hero launch");
await input.press("Enter");
const shownAt = Date.now();
const nameNow = await label0.innerText();
const headerBox = async () => {
  const b = await page.locator('[data-testid="draft-frame"][data-active="true"]').first().boundingBox();
  return { x: b.x, y: b.y - 8, width: Math.min(b.width, 520), height: 80 };
};
await page.screenshot({ path: out("31-rename-instant"), clip: await headerBox() });
await page.getByTestId("rename-saved").first().waitFor({ timeout: 5000 });
console.log("rename:", JSON.stringify({ nameNow, checkAfterMs: Date.now() - shownAt }));
await page.waitForTimeout(250);
await page.screenshot({ path: out("31-rename-saved"), clip: await headerBox() });
await page.waitForTimeout(900);
await page.screenshot({ path: out("31-rename-fading"), clip: await headerBox() });
await page.waitForTimeout(1200);
console.log("check gone:", (await page.getByTestId("rename-saved").count()) === 0);

/* Send: success toast, then error toast. */
await page.getByRole("button", { name: "Send a test email" }).first().click();
await page.getByTestId("send-test-email-subject").fill("Hero launch");
await page.getByTestId("send-test-email-recipient-0").fill("pat@example.com");
await page.getByRole("button", { name: "Send test" }).click();
await page.getByText("Test email sent").waitFor({ timeout: 5000 });
await page.waitForTimeout(400);
await page.screenshot({ path: out("30-toast-success") });
await page.waitForTimeout(4500);
sendReply = { status: 502, body: { error: "send_failed", message: "The email service rejected the message. Try again in a minute." } };
await page.getByRole("button", { name: "Send test" }).click();
await page.getByText("Test email not sent").waitFor({ timeout: 5000 });
await page.waitForTimeout(400);
await page.screenshot({ path: out("30-toast-error") });
const review = await page.locator("text=/thing(s)? to know before you send/").first().innerText().catch(() => null);
console.log("review line:", review);
console.log("errors:", errors.length ? errors : "none");
await browser.close();

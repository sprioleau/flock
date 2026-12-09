/*
  Item 27 capture: agent suggestions as pins plus a toolbar inbox.

  Usage:
    node e2e/audit/suggestions.mjs <before|after>
  Output:
    ~/dev/sprioleau.dev/.flock-audit-round2/final/27-*.png

  Findings are recorded straight into the local Convex backend (agents
  stay disabled so no model is called), then dismissed again at the end.
*/
import { mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

const phase = process.argv[2];
if (phase !== "before" && phase !== "after") {
  throw new Error("usage: suggestions.mjs <before|after>");
}
const BASE_URL = "http://localhost:3120";
const STATE_DIR = path.resolve("docs/audit/2026-12-05/.state");
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const OUT_DIR = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/final");
const SCRATCH = "/private/tmp/claude-502/s/748709750377/scratchpad";
mkdirSync(OUT_DIR, { recursive: true });

const PATTERN_PREFIX = "inbox-capture-";
const AGENTS = {
  qa: { slug: "builtin/qa-reviewer", name: "QA Reviewer", color: "#9333ea" },
  tone: { slug: "builtin/tone-police", name: "Tone Police", color: "#e11d48" },
  styling: { slug: "builtin/styling-recommender", name: "Styling Recommender", color: "#0f766e" },
};
const documentId = BOOT.anonDocumentId;
const convex = new ConvexHttpClient(process.env.AUDIT_CONVEX_URL ?? "http://127.0.0.1:3212");

async function recordFinding({ agent, blockId, title, description, ops = [] }) {
  await convex.mutation(anyApi.personaFindings.recordFindings, {
    documentId,
    findings: [
      {
        personaSlug: agent.slug,
        personaName: agent.name,
        personaColor: agent.color,
        patternKey: `${PATTERN_PREFIX}${agent.slug}-${Date.now()}-${Math.random()}`,
        title,
        description,
        targetBlockNames: ["a block"],
        targetBlockIds: [blockId],
        ops,
        targetSnapshots: {},
      },
    ],
  });
}

async function resetFindings() {
  const rows = await convex.query(anyApi.personaFindings.listOpenFindings, { documentId });
  for (const row of rows) {
    await convex.mutation(anyApi.personaFindings.dismissFinding, { findingId: row.findingId });
  }
}

async function hidePortal(page) {
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
}

async function shot(page, name) {
  await hidePortal(page);
  await page.screenshot({ path: path.join(OUT_DIR, `27-${name}-${phase}.png`) });
}

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  storageState: path.join(STATE_DIR, "anon.json"),
});
await context.addInitScript(
  ({ canvasId, sessionId }) => {
    const entries = {
      theme: "light",
      "flock:tour-progress": JSON.stringify({ status: "dismissed", resumeStopId: null }),
      [`flock:agent-review-prompt:${canvasId}`]: "no",
      [`flock:brand-onboarding-dismissed:${sessionId}`]: "1",
      flock_enabled_agents: "[]",
      "flock:panel-preferences": JSON.stringify({ isChatPanelExpanded: true, isRightRailExpanded: true }),
    };
    for (const [key, value] of Object.entries(entries)) {
      localStorage.setItem(key, value);
    }
  },
  { canvasId: BOOT.anonCanvasId, sessionId: BOOT.anonSessionId },
);
const page = await context.newPage();
const consoleErrors = [];
page.on("pageerror", (error) => consoleErrors.push(String(error)));

try {
  await resetFindings();
  await page.goto(`${BASE_URL}/studio?doc=${documentId}`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("draft-frame").first().waitFor({ timeout: 120_000 });
  await page.waitForFunction(
    () => Object.keys(window.__flockEditorStore?.getState().doc ?? {}).length > 0,
    undefined,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(2500);

  const blockIds = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="draft-frame"][data-active="true"]');
    const ids = [...(frame?.querySelectorAll("[data-block-id]") ?? [])]
      .filter((element) => element.getBoundingClientRect().height > 20)
      .map((element) => element.getAttribute("data-block-id"));
    return [...new Set(ids)];
  });
  if (blockIds.length < 3) {
    throw new Error(`only ${blockIds.length} blocks on the canvas`);
  }
  const headingId = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="draft-frame"][data-active="true"]');
    const matches = [...(frame?.querySelectorAll("[data-block-id]") ?? [])].filter((element) =>
      element.textContent?.includes("what they really"),
    );
    return matches.at(-1)?.getAttribute("data-block-id") ?? null;
  }) ?? blockIds[1];
  const buttonId = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="draft-frame"][data-active="true"]');
    const matches = [...(frame?.querySelectorAll("[data-block-id]") ?? [])].filter((element) =>
      element.textContent?.includes("Discover the collection"),
    );
    return matches.at(-1)?.getAttribute("data-block-id") ?? null;
  }) ?? blockIds[2];

  await recordFinding({
    agent: AGENTS.tone,
    blockId: headingId,
    title: "Warm up the headline",
    description: "It reads like a notice. Lead with what the reader gets.",
  });
  await recordFinding({
    agent: AGENTS.qa,
    blockId: headingId,
    title: "Headline runs long on mobile",
    description: "It wraps to four lines at 375px.",
  });
  await recordFinding({
    agent: AGENTS.styling,
    blockId: buttonId,
    title: "Give the button more room",
    description: "Add padding so the tap target is at least 44px tall.",
    ops: [{ name: "updateBlockProperties", blockId: buttonId, properties: {} }],
  });
  /* Past the dwell gate, so every card is revealed. */
  await page.waitForTimeout(6000);
  await shot(page, "overview");

  if (phase === "after") {
    await page.getByRole("button", { name: /Suggestions inbox/ }).click();
    await page.getByTestId("suggestion-inbox-popover").waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    await shot(page, "inbox");
    await page.keyboard.press("Escape");

    const pin = page.getByTestId("suggestion-pin").first();
    await pin.click();
    await page.getByTestId("suggestion-pin-popover").waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    await shot(page, "pin");
    await page.keyboard.press("Escape");

    /* A fresh arrival: catch the hand-off in flight. */
    await recordFinding({
      agent: AGENTS.qa,
      blockId: buttonId,
      title: "Button link is a placeholder",
      description: "It still points to example.com.",
    });
    await page.getByTestId("suggestion-handoff-pointer").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(350);
    await shot(page, "handoff");
    await page.waitForTimeout(2000);
    const label = await page.getByRole("button", { name: /Suggestions inbox/ }).getAttribute("aria-label");
    console.log("inbox label after hand-off:", label);

    /* Apply and dismiss leave both places. */
    await page.getByRole("button", { name: /Suggestions inbox/ }).click();
    await page.getByTestId("suggestion-inbox-popover").getByRole("button", { name: "Apply" }).first().click();
    await page.waitForTimeout(800);
    const afterApplyLabel = await page.getByRole("button", { name: /Suggestions inbox/ }).getAttribute("aria-label");
    console.log("after apply:", afterApplyLabel);
    await page.getByRole("button", { name: /Suggestions inbox/ }).click();
    await page.getByTestId("suggestion-inbox-popover").getByRole("button", { name: /^Dismiss/ }).first().click();
    await page.waitForTimeout(800);
    const finalLabel = await page.getByRole("button", { name: /Suggestions inbox/ }).getAttribute("aria-label");
    const pinCount = await page.getByTestId("suggestion-pin").count();
    console.log("after apply + dismiss:", finalLabel, "pins:", pinCount);
  }
} catch (error) {
  await page.screenshot({ path: path.join(SCRATCH, `27-fail-${phase}.png`) }).catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  console.log("page errors:", consoleErrors.length ? consoleErrors : "none");
  await resetFindings().catch(() => {});
  await browser.close();
}

/*
  Agent presence restyle capture: three agents active at once on a real
  studio canvas, shot at 1440x900 and 1024x768.

  No model calls. The agents are driven through the same public presence
  mutations the persona runner uses (personas.setPersonaStatus and
  personaFindings.recordFindings) against the local Convex backend:
  - QA Reviewer with a fresh finding on the first button,
  - Tone Police thinking (parks on the first block),
  - Styling Recommender with a fresh finding on that same first block, so
    two pills cluster there and the stacking rule shows; shot once while it
    is suggesting (dwell beat) and once when it is done (select beat).
  The finding is dismissed and every agent set back to idle at the end.

  Usage: node e2e/audit/presence-restyle.mjs [baseUrl] [outDir]
*/
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

const [
  baseUrl = "http://localhost:3120",
  outDir = "/private/tmp/claude-502/s/143181051991/scratchpad/shots/presence",
] = process.argv.slice(2);
const CONVEX_URL = process.env.AUDIT_CONVEX_URL ?? "http://127.0.0.1:3212";
const STATE_DIR = path.resolve("docs/audit/2026-12-05/.state");
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const DOCUMENT_ID = BOOT.anonDocumentId;
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
];
const AGENTS = {
  qa: { slug: "builtin/qa-reviewer", name: "QA Reviewer", color: "#d97706" },
  tone: { slug: "builtin/tone-police", name: "Tone Police", color: "#e11d48" },
  styling: { slug: "builtin/styling-recommender", name: "Styling Recommender", color: "#0d9488" },
};
mkdirSync(outDir, { recursive: true });

const convex = new ConvexHttpClient(CONVEX_URL);

async function setStatus(agent, status) {
  await convex.mutation(anyApi.personas.setPersonaStatus, {
    documentId: DOCUMENT_ID,
    slug: agent.slug,
    status,
  });
}

async function recordFinding({ agent, blockId, patternKey, title }) {
  await convex.mutation(anyApi.personaFindings.recordFindings, {
    documentId: DOCUMENT_ID,
    findings: [
      {
        personaSlug: agent.slug,
        personaName: agent.name,
        personaColor: agent.color,
        patternKey,
        title,
        description: "Presence capture finding (no model call).",
        targetBlockNames: ["the first block"],
        targetBlockIds: [blockId],
        ops: [],
        targetSnapshots: {},
      },
    ],
  });
}

async function dismissCaptureFindings() {
  const rows = await convex.query(anyApi.personaFindings.listOpenFindings, { documentId: DOCUMENT_ID });
  for (const row of rows) {
    if (row.patternKey.startsWith("presence-capture-")) {
      await convex.mutation(anyApi.personaFindings.dismissFinding, { findingId: row.findingId });
    }
  }
}

async function resetAgents() {
  await dismissCaptureFindings();
  for (const agent of Object.values(AGENTS)) {
    await setStatus(agent, "idle");
  }
}

async function openStudio({ browser, viewport, reducedMotion = "no-preference" }) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    reducedMotion,
    storageState: path.join(STATE_DIR, "anon.json"),
  });
  const page = await context.newPage();
  await page.addInitScript(
    ({ canvasId, sessionId, slugs }) => {
      localStorage.setItem("flock:tour-progress", JSON.stringify({ status: "dismissed", resumeStopId: null }));
      localStorage.setItem(`flock:agent-review-prompt:${canvasId}`, "no");
      localStorage.setItem(`flock:brand-onboarding-dismissed:${sessionId}`, "1");
      localStorage.setItem("flock_enabled_agents", JSON.stringify(slugs));
    },
    {
      canvasId: BOOT.anonCanvasId,
      sessionId: BOOT.anonSessionId,
      slugs: Object.values(AGENTS).map((agent) => agent.slug),
    },
  );
  await page.goto(`${baseUrl}/studio?doc=${DOCUMENT_ID}`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("persona-cursor-overlay").first().waitFor({ state: "attached", timeout: 90_000 });
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(2500);
  return { context, page };
}

const browser = await chromium.launch();
try {
  for (const viewport of VIEWPORTS) {
    await resetAgents();
    const { context, page } = await openStudio({ browser, viewport });

    /*
      The first block on the canvas (where Tone Police parks, so two agents
      cluster there) and the first button.
    */
    const { firstBlockId, buttonBlockId } = await page.evaluate(() => {
      const overlay = document.querySelector('[data-testid="persona-cursor-overlay"]');
      const canvas = overlay?.parentElement;
      return {
        firstBlockId: canvas?.querySelector("[data-block-id]")?.getAttribute("data-block-id") ?? null,
        buttonBlockId: canvas?.querySelector("[data-block-id^='btn_']")?.getAttribute("data-block-id") ?? null,
      };
    });
    if (firstBlockId === null || buttonBlockId === null) {
      throw new Error("no blocks on the canvas");
    }

    await setStatus(AGENTS.tone, "thinking");
    await recordFinding({
      agent: AGENTS.styling,
      blockId: firstBlockId,
      patternKey: `presence-capture-styling-${viewport.width}-${Date.now()}`,
      title: "Match the heading styles",
    });
    await recordFinding({
      agent: AGENTS.qa,
      blockId: buttonBlockId,
      patternKey: `presence-capture-qa-${viewport.width}-${Date.now()}`,
      title: "Fix the button link",
    });

    const tag = `${viewport.width}x${viewport.height}`;
    /* Dwell beat (suggesting): inside FINDING_DWELL_MS after the finding lands. */
    await page.waitForTimeout(1700);
    await page.screenshot({ path: path.join(outDir, `suggesting@${tag}.png`) });
    /* Select beat (done): after the dwell, before the 8s window closes. */
    await page.waitForTimeout(2400);
    await page.screenshot({ path: path.join(outDir, `done@${tag}.png`) });
    const pills = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="agent-presence-pill"]')].map((pill) => {
        const rect = pill.getBoundingClientRect();
        return {
          text: pill.textContent,
          box: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)],
        };
      }),
    );
    console.log(tag, JSON.stringify(pills));
    await context.close();
  }

  /* Reading: QA Reviewer walks the blocks with a live status. */
  await resetAgents();
  {
    const { context, page } = await openStudio({ browser, viewport: VIEWPORTS[0] });
    await setStatus(AGENTS.qa, "reading");
    await setStatus(AGENTS.tone, "reading");
    /* The walk is random: keep sampling until a reading pill is on screen. */
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await page.waitForTimeout(900);
      const isPillOnScreen = await page.evaluate(() =>
        [...document.querySelectorAll('[data-activity="reading"] [data-testid="agent-presence-pill"]')].some(
          (pill) => {
            const rect = pill.getBoundingClientRect();
            return rect.top > 80 && rect.bottom < window.innerHeight - 120;
          },
        ),
      );
      if (isPillOnScreen) {
        await page.waitForTimeout(1300);
        break;
      }
    }
    await page.screenshot({ path: path.join(outDir, "reading@1440x900.png") });
    await context.close();
  }

  /* Reduced motion: the pulse dot stops and nothing glides. */
  await resetAgents();
  const { context, page } = await openStudio({ browser, viewport: VIEWPORTS[0], reducedMotion: "reduce" });
  await setStatus(AGENTS.tone, "thinking");
  await page.getByTestId("agent-presence-pill").first().waitFor({ timeout: 20_000 });
  const reducedMotion = await page.evaluate(() => {
    const cursor = document.querySelector('[data-testid="persona-cursor"][data-activity="thinking"]');
    const dot = document.querySelector(".flock-agent-pill__dot");
    return {
      cursorTransition: cursor ? getComputedStyle(cursor).transitionProperty : null,
      dotAnimation: dot ? getComputedStyle(dot).animationName : null,
    };
  });
  console.log("reduced motion", JSON.stringify(reducedMotion));
  await context.close();
} finally {
  await resetAgents();
  await browser.close();
}

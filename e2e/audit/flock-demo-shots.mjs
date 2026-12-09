/*
  Product shots for the Flock starter emails, taken from the real studio.

  Stages (run from apps/web so @playwright/test and convex resolve):
    node ../../e2e/audit/flock-demo-shots.mjs boot     fresh anonymous visitor, new canvas
    (seed the Flock brand kit: src/_seed-flock-kit, a throwaway vitest file)
    node ../../e2e/audit/flock-demo-shots.mjs library  uploads the shots to the library
    node ../../e2e/audit/flock-demo-shots.mjs capture [state...]
    node ../../e2e/audit/flock-demo-shots.mjs record [shot...]
    node ../../e2e/audit/flock-demo-shots.mjs compose [shot...]

  `capture` drives the studio (light theme) into each state and takes 2x
  screenshots of the exact UI each still shows. `record` screencasts the
  real app at 2x while it moves (agent cursors, the inbox hand-off, the
  toolbar, a stubbed Run flow). `compose` lays the captures on one
  gradient card per email (style notes: ~/dev/sprioleau.dev/
  .flock-audit-round2/v2/style-notes.md) and writes the 2x JPEGs, and for
  the recordings crops, scales and overlays the video on the same still
  frame with ffmpeg into looping GIFs, all into public/flock-demo. Agent
  presence is driven through the public mutations the persona runner uses
  and the flow run is stubbed, so no model is called.
*/
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

const [stage, ...only] = process.argv.slice(2);
const ROOT = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/flock-demo");
const STATES = path.join(ROOT, "states");
mkdirSync(STATES, { recursive: true });
const PUBLIC = path.resolve("public");
const SHOTS_OUT = path.join(PUBLIC, "flock-demo");
const META_FILE = path.join(ROOT, "meta.json");
const STORAGE_FILE = path.join(ROOT, "fresh.json");
const APP = "http://localhost:3120";
const convex = new ConvexHttpClient("http://127.0.0.1:3212");
const AGENTS = ["builtin/tone-police", "builtin/qa-reviewer", "builtin/styling-recommender"];
const FINDING_PREFIX = "flock-demo-shot-";
const DPR = 2;

function readMeta() {
  return existsSync(META_FILE) ? JSON.parse(readFileSync(META_FILE, "utf8")) : {};
}

async function routeAssets(context) {
  await context.route("https://flockto.email/flock-demo/**", (route) => {
    const file = new URL(route.request().url()).pathname;
    /*
      A shot that has not been composed yet is a 404, as it would be live.
    */
    if (!existsSync(path.join(PUBLIC, file))) {
      route.fulfill({ status: 404 });
      return;
    }
    route.fulfill({
      body: readFileSync(path.join(PUBLIC, file)),
      contentType: { png: "image/png", gif: "image/gif" }[file.split(".").pop()] ?? "image/jpeg",
    });
  });
}

async function hideChrome(page) {
  await page
    .addStyleTag({ content: "nextjs-portal,[data-testid=claim-canvas-cta]{display:none!important}" })
    .catch(() => {});
}

async function newContext(browser, { isChatOpen = false, isRailOpen = true } = {}, viewport = { width: 1440, height: 900 }) {
  const meta = readMeta();
  const context = await browser.newContext({
    viewport,
    colorScheme: "light",
    deviceScaleFactor: DPR,
    storageState: STORAGE_FILE,
  });
  await context.addInitScript(
    ({ canvasId, sessionId, agents, panels }) => {
      const entries = {
        /*
          Every product shot is of the light theme.
        */
        theme: "light",
        "flock:tour-progress": JSON.stringify({ status: "dismissed", resumeStopId: null }),
        [`flock:agent-review-prompt:${canvasId}`]: "no",
        [`flock:brand-onboarding-dismissed:${sessionId}`]: "1",
        flock_enabled_agents: JSON.stringify(agents),
        "flock:panel-preferences": JSON.stringify(panels),
      };
      try {
        for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
      } catch {
        /* Sandboxed preview iframes have no storage. */
      }
    },
    {
      canvasId: meta.canvasId,
      sessionId: meta.sessionId,
      agents: AGENTS,
      panels: { isChatPanelExpanded: isChatOpen, isRightRailExpanded: isRailOpen },
    },
  );
  await routeAssets(context);
  /*
    No agent runs: the only suggestions are the ones a shot stages.
  */
  await context.route("**/api/personas**", (route) => route.abort());
  await context.route("**/api/send-test-email", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ messageId: "mock", to: ["you@yourcompany.com"] }),
    }),
  );
  return context;
}

async function openStudio(page, documentId) {
  await page.goto(`${APP}/studio?doc=${documentId}`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("draft-frame").first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(4000);
  await hideChrome(page);
}

function activeFrame(page) {
  return page.locator('[data-testid="draft-frame"][data-active="true"]').first();
}

async function zoomToFit(page) {
  await page.mouse.click(700, 470, { button: "right" });
  await page.getByRole("menuitem", { name: /Zoom to fit/ }).click().catch(() => {});
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1200);
}

async function clearFindings(documentId) {
  const rows = await convex.query(anyApi.personaFindings.listOpenFindings, { documentId });
  for (const row of rows) {
    if (row.patternKey.startsWith(FINDING_PREFIX)) {
      await convex.mutation(anyApi.personaFindings.dismissFinding, { findingId: row.findingId });
    }
  }
  for (const slug of AGENTS) {
    await convex.mutation(anyApi.personas.setPersonaStatus, { documentId, slug, status: "idle" }).catch(() => {});
  }
}

async function recordFinding(documentId, { slug, name, color, blockId, title, description }) {
  await convex.mutation(anyApi.personaFindings.recordFindings, {
    documentId,
    findings: [
      {
        personaSlug: slug,
        personaName: name,
        personaColor: color,
        patternKey: `${FINDING_PREFIX}${slug}-${Date.now()}`,
        title,
        description,
        targetBlockNames: ["the block"],
        targetBlockIds: [blockId],
        ops: [],
        targetSnapshots: {},
      },
    ],
  });
}

/*
  ---------------------------------------------------------------------------
  boot: a brand new anonymous visitor opening the studio, which is the real
  new-canvas path, so the canvas holds the three Flock starter drafts.
  ---------------------------------------------------------------------------
*/
async function boot(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await routeAssets(context);
  /*
    The headless browser's own anonymous sign-in is refused locally (403),
    while the same request from the context's API client is not, so sign
    in first and let the page pick up the session cookie.
  */
  const signIn = await context.request.post(`${APP}/api/auth/sign-in/anonymous`, {
    headers: { "Content-Type": "application/json", Origin: APP },
    data: {},
  });
  console.log("anonymous sign-in", signIn.status());
  const page = await context.newPage();
  await page.goto(`${APP}/studio`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("draft-frame").first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  const documentId = new URL(page.url()).searchParams.get("doc");
  const sessionId = await page.evaluate(() => localStorage.getItem("flock_session_id"));
  let jwt;
  for (let attempt = 0; attempt < 30 && !jwt; attempt += 1) {
    jwt = (await context.cookies()).find((cookie) => cookie.name === "flock_auth.convex_jwt")?.value;
    if (!jwt) await page.waitForTimeout(1000);
  }
  const document = await convex.query(anyApi.documents.getDocument, { documentId }).catch(() => null);
  const drafts = await page.getByTestId("draft-frame").count();
  await context.storageState({ path: STORAGE_FILE });
  const meta = { documentId, sessionId, canvasId: document?.canvasId, drafts };
  writeFileSync(META_FILE, JSON.stringify(meta, null, 2));
  writeFileSync(path.join(ROOT, "auth.json"), JSON.stringify({ jwt: decodeURIComponent(jwt ?? ""), sid: sessionId }));
  console.log(JSON.stringify(meta));
  await context.close();
}

/*
  ---------------------------------------------------------------------------
  library: upload the composed shots through the real upload control.
  ---------------------------------------------------------------------------
*/
async function library(browser) {
  const { documentId } = readMeta();
  const context = await newContext(browser);
  const page = await context.newPage();
  await openStudio(page, documentId);
  await page.getByTestId("theme-menu-trigger").click();
  await page.getByTestId("brand-menu-library").click();
  /*
    Uploaded under the names a marketer would give them, since the library
    shows file names.
  */
  const files = {
    "spring-launch-hero.jpg": "hero-canvas.jpg",
    "product-tour.jpg": "feature-drafts.jpg",
    "brand-refresh.jpg": "feature-brand-node.jpg",
    "editor-closeup.jpg": "feature-flow-recipe.jpg",
    "blocks-panel.jpg": "feature-blocks.jpg",
    "chat-preview.jpg": "feature-chat.jpg",
  };
  await page.getByTestId("library-upload-file-input").setInputFiles(
    Object.entries(files).map(([name, file]) => ({
      name,
      mimeType: "image/jpeg",
      buffer: readFileSync(path.join(SHOTS_OUT, file)),
    })),
  );
  await page.waitForTimeout(8000);
  console.log("uploaded", Object.keys(files).length);
  await context.close();
}

/*
  ---------------------------------------------------------------------------
  capture: drive the studio (or a flow) into a state, then take an element
  screenshot of each exact DOM node a shot shows. Every state returns
  { shots: { name: locator }, extra }; the PNG of each shot lands in
  states/<name>.png and its CSS size, plus any extra measurements, in
  boxes.json for compose.
  ---------------------------------------------------------------------------
*/
async function setCanvasZoom(page, percent) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const label = await page.getByTestId("canvas-zoom-indicator").first().textContent();
    const current = Number.parseInt(label ?? "0", 10);
    if (current === percent) break;
    await page.getByTestId(current < percent ? "canvas-zoom-in" : "canvas-zoom-out").first().click();
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(700);
}

function emailCanvas(page) {
  return activeFrame(page).getByTestId("editor-canvas");
}

async function scrollFrameToTop(page) {
  await activeFrame(page).getByTestId("draft-frame-label").scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
}

/*
  A small flow for the shots: the Campaign copy kit recipe, opened the way
  a person would (Try on /flows), trimmed to its subject line branch (a
  brief and the brand kit feeding one Prompt step and its Output) and laid
  out left to right. A finished run is recorded on the Prompt step so the
  canvas shows results instead of "None yet". No model is called.
*/
const FLOW_SUBJECT_LINES = [
  "Your winter jacket is 20% off",
  "Cold snap? Every jacket is 20% off",
  "20% off jackets ends Sunday",
  "Warm up for less this weekend",
  "Last call on 20% off jackets",
];
/*
  The lines the recorded re-run writes over the first set.
*/
const FLOW_RERUN_LINES = [
  "Jackets are 20% off until Sunday",
  "Stay warm for less with 20% off",
  "20% off every jacket this week",
  "Your next jacket costs 20% less",
  "Final days for 20% off jackets",
];
/*
  Three columns with room for the wires and nothing overlapping: the brief
  over the brand kit, the step, then its Output.
*/
const FLOW_LAYOUT = {
  brief: { x: 0, y: 0 },
  brand: { x: 0, y: 250 },
  subjects: { x: 340, y: 0 },
  "subjects-out": { x: 690, y: 0 },
};

async function dispatchFlow(flowId, name, input) {
  const result = await convex.mutation(anyApi.flows.dispatch, { flowId, name, input });
  if (!result.isOk) throw new Error(`${name}: ${result.message}`);
}

/*
  A new copy of the recipe, trimmed and laid out, with no run yet.
*/
async function createSubjectLinesFlow(page) {
  await page.goto(`${APP}/flows`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Try Campaign copy kit" }).click({ timeout: 60_000 });
  await page.waitForURL(/\/flows\/[a-z0-9]+$/, { timeout: 60_000 });
  const flowId = page.url().split("/").pop();
  await dispatchFlow(flowId, "removeNodes", { ids: ["previews", "previews-out", "body", "body-out"] });
  await dispatchFlow(flowId, "moveNodes", {
    moves: Object.entries(FLOW_LAYOUT).map(([id, position]) => ({ id, position })),
  });
  await convex.mutation(anyApi.flows.renameFlow, { flowId, title: "Winter sale subject lines" });
  return flowId;
}

async function recordSubjectLines(flowId, lines = FLOW_SUBJECT_LINES) {
  await convex.mutation(anyApi.flows.recordRun, {
    flowId,
    nodeId: "subjects",
    status: "succeeded",
    resolvedPrompt: "",
    outputItems: lines.map((value) => ({ value })),
    modelId: "flock-demo",
    isMockRun: true,
    creditCost: 0,
  });
}

async function ensureFlow(page) {
  const meta = readMeta();
  if (meta.subjectLinesFlowId) return meta.subjectLinesFlowId;
  const flowId = await createSubjectLinesFlow(page);
  await recordSubjectLines(flowId);
  writeFileSync(META_FILE, JSON.stringify({ ...meta, subjectLinesFlowId: flowId }, null, 2));
  return flowId;
}

/*
  Drags the flow canvas from an empty spot so `locator` lands at `target`
  (page px).
*/
async function panFlowTo(page, locator, target) {
  const start = await locator.boundingBox();
  const delta = { x: target.x - start.x, y: target.y - start.y };
  const from = await page.evaluate(({ dx, dy }) => {
    for (let y = 120; y < window.innerHeight - 120; y += 40) {
      for (let x = 160; x < window.innerWidth - 160; x += 40) {
        const isPane = document.elementFromPoint(x, y)?.classList.contains("react-flow__pane");
        const landing = { x: x + dx, y: y + dy };
        const isLandingInside = landing.x > 0 && landing.y > 0 && landing.x < window.innerWidth && landing.y < window.innerHeight;
        if (isPane && isLandingInside) return { x, y };
      }
    }
    return null;
  }, { dx: delta.x, dy: delta.y });
  if (from === null) throw new Error("no empty spot to pan from");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + delta.x, from.y + delta.y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(600);
}

/*
  Selects the active draft's first button, which opens the Properties tab.
*/
async function selectButton(page) {
  await activeFrame(page).locator("[data-block-type=button]").first().click();
  await page.waitForTimeout(1200);
  await page.mouse.move(20, 880);
  await page.waitForTimeout(300);
}

/*
  The open right rail (Blocks or Properties), as a page clip from its top.
*/
async function railClip(page, height) {
  const rail = await box(page.getByTestId("right-rail-collapse").locator("xpath=ancestor::aside[1]"));
  return { x: rail.x, y: rail.y, width: rail.width, height };
}

/*
  The active draft and the studio canvas to its right, as a page clip.
*/
async function wideCanvasClip(page, height) {
  const canvas = await box(emailCanvas(page));
  return { x: canvas.x, y: canvas.y, width: 900, height };
}

const CAPTURES = {
  /*
    Email 1 hero: the Flows draft with its button selected and the
    Properties panel open beside it. Email 1 opens on Meet Flock, so its
    hero shows a different draft instead of echoing the copy above it.
  */
  hero: {
    panels: { isChatOpen: false, isRailOpen: true },
    draftIndex: 2,
    async run(page) {
      await setCanvasZoom(page, 100);
      await scrollFrameToTop(page);
      await selectButton(page);
      const panel = await snapClip(page, await railClip(page, 480), "hero-canvas.panel");
      /*
        The rail folds away for the canvas shot so the studio canvas runs
        on past the draft, which lets the card bleed off the frame.
      */
      await page.getByTestId("right-rail-collapse").click();
      await page.waitForTimeout(1200);
      await page.mouse.move(20, 880);
      return {
        shots: {
          "hero-canvas.canvas": await snapClip(page, await wideCanvasClip(page, 640), "hero-canvas.canvas"),
          "hero-canvas.panel": panel,
        },
      };
    },
  },
  blocks: {
    panels: { isChatOpen: false, isRailOpen: true },
    async run(page) {
      await page.getByTestId("right-rail-tab-blocks").click().catch(() => {});
      await page.waitForTimeout(600);
      return { shots: { "feature-blocks.panel": await snapClip(page, await railClip(page, 420), "feature-blocks.panel") } };
    },
  },
  overview: {
    panels: { isChatOpen: false, isRailOpen: false },
    /*
      A narrow canvas zoomed until the first two drafts fill it, so both
      headlines read at full email width.
    */
    viewport: { width: 1000, height: 720 },
    async run(page) {
      await setCanvasZoom(page, 60);
      await page.evaluate(() => {
        document.querySelector('[data-testid="draft-frame"]')?.scrollIntoView({ block: "start", inline: "start" });
      });
      await page.waitForTimeout(800);
      await hideChrome(page);
      return { shots: { "feature-drafts.canvas": page.getByTestId("draft-frames-canvas") } };
    },
  },
  chat: {
    panels: { isChatOpen: true, isRailOpen: false },
    async run(page, documentId) {
      await setCanvasZoom(page, 100);
      await scrollFrameToTop(page);
      await clearFindings(documentId);
      const shots = {};
      /*
        Selecting the headline attaches it to the chat, so the request
        reads as being about that block.
      */
      await activeFrame(page).locator("[data-block-type=text]").nth(2).click();
      await page.waitForTimeout(800);
      const composer = page.getByTestId("chat-composer").getByRole("textbox").first();
      await composer.click();
      await composer.fill("Make this headline warmer and a little shorter");
      await page.mouse.move(1000, 880);
      await page.waitForTimeout(600);
      shots["feature-chat.canvas"] = await snapClip(page, await wideCanvasClip(page, 560), "feature-chat.canvas");
      shots["feature-chat.panel"] = await snap(page.getByTestId("chat-composer"), "feature-chat.panel");
      return { shots };
    },
  },
  flow: {
    panels: { isChatOpen: false, isRailOpen: false },
    viewport: { width: 1640, height: 960 },
    isStudio: false,
    async run(page) {
      await page.goto(`${APP}/flows`, { waitUntil: "domcontentloaded" });
      const gallery = page.getByTestId("flow-recipe-hero-banner");
      await gallery.waitFor({ timeout: 60_000 });
      await hideChrome(page);
      /*
        A first visit plays the Flows intro, which moves the gallery, so
        scroll again once it has settled.
      */
      for (const delay of [2500, 1000]) {
        await page.waitForTimeout(delay);
        await gallery.evaluate((element) => element.scrollIntoView({ block: "center" }));
      }
      await page.waitForTimeout(800);
      const recipe = await box(gallery);
      const recipeShot = await snapClip(
        page,
        { x: recipe.x - 20, y: recipe.y - 20, width: 760, height: 460 },
        "feature-flow-recipe.gallery",
      );
      const flowId = await ensureFlow(page);
      await openFlow(page, flowId);
      const brand = await box(page.getByTestId("flow-node-brand"));
      return {
        shots: {
          "feature-flow-recipe.gallery": recipeShot,
          "feature-brand-node.canvas": await snapClip(
            page,
            { x: brand.x - 120, y: brand.y - 40, width: 640, height: 420 },
            "feature-brand-node.canvas",
          ),
        },
      };
    },
  },
};

async function openFlow(page, flowId) {
  await page.goto(`${APP}/flows/${flowId}`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("flow-node-subjects").waitFor({ timeout: 60_000 });
  await page.waitForTimeout(2500);
  await hideChrome(page);
  await page.getByRole("button", { name: "Fit to screen" }).click();
  await page.waitForTimeout(1000);
  const canvas = page.locator(".react-flow").first();
  const canvasBox = await canvas.boundingBox();
  await panFlowTo(page, page.getByTestId("flow-node-brief"), { x: canvasBox.x + 132, y: canvasBox.y + 92 });
  await page.mouse.move(canvasBox.x + canvasBox.width - 20, canvasBox.y + canvasBox.height / 2);
  await page.waitForTimeout(800);
  return canvasBox;
}

/*
  Shots taken mid-run (before the state changes again) are saved at once
  and passed on as already-written files.
*/
async function snap(locator, name, { shouldFreezeAnimations = true } = {}) {
  const file = path.join(STATES, `${name}.png`);
  await locator.first().screenshot({ path: file, ...(shouldFreezeAnimations ? { animations: "disabled" } : {}) });
  return { file };
}

async function snapClip(page, clip, name) {
  const file = path.join(STATES, `${name}.png`);
  await page.screenshot({ path: file, clip, animations: "disabled" });
  return { file };
}

async function box(locator) {
  const found = await locator.first().boundingBox().catch(() => null);
  return found && {
    x: Math.round(found.x),
    y: Math.round(found.y),
    width: Math.round(found.width),
    height: Math.round(found.height),
  };
}

/*
  The CSS size of a capture, read from the PNG so it always matches the
  pixels (the canvas can be zoomed, so the DOM box is not it).
*/
function readCaptureSize(file) {
  const png = readFileSync(file);
  return { width: png.readUInt32BE(16) / DPR, height: png.readUInt32BE(20) / DPR };
}

async function openCaptureContext(browser, spec) {
  const context = await newContext(browser, spec.panels, spec.viewport);
  const page = await context.newPage();
  const { documentId } = readMeta();
  let draftId = documentId;
  if (spec.draftIndex !== undefined) {
    const drafts = await convex.query(anyApi.documents.listDocumentsByCanvas, { canvasId: readMeta().canvasId });
    draftId = drafts[spec.draftIndex]._id;
  }
  if (spec.isStudio !== false) await openStudio(page, draftId);
  return { context, page, draftId };
}

async function capture(browser) {
  const boxesFile = path.join(STATES, "boxes.json");
  const boxes = existsSync(boxesFile) ? JSON.parse(readFileSync(boxesFile, "utf8")) : {};
  for (const [name, spec] of Object.entries(CAPTURES)) {
    if (only.length > 0 && !only.includes(name)) continue;
    const { context, page, draftId } = await openCaptureContext(browser, spec);
    try {
      const { shots } = await spec.run(page, draftId);
      for (const [shot, target] of Object.entries(shots)) {
        const taken = target.file ? target : await snap(target, shot);
        boxes[shot] = readCaptureSize(taken.file);
        console.log(name, shot, JSON.stringify(boxes[shot]));
      }
    } catch (error) {
      console.log(name, "FAILED", String(error).split("\n")[0]);
    } finally {
      await context.close();
    }
  }
  writeFileSync(boxesFile, JSON.stringify(boxes, null, 2));
  await clearFindings(readMeta().documentId);
}

/*
  ---------------------------------------------------------------------------
  record: the animated shots, as real video. A CDP screencast of the whole
  window (2x: the browser is launched with a forced device scale factor)
  runs while the real app moves; every frame is stamped with the time the
  browser painted it, and the steps call mark(name) so compose can cut the
  video by event. Frames land in states/<shot>/.
  ---------------------------------------------------------------------------
*/
async function recordScreencast(page, { name, clip }, steps) {
  const dir = path.join(STATES, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const client = await page.context().newCDPSession(page);
  const frames = [];
  const marks = {};
  client.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = path.join(dir, `f${String(frames.length).padStart(5, "0")}.jpg`);
    writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ file, t: metadata.timestamp });
    client.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  /*
    A headless page is never focused, so text selections paint in the
    pale inactive color; emulating focus paints them as a person sees them.
  */
  await client.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await client.send("Page.startScreencast", { format: "jpeg", quality: 92 });
  await page.waitForTimeout(300);
  await steps((mark) => {
    marks[mark] = Date.now() / 1000;
  });
  await client.send("Page.stopScreencast");
  await page.waitForTimeout(200);
  await client.detach();
  const viewport = page.viewportSize();
  writeFileSync(path.join(dir, "timeline.json"), JSON.stringify({ clip, viewport, frames, marks }, null, 1));
  console.log("recorded", name, frames.length, "frames", JSON.stringify(marks));
}

const RECORDINGS = {
  /*
    Email 2 hero: Tone Police posts a finding on the headline, then a
    second on the intro, so its cursor glides down, its outline follows
    and its label changes as it settles.
  */
  "hero-agents": {
    panels: { isChatOpen: false, isRailOpen: false },
    async run(page, documentId) {
      await setCanvasZoom(page, 100);
      await scrollFrameToTop(page);
      await clearFindings(documentId);
      await page.waitForTimeout(1500);
      const ids = await page.evaluate(() => {
        const frame = document.querySelector('[data-testid="draft-frame"][data-active="true"]');
        const texts = [...frame.querySelectorAll("[data-block-type=text]")];
        return { headline: texts[2]?.getAttribute("data-block-id"), intro: texts[3]?.getAttribute("data-block-id") };
      });
      const tonePolice = { slug: AGENTS[0], name: "Tone Police", color: "#e11d48" };
      await recordScreencast(page, { name: "hero-agents", clip: await wideCanvasClip(page, 560) }, async (mark) => {
        await page.waitForTimeout(300);
        await recordFinding(documentId, {
          ...tonePolice,
          blockId: ids.headline,
          title: "Warm up the headline",
          description: "Lead with what the reader gets.",
        });
        /*
          Long enough for the cursor to settle in its corner pose, which
          is where the loop starts.
        */
        await page.waitForTimeout(4400);
        mark("second");
        await recordFinding(documentId, {
          ...tonePolice,
          blockId: ids.intro,
          title: "Shorten the intro",
          description: "One line keeps the button above the fold.",
        });
        await page.waitForTimeout(3800);
        mark("end");
      });
      await clearFindings(documentId);
    },
  },
  /*
    Email 1 feature: a word in the headline is selected and the formatting
    toolbar is up; the selection collapses (the toolbar goes), then the
    word is selected again and the toolbar comes back.
  */
  "feature-toolbar": {
    panels: { isChatOpen: false, isRailOpen: false },
    viewport: { width: 1440, height: 1100 },
    async run(page) {
      await setCanvasZoom(page, 100);
      await scrollFrameToTop(page);
      const heading = activeFrame(page).locator("[data-block-type=text]").nth(2);
      const toolbar = page.locator("[data-re-bubble-menu]");
      const line = heading.locator("h1").first();
      const word = line.getByText("Your");
      async function selectWord() {
        await word.dblclick();
        await toolbar.waitFor({ state: "visible", timeout: 5000 }).catch(() => console.log("no toolbar"));
      }
      await heading.click();
      await page.waitForTimeout(400);
      await line.dblclick();
      await page.waitForTimeout(500);
      await selectWord();
      await page.waitForTimeout(900);
      const section = await box(heading.locator("xpath=ancestor::*[@data-block-type='section'][1]"));
      const lineBox = await box(line);
      await recordScreencast(page, { name: "feature-toolbar", clip: { ...section, height: section.height + 80 } }, async (mark) => {
        mark("start");
        await page.waitForTimeout(1300);
        /*
          A click past the end of the last line collapses the selection.
        */
        mark("collapse");
        await page.mouse.click(lineBox.x + lineBox.width - 4, lineBox.y + lineBox.height - 12);
        await page.waitForTimeout(900);
        mark("reselect");
        await selectWord();
        await page.waitForTimeout(1300);
        mark("end");
      });
    },
  },
  /*
    Email 2 feature: three suggestions are in the inbox and the Styling
    Recommender is parked on the intro after handing in the third. It
    finds a fourth on the headline, glides up to it, and once the card is
    ready its pointer flies up to the toolbar inbox, the button wiggles and
    the badge ticks from 3 to 4. (A different agent, block and direction
    from the email's hero.) A narrow window keeps the blocks and the inbox
    close enough to share one shot.
  */
  "feature-inbox": {
    panels: { isChatOpen: false, isRailOpen: false },
    viewport: { width: 1000, height: 760 },
    async run(page, documentId) {
      await clearFindings(documentId);
      await setCanvasZoom(page, 100);
      const blocks = activeFrame(page).locator("[data-block-type=text]");
      const ids = await page.evaluate(() => {
        const frame = document.querySelector('[data-testid="draft-frame"][data-active="true"]');
        const texts = [...frame.querySelectorAll("[data-block-type=text]")];
        return {
          headline: texts[2]?.getAttribute("data-block-id"),
          intro: texts[3]?.getAttribute("data-block-id"),
          button: frame.querySelector("[data-block-type=button]")?.getAttribute("data-block-id"),
        };
      });
      await recordFinding(documentId, {
        slug: AGENTS[1],
        name: "QA Reviewer",
        color: "#9333ea",
        blockId: ids.button,
        title: "Say what the button gives",
        description: "Design my first email tells the reader what happens next.",
      });
      await recordFinding(documentId, {
        slug: AGENTS[0],
        name: "Tone Police",
        color: "#e11d48",
        blockId: ids.headline,
        title: "Warm up the headline",
        description: "Lead with what the reader gets.",
      });
      const inbox = page.getByTestId("suggestion-inbox-button");
      await page.waitForFunction(
        () => document.querySelector('[data-testid="suggestion-inbox-button"]')?.getAttribute("aria-label")?.includes("2 pending"),
        null,
        { timeout: 30_000 },
      );
      /*
        The earlier cursors fade once their presentation window closes.
      */
      await page.waitForTimeout(9000);
      await blocks.nth(3).evaluate((element) => element.scrollIntoView({ block: "center", inline: "center" }));
      await page.waitForTimeout(800);
      await hideChrome(page);
      await page.mouse.move(5, 700);
      const inboxBox = await box(inbox);
      const intro = await box(blocks.nth(3));
      const right = inboxBox.x + inboxBox.width + 48;
      const clip = { x: right - 660, y: 0, width: 700, height: Math.min(760, intro.y + intro.height + 80) };
      const stylist = { slug: AGENTS[2], name: "Styling Recommender", color: "#0f766e" };
      function waitForCount(count) {
        return page.waitForFunction(
          (pending) =>
            document.querySelector('[data-testid="suggestion-inbox-button"]')?.getAttribute("aria-label")?.includes(pending),
          `${count} pending`,
          { timeout: 30_000 },
        );
      }
      await recordScreencast(page, { name: "feature-inbox", clip }, async (mark) => {
        await recordFinding(documentId, {
          ...stylist,
          blockId: ids.intro,
          title: "Tighten the intro",
          description: "One line keeps the button higher on a phone.",
        });
        await waitForCount(3);
        await page.waitForTimeout(900);
        mark("next");
        await recordFinding(documentId, {
          ...stylist,
          blockId: ids.headline,
          title: "Give the headline room",
          description: "More space above it lets the headline lead.",
        });
        await waitForCount(4);
        mark("landed");
        await page.waitForTimeout(900);
        mark("end");
      });
      await clearFindings(documentId);
    },
  },
  /*
    Email 3 hero: a fresh copy of the subject line flow, run for real with
    the model call stubbed, so the step glows, its wires animate and a new
    set of five subject lines lands in the step and its Output.
  */
  "hero-flow": {
    panels: { isChatOpen: false, isRailOpen: false },
    viewport: { width: 1640, height: 960 },
    isStudio: false,
    async run(page) {
      const flowId = await createSubjectLinesFlow(page);
      /*
        A first run is already in, so the loop opens on a finished flow;
        the recorded run writes a second set of lines over it.
      */
      await recordSubjectLines(flowId, FLOW_SUBJECT_LINES);
      await page.route("**/api/flows/run", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1400));
        await recordSubjectLines(flowId, FLOW_RERUN_LINES);
        await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      });
      await openFlow(page, flowId);
      const brief = await box(page.getByTestId("flow-node-brief"));
      const clip = { x: brief.x - 18, y: brief.y - 18, width: 1040, height: 680 };
      await recordScreencast(page, { name: "hero-flow", clip }, async (mark) => {
        await page.waitForTimeout(700);
        mark("run");
        await page.getByRole("button", { name: "Run flow" }).click();
        await page.getByTestId("flow-node-subjects-out").getByText(FLOW_RERUN_LINES[0]).first()
          .waitFor({ timeout: 20_000 })
          .catch(() => {});
        mark("filled");
        await page.waitForTimeout(1400);
        mark("end");
      });
    },
  },
};

async function record(browser) {
  for (const [name, spec] of Object.entries(RECORDINGS)) {
    if (only.length > 0 && !only.includes(name)) continue;
    const { context, page, draftId } = await openCaptureContext(browser, spec);
    try {
      await spec.run(page, draftId);
    } catch (error) {
      console.log(name, "FAILED", String(error).split("\n")[0]);
    } finally {
      await context.close();
    }
  }
}

/*
  ---------------------------------------------------------------------------
  compose: every shot is one gradient card per email (a single hue with a
  lighter radial bloom and a little grain) holding the real UI as cards
  with thin borders and a soft shadow. The first card sits INSET from the
  top and left and runs off the right and bottom edges; a second, smaller
  card can overlap it to tell the story. Animated shots composite every
  frame onto the same static frame and are encoded as a looping GIF.
  ---------------------------------------------------------------------------
*/
const FRAME_RADIUS = 20;
const CARD_RADIUS = 12;
/*
  Every GIF stays under this, so the email loads fast on a phone.
*/
const GIF_BUDGET_BYTES = 500 * 1024;
const GIF_MAX_SECONDS = 4;

const GRADIENTS = {
  indigo:
    "radial-gradient(85% 75% at 20% 6%, rgba(238,242,255,.95) 0%, rgba(199,210,254,.72) 26%, rgba(129,140,248,0) 66%), linear-gradient(158deg, #a5b4fc 0%, #6366f1 46%, #4f46e5 76%, #4338ca 100%)",
  lime:
    "radial-gradient(85% 75% at 20% 6%, rgba(255,255,255,.92) 0%, rgba(247,254,231,.75) 26%, rgba(217,249,157,0) 66%), linear-gradient(158deg, #ecfccb 0%, #d9f99d 34%, #bef264 70%, #a3e635 100%)",
  lavender:
    "radial-gradient(80% 70% at 20% 6%, rgba(245,243,255,.9) 0%, rgba(221,214,254,.62) 28%, rgba(196,181,253,0) 66%), linear-gradient(158deg, #c4b5fd 0%, #a78bfa 48%, #8b5cf6 82%, #7c3aed 100%)",
};

/*
  Fine monochrome noise, laid over the gradient only (never the UI).
*/
const GRAIN = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>',
)}")`;

/*
  A layer is one card: `source` is a capture name, `crop` the window of it
  shown in CSS px, `scale` CSS px to frame px and `at` the card's top-left
  in frame px. An animated shot has one `video` card instead, cropped from
  its recording (crop is relative to the recorded clip), and a `window` of
  the recording to loop.
*/
const SHOTS = {
  "hero-canvas": {
    frame: [600, 400],
    gradient: "indigo",
    matte: "#ffffff",
    layers: [
      { source: "hero-canvas.canvas", crop: { x: 0, y: 0, width: 900, height: 640 }, scale: 0.72, at: [36, 36] },
      { source: "hero-canvas.panel", crop: { x: 0, y: 48, width: 280, height: 300 }, scale: 0.8, at: [366, 222], isFloating: true },
    ],
  },
  "feature-blocks": {
    frame: [520, 360],
    gradient: "indigo",
    matte: "#f3f1ff",
    layers: [
      { source: "feature-blocks.panel", crop: { x: 0, y: 48, width: 280, height: 372 }, scale: 1.3, at: [31, 31] },
    ],
  },
  "feature-toolbar": {
    frame: [520, 360],
    gradient: "indigo",
    matte: "#f3f1ff",
    recording: "feature-toolbar",
    video: { crop: { x: 70, y: 20, width: 624, height: 467 }, scale: 0.92, at: [31, 31] },
    /*
      Opens and ends on the toolbar up, so the loop has no seam.
    */
    window(marks) {
      return [marks.start, marks.end];
    },
  },
  "feature-drafts": {
    frame: [520, 360],
    gradient: "indigo",
    matte: "#f3f1ff",
    layers: [{ source: "feature-drafts.canvas", scale: 0.6, at: [31, 31] }],
  },
  "hero-agents": {
    frame: [600, 400],
    gradient: "lime",
    matte: "#12111f",
    recording: "hero-agents",
    /*
      The draft with its side toolbar, stopping just short of the next
      draft, so the agent's longest label still fits inside the frame.
    */
    video: { crop: { x: 16, y: 40, width: 742, height: 520 }, scale: 0.76, at: [36, 36] },
    /*
      Opens on the cursor settled on the headline (all Outlook shows),
      then the glide down to the intro as the second finding lands, and
      cuts back once the agent is at work there.
    */
    window(marks) {
      return [marks.second - 0.9, marks.second + 2.6];
    },
  },
  "feature-chat": {
    frame: [520, 360],
    gradient: "lime",
    matte: "#ffffff",
    layers: [
      { source: "feature-chat.canvas", crop: { x: 0, y: 96, width: 900, height: 464 }, scale: 0.8, at: [31, 31] },
      { source: "feature-chat.panel", scale: 1.16, at: [56, 216], isFloating: true },
    ],
  },
  "feature-inbox": {
    frame: [520, 360],
    gradient: "lime",
    matte: "#ffffff",
    recording: "feature-inbox",
    video: { crop: { x: 0, y: 0, width: 700, height: 557 }, scale: 0.76, at: [31, 31] },
    /*
      Opens on the badge at 3 with the Styling Recommender parked on the
      intro, then the glide up to the headline, the flight up to the inbox
      and the badge at 4. The agent's dwell before it hands a finding in
      makes this 4.4s in real time, so it plays a little faster to stay
      inside the size budget.
    */
    maxSeconds: 3.5,
    window(marks) {
      return [marks.next - 0.1, marks.landed + 0.4];
    },
  },
  "hero-flow": {
    frame: [600, 400],
    gradient: "lavender",
    matte: "#f3f1ff",
    recording: "hero-flow",
    video: { crop: { x: 0, y: 0, width: 1040, height: 680 }, scale: 0.56, at: [36, 36] },
    /*
      Opens on the finished first run, then Run flow: the step glows, its
      wires animate and the new lines land.
    */
    window(marks) {
      return [marks.run - 0.5, marks.filled + 1.1];
    },
  },
  "feature-flow-recipe": {
    frame: [520, 360],
    gradient: "lavender",
    matte: "#ffffff",
    layers: [{ source: "feature-flow-recipe.gallery", crop: { x: 8, y: 14, width: 706, height: 405 }, scale: 1.3, at: [31, 31] }],
  },
  "feature-brand-node": {
    frame: [520, 360],
    gradient: "lavender",
    matte: "#ffffff",
    /*
      Just the brand node and its wire heading off to the step, which sits
      past the card's right edge so no node is cut in half.
    */
    layers: [{ source: "feature-brand-node.canvas", scale: 1.08, at: [31, 31] }],
  },
};

function layerHtml(layer, { size, src, index }) {
  const crop = layer.crop ?? { x: 0, y: 0, width: size.width, height: size.height };
  const [left, top] = layer.at;
  return `<div class="card${layer.isFloating ? " floating" : ""}" style="left:${left}px;top:${top}px;width:${crop.width * layer.scale}px;height:${crop.height * layer.scale}px;z-index:${index + 1}">
    <img data-layer="${index}" src="${src}" style="left:${-crop.x * layer.scale}px;top:${-crop.y * layer.scale}px;width:${size.width * layer.scale}px;height:${size.height * layer.scale}px">
    <img data-layer-next="${index}" src="${src}" style="opacity:0;left:${-crop.x * layer.scale}px;top:${-crop.y * layer.scale}px;width:${size.width * layer.scale}px;height:${size.height * layer.scale}px">
  </div>`;
}

function frameHtml(spec, layers) {
  const [frameWidth, frameHeight] = spec.frame;
  return `<!doctype html><html><head><style>
    html,body{margin:0;background:${spec.matte}}
    .frame{position:relative;width:${frameWidth}px;height:${frameHeight}px;overflow:hidden;
      background:${GRADIENTS[spec.gradient]};border-radius:${FRAME_RADIUS}px}
    .frame::before{content:"";position:absolute;inset:0;background-image:${GRAIN};background-size:240px;
      opacity:.16;mix-blend-mode:soft-light}
    .card{position:absolute;overflow:hidden;border-radius:${CARD_RADIUS}px;background:#fff;
      box-shadow:0 22px 44px -18px rgba(24,18,64,.42),0 2px 6px rgba(24,18,64,.08)}
    .card.floating{box-shadow:0 26px 56px -16px rgba(24,18,64,.5),0 4px 12px rgba(24,18,64,.12)}
    .card::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;
      box-shadow:inset 0 0 0 1px rgba(17,16,36,.12)}
    .card img{position:absolute;display:block}
  </style></head><body><div class="frame">${layers.join("")}</div></body></html>`;
}

async function renderFrame(page, { spec, html, file }) {
  const htmlFile = path.join(ROOT, `compose-${spec.name}.html`);
  writeFileSync(htmlFile, html);
  await page.setViewportSize({ width: spec.frame[0], height: spec.frame[1] });
  await page.goto(`file://${htmlFile}`);
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  await page.locator(".frame").screenshot({ path: file, ...(file.endsWith(".jpg") ? { type: "jpeg", quality: 90 } : {}) });
}

async function composeStill(page, { spec, boxes }) {
  const layers = spec.layers.map((layer, index) =>
    layerHtml(layer, { size: boxes[layer.source], src: `file://${path.join(STATES, `${layer.source}.png`)}`, index }),
  );
  const file = path.join(SHOTS_OUT, `${spec.name}.jpg`);
  await renderFrame(page, { spec, html: frameHtml(spec, layers), file });
  console.log("composed", spec.name);
}

/*
  The three stills an animated shot is composited with: the frame with an
  empty card (background), the card's rounded shape inside the frame's
  rounded corners (alpha mask for the video) and the card's 1px border
  (drawn over the video).
*/
async function renderVideoPlates(page, { spec, card, dir }) {
  const [frameWidth, frameHeight] = spec.frame;
  const cardStyle = `left:${card.left}px;top:${card.top}px;width:${card.width}px;height:${card.height}px`;
  await renderFrame(page, {
    spec,
    html: frameHtml(spec, [`<div class="card" style="${cardStyle};z-index:1"></div>`]),
    file: path.join(dir, "background.png"),
  });
  const plates = {
    mask: `<div style="position:relative;width:${frameWidth}px;height:${frameHeight}px;overflow:hidden;border-radius:${FRAME_RADIUS}px;background:#000">
      <div style="position:absolute;${cardStyle};border-radius:${CARD_RADIUS}px;background:#fff"></div></div>`,
    border: `<div style="position:relative;width:${frameWidth}px;height:${frameHeight}px;overflow:hidden;border-radius:${FRAME_RADIUS}px">
      <div style="position:absolute;${cardStyle};border-radius:${CARD_RADIUS}px;box-shadow:inset 0 0 0 1px rgba(17,16,36,.12)"></div></div>`,
  };
  for (const [name, body] of Object.entries(plates)) {
    await page.setContent(`<!doctype html><html><body style="margin:0;background:${name === "mask" ? "#000" : "transparent"}">${body}</body></html>`);
    await page.screenshot({
      path: path.join(dir, `${name}.png`),
      clip: { x: 0, y: 0, width: frameWidth, height: frameHeight },
      omitBackground: name === "border",
    });
  }
}

/*
  The recorded frames inside the loop window as an ffmpeg concat list,
  each shown until the browser painted the next, so the video keeps the
  app's real timing.
*/
function writeConcatList({ frames, from, to, file }) {
  const inWindow = frames.filter((frame) => frame.t > from && frame.t < to);
  const first = [...frames].reverse().find((frame) => frame.t <= from) ?? frames[0];
  const shown = [{ ...first, t: from }, ...inWindow];
  const lines = shown.flatMap((frame, index) => {
    const next = shown[index + 1]?.t ?? to;
    return [`file '${frame.file}'`, `duration ${(next - frame.t).toFixed(4)}`];
  });
  lines.push(lines.at(-2));
  writeFileSync(file, lines.join("\n"));
}

/*
  The recording cropped to its card, scaled, masked to the card's rounded
  shape and laid on the still frame, then encoded at the best quality that
  fits the budget: dithers from finest down, then a lower frame rate.
*/
async function composeAnimation(page, { spec }) {
  const timeline = JSON.parse(readFileSync(path.join(STATES, spec.recording, "timeline.json"), "utf8"));
  const dir = path.join(STATES, `${spec.name}-composed`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const { crop, scale, at } = spec.video;
  const [frameWidth, frameHeight] = spec.frame;
  const card = { left: at[0], top: at[1], width: crop.width * scale, height: crop.height * scale };
  await renderVideoPlates(page, { spec, card, dir });
  const [from, to] = spec.window(timeline.marks);
  const speed = Math.max(1, (to - from) / (spec.maxSeconds ?? GIF_MAX_SECONDS));
  const duration = (to - from) / speed;
  const listFile = path.join(dir, "list.txt");
  writeConcatList({ frames: timeline.frames, from, to, file: listFile });
  const source = {
    x: Math.round((timeline.clip.x + crop.x) * DPR),
    y: Math.round((timeline.clip.y + crop.y) * DPR),
    width: Math.round(crop.width * DPR),
    height: Math.round(crop.height * DPR),
  };
  const scaled = { width: Math.round(card.width * 2), height: Math.round(card.height * 2) };
  const visible = {
    width: Math.min(scaled.width, frameWidth * 2 - at[0] * 2),
    height: Math.min(scaled.height, frameHeight * 2 - at[1] * 2),
  };
  const gif = path.join(SHOTS_OUT, `${spec.name}.gif`);
  const palette = path.join(dir, "palette.png");
  /*
    Three passes (composite, palette, encode) instead of one split graph,
    which holds every frame in memory at once.
  */
  function runFfmpeg(args) {
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args]);
  }
  /*
    Best first: full 2x, then fewer frames a second, fewer colors and, for
    the busiest shots, a smaller GIF (1.5x still reads sharp on a phone).
    Each dither is tried at every step.
  */
  const attempts = [2, 1.75, 1.5].flatMap((density) =>
    [20, 15].flatMap((fps) =>
      [256, 128].flatMap((colors) =>
        ["sierra2_4a", "bayer:bayer_scale=5", "bayer:bayer_scale=4", "none"].map((dither) => ({ density, fps, colors, dither })),
      ),
    ),
  );
  const composites = new Set();
  for (const { density, fps, colors, dither } of attempts) {
    const composite = path.join(dir, `composite-${fps}.mkv`);
    if (!composites.has(fps)) {
      composites.add(fps);
      runFfmpeg([
        "-f", "concat", "-safe", "0", "-i", listFile,
        "-framerate", String(fps), "-loop", "1", "-i", path.join(dir, "background.png"),
        "-framerate", String(fps), "-loop", "1", "-i", path.join(dir, "mask.png"),
        "-framerate", String(fps), "-loop", "1", "-i", path.join(dir, "border.png"),
        "-filter_complex", [
          `[0]setpts=PTS/${speed.toFixed(4)},fps=${fps},crop=${source.width}:${source.height}:${source.x}:${source.y},`
            + `scale=${scaled.width}:${scaled.height}:flags=lanczos,crop=${visible.width}:${visible.height}:0:0,`
            + `pad=${frameWidth * 2}:${frameHeight * 2}:${at[0] * 2}:${at[1] * 2}:color=black,format=rgba[video]`,
          "[2]format=gray[mask]",
          "[video][mask]alphamerge[card]",
          "[1][card]overlay=0:0:shortest=1[laid]",
          `[laid][3]overlay=0:0:shortest=1,fps=${fps},format=rgb24`,
        ].join(";"),
        "-t", duration.toFixed(3), "-c:v", "ffv1", composite,
      ]);
    }
    const resize = `scale=${Math.round(frameWidth * density)}:${Math.round(frameHeight * density)}:flags=lanczos`;
    runFfmpeg(["-i", composite, "-vf", `${resize},palettegen=max_colors=${colors}:stats_mode=diff`, palette]);
    runFfmpeg([
      "-i", composite, "-i", palette,
      "-lavfi", `[0]${resize}[video];[video][1]paletteuse=dither=${dither}:diff_mode=rectangle`,
      "-loop", "0", gif,
    ]);
    const size = statSync(gif).size;
    const label = `${density}x ${fps}fps ${colors} colors ${dither}`;
    console.log("  tried", spec.name, label, `${(size / 1024).toFixed(0)}KB`);
    if (size < GIF_BUDGET_BYTES) {
      console.log("composed", spec.name, label, `${duration.toFixed(2)}s`, speed > 1 ? `x${speed.toFixed(2)}` : "", `${(size / 1024).toFixed(0)}KB`);
      return;
    }
  }
  console.log("OVER BUDGET", spec.name);
}

async function compose(browser) {
  const boxes = JSON.parse(readFileSync(path.join(STATES, "boxes.json"), "utf8"));
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  for (const [name, shot] of Object.entries(SHOTS)) {
    if (only.length > 0 && !only.includes(name)) continue;
    const spec = { ...shot, name };
    try {
      if (spec.recording) await composeAnimation(page, { spec });
      else await composeStill(page, { spec, boxes });
    } catch (error) {
      console.log(name, "FAILED", error.signal ?? "", String(error.stderr ?? error).split("\n").slice(0, 3).join(" "));
    }
  }
  await page.close();
}

/*
  Recordings use the CDP screencast, which paints at the browser's own
  scale factor rather than the context's, so force 2x for those.
*/
const browser = await chromium.launch(stage === "record" ? { args: [`--force-device-scale-factor=${DPR}`] } : {});
try {
  if (stage === "boot") await boot(browser);
  else if (stage === "library") await library(browser);
  else if (stage === "capture") await capture(browser);
  else if (stage === "record") await record(browser);
  else if (stage === "compose") await compose(browser);
  else console.log("stage: boot | library | capture | record | compose");
} finally {
  await browser.close();
}

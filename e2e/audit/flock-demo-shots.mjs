/*
  Product shots for the Flock starter emails, taken from the real studio.

  Stages (run from apps/web so @playwright/test and convex resolve):
    node ../../e2e/audit/flock-demo-shots.mjs boot     fresh anonymous visitor, new canvas
    (seed the Flock brand kit: src/_seed-flock-kit, a throwaway vitest file)
    node ../../e2e/audit/flock-demo-shots.mjs library  uploads the shots to the library
    node ../../e2e/audit/flock-demo-shots.mjs capture [state...]
    node ../../e2e/audit/flock-demo-shots.mjs compose [shot...]

  `capture` drives the studio (light theme) into each state and takes a 3x
  element screenshot of the exact DOM node each shot shows. `compose` puts
  each element capture on a gradient frame as a rounded card, fully inside
  or running off one edge or corner, and writes the 2x JPEG the emails use
  into public/flock-demo. Agent presence is driven through the public
  mutations the persona runner uses, so no model is called.
*/
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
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
const DPR = 3;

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
      contentType: file.endsWith(".png") ? "image/png" : "image/jpeg",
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
    "spring-launch-hero.jpg": "hero-agents.jpg",
    "product-tour.jpg": "feature-drafts.jpg",
    "brand-refresh.jpg": "hero-brand.jpg",
    "editor-closeup.jpg": "feature-toolbar.jpg",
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
  console.log("uploaded", files.length);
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
  Agent presence for the agents state: Tone Police reading the headline
  and two findings, on the intro above the button and the hero image below
  it, so no cursor sits on the CTA.
*/
async function stageAgents(page, documentId) {
  await clearFindings(documentId);
  const ids = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="draft-frame"][data-active="true"]');
    const texts = [...frame.querySelectorAll("[data-block-type=text]")];
    return {
      headline: texts[2]?.getAttribute("data-block-id"),
      intro: texts[3]?.getAttribute("data-block-id"),
      hero: frame.querySelectorAll("[data-block-type=image]")[1]?.getAttribute("data-block-id"),
    };
  });
  await convex.mutation(anyApi.personas.setPersonaStatus, {
    documentId,
    slug: AGENTS[0],
    status: "thinking",
    selectedBlockId: ids.headline,
  });
  await recordFinding(documentId, {
    slug: AGENTS[1],
    name: "QA Reviewer",
    color: "#9333ea",
    blockId: ids.hero,
    title: "Say what the button gives",
    description: "“Try Flock free” works. “Design my first email” tells the reader what happens next.",
  });
  await recordFinding(documentId, {
    slug: AGENTS[2],
    name: "Styling Recommender",
    color: "#0f766e",
    blockId: ids.intro,
    title: "Tighten the intro",
    description: "Cut the intro to one line so the button sits higher on a phone.",
  });
  await page.waitForTimeout(3500);
  await hideChrome(page);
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
const FLOW_LAYOUT = {
  brief: { x: 0, y: 0 },
  brand: { x: 0, y: 250 },
  subjects: { x: 340, y: 0 },
  "subjects-out": { x: 680, y: 40 },
};

async function dispatchFlow(flowId, name, input) {
  const result = await convex.mutation(anyApi.flows.dispatch, { flowId, name, input });
  if (!result.isOk) throw new Error(`${name}: ${result.message}`);
}

async function ensureFlow(page) {
  const meta = readMeta();
  if (meta.subjectLinesFlowId) return meta.subjectLinesFlowId;
  await page.goto(`${APP}/flows`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Try Campaign copy kit" }).click({ timeout: 60_000 });
  await page.waitForURL(/\/flows\/[a-z0-9]+$/, { timeout: 60_000 });
  const flowId = page.url().split("/").pop();
  await dispatchFlow(flowId, "removeNodes", { ids: ["previews", "previews-out", "body", "body-out"] });
  await dispatchFlow(flowId, "moveNodes", {
    moves: Object.entries(FLOW_LAYOUT).map(([id, position]) => ({ id, position })),
  });
  await convex.mutation(anyApi.flows.renameFlow, { flowId, title: "Winter sale subject lines" });
  await convex.mutation(anyApi.flows.recordRun, {
    flowId,
    nodeId: "subjects",
    status: "succeeded",
    resolvedPrompt: "",
    outputItems: FLOW_SUBJECT_LINES.map((value) => ({ value })),
    modelId: "flock-demo",
    isMockRun: true,
    creditCost: 0,
  });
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

const CAPTURES = {
  hero: {
    panels: { isChatOpen: false, isRailOpen: false },
    /*
      Email 1 opens on Meet Flock, so its hero shows a different draft (the
      Flows email) instead of echoing the copy above it.
    */
    draftIndex: 2,
    async run(page) {
      await setCanvasZoom(page, 100);
      await scrollFrameToTop(page);
      return { shots: { "hero-canvas": emailCanvas(page) } };
    },
  },
  agents: {
    panels: { isChatOpen: true, isRailOpen: false },
    async run(page, documentId) {
      await setCanvasZoom(page, 100);
      await scrollFrameToTop(page);
      await stageAgents(page, documentId);
      const shots = {
        "hero-agents": await snap(emailCanvas(page), "hero-agents"),
        "feature-suggestions": await snap(page.getByTestId("suggestions-tray"), "feature-suggestions"),
      };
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
      shots["feature-chat"] = await snap(page.getByTestId("chat-composer"), "feature-chat");
      return { shots };
    },
  },
  blocks: {
    panels: { isChatOpen: false, isRailOpen: true },
    async run(page) {
      await page.getByTestId("right-rail-tab-blocks").click().catch(() => {});
      await page.waitForTimeout(600);
      const group = page.getByTestId("palette-tile-text").locator("xpath=ancestor::section[1]");
      /*
        Where the third row of tiles ends, plus half the gap below it, so
        compose can end the card between rows.
      */
      const groupBox = await box(group);
      const thirdRow = await box(page.getByTestId("palette-tile-logo"));
      const cutAt = thirdRow.y + thirdRow.height - groupBox.y + 3;
      return { shots: { "feature-blocks": group }, extra: { cutAt } };
    },
  },
  toolbar: {
    panels: { isChatOpen: false, isRailOpen: false },
    /*
      Tall enough that the whole section is on screen, so the screenshot
      never scrolls the canvas out from under the floating toolbar.
    */
    viewport: { width: 1440, height: 1100 },
    async run(page) {
      await setCanvasZoom(page, 100);
      /*
        The mobile viewport keeps the section narrow, so the toolbar is
        large enough to read in a 252px column.
      */
      await activeFrame(page).getByRole("radio", { name: "Mobile viewport" }).click().catch(async () => {
        await activeFrame(page).getByLabel("Mobile viewport").click();
      });
      await page.waitForTimeout(1200);
      await scrollFrameToTop(page);
      const heading = activeFrame(page).locator("[data-block-type=text]").nth(2);
      await heading.click();
      await page.waitForTimeout(400);
      const line = heading.locator("h1").first();
      await line.dblclick();
      await page.waitForTimeout(500);
      await line.getByText("Your").dblclick().catch(() => {});
      await page.waitForTimeout(900);
      const section = heading.locator("xpath=ancestor::*[@data-block-type='section'][1]");
      /*
        Freezing animations makes the floating toolbar jump back to a stale
        position, so this one is taken live.
      */
      return {
        shots: { "feature-toolbar": await snap(section, "feature-toolbar", { shouldFreezeAnimations: false }) },
        extra: { toolbar: await box(page.locator("[data-re-bubble-menu]")), section: await box(section) },
      };
    },
  },
  overview: {
    panels: { isChatOpen: false, isRailOpen: false },
    /*
      A narrow canvas zoomed until the first two drafts fill it, so both
      read at feature size.
    */
    viewport: { width: 1000, height: 720 },
    async run(page) {
      await setCanvasZoom(page, 60);
      await page.evaluate(() => {
        document
          .querySelector('[data-testid="draft-frame"]')
          ?.scrollIntoView({ block: "start", inline: "start" });
      });
      await page.waitForTimeout(800);
      await hideChrome(page);
      return { shots: { "feature-drafts": page.getByTestId("draft-frames-canvas") } };
    },
  },
  flow: {
    panels: { isChatOpen: false, isRailOpen: false },
    /*
      Big enough that Fit to screen lands at its 100% cap, so every node is
      at its real size; the canvas is then panned so the brief sits just
      right of the node palette.
    */
    viewport: { width: 1640, height: 960 },
    isStudio: false,
    async run(page) {
      await page.goto(`${APP}/flows`, { waitUntil: "domcontentloaded" });
      const recipe = page.getByTestId("flow-recipe-hero-banner");
      await recipe.waitFor({ timeout: 60_000 });
      await hideChrome(page);
      await page.waitForTimeout(1200);
      const recipeShot = await snap(recipe, "feature-flow-recipe");
      const flowId = await ensureFlow(page);
      await page.goto(`${APP}/flows/${flowId}`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("flow-node-subjects").waitFor({ timeout: 60_000 });
      await page.waitForTimeout(2500);
      await hideChrome(page);
      await page.getByRole("button", { name: "Fit to screen" }).click();
      await page.waitForTimeout(1000);
      const zoom = await page.getByRole("button", { name: /Zoom percentage/ }).textContent();
      const canvas = page.locator(".react-flow").first();
      const canvasBox = await canvas.boundingBox();
      await panFlowTo(page, page.getByTestId("flow-node-brief"), { x: canvasBox.x + 132, y: canvasBox.y + 92 });
      await page.mouse.move(canvasBox.x + canvasBox.width - 20, canvasBox.y + canvasBox.height / 2);
      await page.waitForTimeout(800);
      return {
        shots: {
          "hero-flow": canvas,
          "feature-flow-recipe": recipeShot,
          "feature-brand-node": page.getByTestId("flow-node-brand"),
        },
        extra: { zoom },
      };
    },
  },
};

/*
  Shots taken mid-run (before the state changes again) are saved at once
  and passed on as already-written files.
*/
async function snap(locator, name, { shouldFreezeAnimations = true } = {}) {
  const file = path.join(STATES, `${name}.png`);
  await locator.first().screenshot({ path: file, ...(shouldFreezeAnimations ? { animations: "disabled" } : {}) });
  return { file, box: await box(locator) };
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

async function capture(browser) {
  const { documentId } = readMeta();
  const boxesFile = path.join(STATES, "boxes.json");
  const boxes = existsSync(boxesFile) ? JSON.parse(readFileSync(boxesFile, "utf8")) : {};
  for (const [name, spec] of Object.entries(CAPTURES)) {
    if (only.length > 0 && !only.includes(name)) continue;
    const context = await newContext(browser, spec.panels, spec.viewport);
    const page = await context.newPage();
    try {
      let draftId = documentId;
      if (spec.draftIndex !== undefined) {
        const drafts = await convex.query(anyApi.documents.listDocumentsByCanvas, { canvasId: readMeta().canvasId });
        draftId = drafts[spec.draftIndex]._id;
      }
      if (spec.isStudio !== false) await openStudio(page, draftId);
      const { shots, extra = {} } = await spec.run(page, draftId);
      for (const [shot, target] of Object.entries(shots)) {
        const taken = target.file ? target : await snap(target, shot);
        /*
          The element's CSS size, read from the PNG so it always matches
          the pixels (the canvas can be zoomed, so the DOM box is not it).
        */
        const png = readFileSync(taken.file);
        const width = png.readUInt32BE(16) / DPR;
        const height = png.readUInt32BE(20) / DPR;
        boxes[shot] = { width, height, ...extra };
        console.log(name, shot, JSON.stringify(boxes[shot]));
      }
    } catch (error) {
      console.log(name, "FAILED", String(error).split("\n")[0]);
    } finally {
      await context.close();
    }
  }
  writeFileSync(boxesFile, JSON.stringify(boxes, null, 2));
  await clearFindings(documentId);
}

/*
  ---------------------------------------------------------------------------
  compose: each element capture on a gradient frame, as a rounded card with
  one padding, radius and shadow for every shot. A card either sits fully
  inside the frame (fit) or runs off exactly one edge or corner:
    fit           whole element, centered, at least PAD on every side
    bleed-bottom  centered, PAD from the top, runs off the bottom edge;
                  `cutAt` (element px) lands the frame edge there instead
    bleed-corner  PAD from the top and left, runs off the right and bottom
  ---------------------------------------------------------------------------
*/
const PAD = 40;
const CARD_RADIUS = 14;
const FRAME_RADIUS = 18;
const MAX_SCALE = 1.6;

const GRADIENTS = {
  lime: "linear-gradient(145deg, #ecfccb 0%, #a3e635 38%, #2dd4bf 78%, #0f766e 100%)",
  magenta: "linear-gradient(140deg, #f0abfc 0%, #d946ef 30%, #6366f1 68%, #2563eb 100%)",
  indigo: "linear-gradient(150deg, #c7d2fe 0%, #818cf8 35%, #6d28d9 75%, #3b0764 100%)",
  sunset: "linear-gradient(140deg, #fed7aa 0%, #fb7185 45%, #c026d3 80%, #7e22ce 100%)",
  sky: "linear-gradient(150deg, #e0f2fe 0%, #7dd3fc 35%, #6366f1 80%, #4338ca 100%)",
  mint: "linear-gradient(145deg, #f0fdf4 0%, #86efac 35%, #22d3ee 75%, #4f46e5 100%)",
};

/*
  frame: CSS size of the output (written at 2x). matte: the colour behind
  the frame's rounded corners, the surface the image sits on in the email.
  scale: element px to frame px, where the layout does not derive it.
*/
const SHOTS = {
  "hero-canvas": { frame: [600, 440], gradient: "indigo", matte: "#ffffff", layout: "bleed-bottom" },
  "feature-blocks": { frame: [520, 400], gradient: "lime", matte: "#f3f1ff", layout: "bleed-bottom", inset: 20 },
  "feature-toolbar": { frame: [520, 400], gradient: "sunset", matte: "#f3f1ff", layout: "bleed-bottom" },
  "feature-drafts": { frame: [520, 400], gradient: "sky", matte: "#f3f1ff", layout: "fit" },
  "hero-agents": { frame: [600, 420], gradient: "magenta", matte: "#12111f", layout: "bleed-bottom" },
  "feature-chat": { frame: [520, 400], gradient: "mint", matte: "#ffffff", layout: "fit" },
  "feature-suggestions": { frame: [520, 400], gradient: "indigo", matte: "#ffffff", layout: "fit", inset: 20 },
  "hero-flow": { frame: [600, 440], gradient: "lime", matte: "#f3f1ff", layout: "bleed-corner", scale: 0.62 },
  "feature-flow-recipe": { frame: [520, 400], gradient: "sky", matte: "#ffffff", layout: "fit" },
  "feature-brand-node": { frame: [520, 400], gradient: "sunset", matte: "#ffffff", layout: "fit", inset: 20 },
};

/*
  Where the card sits and how much the element is scaled. `inset` is a
  margin of the element's own surface inside the card, for elements that
  have no padding of their own (a tile grid, a tray, a node).
*/
function placeCard(spec, element) {
  const [frameWidth, frameHeight] = spec.frame;
  const inset = spec.inset ?? 0;
  if (spec.layout === "fit") {
    const scale = Math.min(
      (frameWidth - 2 * PAD - 2 * inset) / element.width,
      (frameHeight - 2 * PAD - 2 * inset) / element.height,
      MAX_SCALE,
    );
    const width = element.width * scale + 2 * inset;
    const height = element.height * scale + 2 * inset;
    return { scale, inset, left: (frameWidth - width) / 2, top: (frameHeight - height) / 2, width, height };
  }
  if (spec.layout === "bleed-bottom") {
    const scale =
      spec.scale ??
      (element.cutAt !== undefined
        ? (frameHeight - PAD - inset) / element.cutAt
        : Math.min((frameWidth - 2 * PAD - 2 * inset) / element.width, MAX_SCALE));
    const width = element.width * scale + 2 * inset;
    const height = element.cutAt !== undefined ? frameHeight - PAD : element.height * scale + 2 * inset;
    return { scale, inset, left: (frameWidth - width) / 2, top: PAD, width, height };
  }
  const scale = spec.scale;
  return {
    scale,
    inset,
    left: PAD,
    top: PAD,
    width: element.width * scale + 2 * inset,
    height: element.height * scale + 2 * inset,
  };
}

async function compose(browser) {
  const boxes = JSON.parse(readFileSync(path.join(STATES, "boxes.json"), "utf8"));
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  for (const [name, spec] of Object.entries(SHOTS)) {
    if (only.length > 0 && !only.includes(name)) continue;
    const element = boxes[name];
    if (!element) {
      console.log("no capture for", name);
      continue;
    }
    const card = placeCard(spec, element);
    const [frameWidth, frameHeight] = spec.frame;
    const html = `<!doctype html><html><head><style>
      html,body{margin:0;background:${spec.matte}}
      .frame{position:relative;width:${frameWidth}px;height:${frameHeight}px;overflow:hidden;
        background:${GRADIENTS[spec.gradient]};border-radius:${FRAME_RADIUS}px}
      .frame::after{content:"";position:absolute;inset:0;pointer-events:none;
        background:radial-gradient(120% 80% at 0% 0%,rgba(255,255,255,.35),transparent 55%)}
      .card{position:absolute;left:${card.left}px;top:${card.top}px;width:${card.width}px;height:${card.height}px;
        border-radius:${CARD_RADIUS}px;overflow:hidden;z-index:1;background:${spec.surface ?? "#fff"};
        box-sizing:border-box;padding:${card.inset}px;
        box-shadow:0 30px 60px -12px rgba(15,10,40,.45),0 0 0 1px rgba(15,10,40,.08)}
      .card img{display:block;width:${element.width * card.scale}px;height:${element.height * card.scale}px}
    </style></head><body><div class="frame"><div class="card"><img src="file://${path.join(STATES, `${name}.png`)}"></div></div></body></html>`;
    const htmlFile = path.join(ROOT, `compose-${name}.html`);
    writeFileSync(htmlFile, html);
    await page.setViewportSize({ width: frameWidth, height: frameHeight });
    await page.goto(`file://${htmlFile}`);
    await page.waitForTimeout(300);
    await page.locator(".frame").screenshot({ path: path.join(SHOTS_OUT, `${name}.jpg`), type: "jpeg", quality: 88 });
    console.log("composed", name, `${frameWidth * 2}x${frameHeight * 2}`, `scale ${card.scale.toFixed(2)}`);
  }
  await page.close();
}

const browser = await chromium.launch();
try {
  if (stage === "boot") await boot(browser);
  else if (stage === "library") await library(browser);
  else if (stage === "capture") await capture(browser);
  else if (stage === "compose") await compose(browser);
  else console.log("stage: boot | library | capture | compose");
} finally {
  await browser.close();
}

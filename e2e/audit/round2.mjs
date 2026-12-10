/*
  Round 2 before/after capture for the visual audit decisions.

  Reuses the Dec 5 harness storage states (docs/audit/2026-12-05/.state)
  and fixtures, and shoots each changed surface at 1440x900 and 1024x768.

  Usage:
    node e2e/audit/round2.mjs <before|after> [--only name1,name2]
  Output:
    docs/audit/2026-12-07/<phase>/<name>@<w>x<h>.png
*/
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const BASE_URL = process.env.AUDIT_BASE_URL ?? "http://localhost:3120";
const AUTH_OFF_BASE_URL = process.env.AUDIT_AUTH_OFF_BASE_URL ?? "http://localhost:3130";
const SOURCE_DIR = path.resolve("docs/audit/2026-12-05");
const STATE_DIR = path.join(SOURCE_DIR, ".state");
const FIXTURES = JSON.parse(readFileSync(path.join(SOURCE_DIR, "fixtures.json"), "utf8"));
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
];

const phase = process.argv[2];
if (phase !== "before" && phase !== "after") {
  throw new Error("usage: round2.mjs <before|after> [--only a,b]");
}
const args = process.argv.slice(3);
const onlyNames = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const OUT_DIR = path.resolve("docs/audit/2026-12-07", phase);

const TOUR_DISMISSED = JSON.stringify({ status: "dismissed", resumeStopId: null });

function quiet(canvasId, sessionId) {
  return {
    "flock:tour-progress": TOUR_DISMISSED,
    ...(canvasId ? { [`flock:agent-review-prompt:${canvasId}`]: "no" } : {}),
    ...(sessionId ? { [`flock:brand-onboarding-dismissed:${sessionId}`]: "1" } : {}),
  };
}
const anonQuiet = quiet(BOOT.anonCanvasId, BOOT.anonSessionId);

async function settle(page, ms = 1500) {
  await page.waitForTimeout(ms);
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
}

async function openStudio(page, documentId, baseUrl = BASE_URL) {
  await page.goto(`${baseUrl}/studio?doc=${documentId}`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("draft-frames-canvas").or(page.getByTestId("editor-canvas")).first()
    .waitFor({ timeout: 90_000 });
  await settle(page, 3000);
}

/*
  Selects the deepest leaf that sits in a column of a multi-column row, so
  the shot shows the full Email > Section > Columns > Column > leaf path.
*/
async function selectNestedLeaf(page, leafType = "button") {
  return await page.evaluate((preferredType) => {
    const store = window.__flockEditorStore;
    if (store === undefined) {
      return null;
    }
    const doc = store.getState().doc;
    const blocks = Object.values(doc);
    function isInMultiColumn(block) {
      const column = doc[block.parentId];
      if (column === undefined || column.type !== "column") {
        return false;
      }
      const row = doc[column.parentId];
      return row !== undefined && row.childrenIds.length > 1;
    }
    const leaf =
      blocks.find((block) => block.type === preferredType && isInMultiColumn(block)) ??
      blocks.find((block) => block.childrenIds.length === 0 && isInMultiColumn(block));
    if (leaf === undefined) {
      return null;
    }
    store.getState().selectBlock(leaf.id);
    return { id: leaf.id, type: leaf.type };
  }, leafType);
}

async function selectParentColumn(page) {
  return await page.evaluate(() => {
    const store = window.__flockEditorStore;
    const state = store.getState();
    const selected = state.doc[state.selectedBlockId];
    if (selected === undefined) {
      return null;
    }
    state.selectBlock(selected.parentId);
    return selected.parentId;
  });
}

/*
  Two settled edits of the same button property trigger the related edits
  suggestion ("Make the other buttons match?").
*/
async function triggerRelatedEdits(page) {
  const plan = await page.evaluate(() => {
    const store = window.__flockEditorStore;
    const blocks = Object.values(store.getState().doc);
    const buttons = blocks.filter((block) => block.type === "button");
    if (buttons.length >= 3) {
      return { ids: buttons.map((block) => block.id), properties: { backgroundColor: "#e11d48" } };
    }
    const texts = blocks.filter((block) => block.type === "text");
    return { ids: texts.map((block) => block.id), properties: { textColor: "#e11d48" } };
  });
  if (plan.ids.length < 3) {
    throw new Error(`need 3 blocks of one type for related edits, found ${plan.ids.length}`);
  }
  for (const blockId of plan.ids.slice(0, 2)) {
    await page.evaluate(({ id, properties }) => {
      const store = window.__flockEditorStore;
      store.getState().selectBlock(id);
      store.getState().dispatch({ name: "updateBlockProperties", blockId: id, properties });
    }, { id: blockId, properties: plan.properties });
    await page.waitForTimeout(1500);
  }
  await page.waitForTimeout(3000);
}

function studio(name, setup, extra = {}) {
  return {
    name,
    storage: "anon.json",
    local: anonQuiet,
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId, extra.baseUrl ?? BASE_URL);
      if (setup !== undefined) {
        await setup(page);
        await settle(page);
      }
    },
    ...extra,
  };
}

function onFixture(name, fixture, setup, extra = {}) {
  return {
    name,
    storage: "anon.json",
    local: { ...quiet(fixture.canvasId, BOOT.anonSessionId), flock_enabled_agents: "[]" },
    run: async (page) => {
      await openStudio(page, fixture.documentId);
      if (setup !== undefined) {
        await setup(page);
        await settle(page);
      }
    },
    ...extra,
  };
}

function route(name, url, extra = {}) {
  return {
    name,
    storage: extra.storage ?? "anon.json",
    local: extra.local ?? anonQuiet,
    run: async (page) => {
      await page.goto(`${extra.baseUrl ?? BASE_URL}${url}`, { waitUntil: "domcontentloaded" });
      await settle(page, extra.wait ?? 5000);
      if (extra.setup !== undefined) {
        await extra.setup(page);
        await settle(page);
      }
    },
  };
}

const chatOpen = {
  ...anonQuiet,
  "flock:panel-preferences": JSON.stringify({ isChatPanelExpanded: true, isRightRailExpanded: true }),
};

const SCENARIOS = [
  /* studio chrome */
  studio("studio-default"),
  studio("studio-chat-open", undefined, { local: chatOpen }),
  studio("studio-toolbar-history", async (page) => {
    await page.getByTestId("history-open-button").first().click({ timeout: 15_000 });
  }),
  studio("studio-settings-menu", async (page) => {
    await page.getByTestId("settings-fab").first().click({ timeout: 15_000 });
  }),
  studio("studio-brand-menu", async (page) => {
    await page.getByTestId("theme-menu-trigger").first().click({ timeout: 15_000 });
  }),
  studio("studio-related-edits", triggerRelatedEdits),
  /* canvas chrome */
  onFixture("canvas-nested-leaf", FIXTURES.everyBlock, async (page) => {
    const selected = await selectNestedLeaf(page);
    if (selected === null) {
      throw new Error("no nested leaf in fixture");
    }
  }),
  onFixture("canvas-nested-column", FIXTURES.everyBlock, async (page) => {
    await selectNestedLeaf(page);
    await page.waitForTimeout(400);
    await selectParentColumn(page);
  }),
  onFixture("canvas-many-drafts", FIXTURES.manyDrafts),
  /* brand */
  route("brand-colors", "/brand/colors"),
  route("brand-fonts", "/brand/fonts"),
  route("brand-voice", "/brand/voice"),
  route("brand-image-style", "/brand/image-style"),
  route("brand-assets", "/brand/assets"),
  route("brand-starter", "/brand/email-design", { storage: "starter.json", local: { "flock:tour-progress": TOUR_DISMISSED } }),
  {
    name: "studio-brand-gate",
    storage: "nokit.json",
    local: { "flock:tour-progress": TOUR_DISMISSED },
    run: async (page) => {
      await page.goto(`${BASE_URL}/studio?doc=${BOOT.noKitDocumentId}`, { waitUntil: "domcontentloaded" });
      await settle(page, 8000);
    },
  },
  /* auth and dashboard */
  route("login", "/login", { storage: undefined, local: {} }),
  route("override", "/override", { storage: undefined, local: {} }),
  route("home", "/home", { storage: "many.json", local: { "flock:tour-progress": TOUR_DISMISSED } }),
  route("emails", "/emails", { storage: "many.json", local: { "flock:tour-progress": TOUR_DISMISSED } }),
  route("emails-account-menu", "/emails", {
    storage: "many.json",
    local: { "flock:tour-progress": TOUR_DISMISSED },
    setup: async (page) => {
      await page.getByTestId("account-menu-trigger").or(page.getByRole("button", { name: /account|save your work/i })).first().click({ timeout: 15_000 });
    },
  }),
  studio("studio-claim-popover", async (page) => {
    await page.getByTestId("claim-canvas-cta").or(page.getByRole("button", { name: /save your work|claim/i })).first().click({ timeout: 15_000 });
  }),
  {
    name: "demo",
    storage: undefined,
    local: { "flock:tour-progress": TOUR_DISMISSED },
    run: async (page) => {
      await page.goto(`${BASE_URL}/demo`, { waitUntil: "domcontentloaded" });
      await settle(page, 10_000);
    },
  },
];

async function capture(browser, scenario, viewport) {
  const contextOptions = { viewport, deviceScaleFactor: 1 };
  if (scenario.storage !== undefined) {
    contextOptions.storageState = path.join(STATE_DIR, scenario.storage);
  }
  const context = await browser.newContext(contextOptions);
  await context.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
  }, scenario.local ?? {});
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", (error) => consoleErrors.push(String(error).slice(0, 200)));
  const file = `${scenario.name}@${viewport.width}x${viewport.height}.png`;
  const entry = { name: scenario.name, viewport: `${viewport.width}x${viewport.height}`, file };
  try {
    await scenario.run(page);
  } catch (error) {
    entry.error = String(error).split("\n")[0].slice(0, 300);
  }
  try {
    await page.screenshot({ path: path.join(OUT_DIR, file) });
  } catch (error) {
    entry.screenshotError = String(error).slice(0, 200);
  }
  entry.pageErrors = consoleErrors;
  await context.close();
  return entry;
}

mkdirSync(OUT_DIR, { recursive: true });
const browser = await chromium.launch();
const results = [];
const selected = SCENARIOS.filter((scenario) => onlyNames === null || onlyNames.includes(scenario.name));
for (const scenario of selected) {
  for (const viewport of VIEWPORTS) {
    const entry = await capture(browser, scenario, viewport);
    results.push(entry);
    console.log(`${entry.error ? "ERR" : "ok "} ${entry.file}${entry.error ? ` ${entry.error}` : ""}`);
  }
}
await browser.close();
const manifestPath = path.join(OUT_DIR, "manifest.json");
let previous = [];
try {
  previous = JSON.parse(readFileSync(manifestPath, "utf8"));
} catch {
  previous = [];
}
const merged = [
  ...previous.filter((entry) => !results.some((fresh) => fresh.file === entry.file)),
  ...results,
];
writeFileSync(manifestPath, JSON.stringify(merged, null, 2));

/*
  Final before/after capture for the visual audit.

  One function per audit item. Every shot is light mode at 1440x900 (or
  1024x768 where the item says so) and deviceScaleFactor 2. A failing item
  is logged and the run moves on to the next one.

  Every item runs on the auth-on server (:3140 before, :3120 after): the
  auth-off server (:3130) hides "Save your work", which item 01 needs. The
  auth-off origins stay listed in SERVERS for items that may want them.
  Every server shares the local Convex backend, so the Dec 5 fixtures and
  storage states work on all of them.

  Usage:
    node e2e/audit/final.mjs <before|after> [--only 04,05]
  Output:
    ~/dev/sprioleau.dev/.flock-audit-round2/final/NN-item-<phase>.png
*/
import { mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

const phase = process.argv[2];
if (phase !== "before" && phase !== "after") {
  throw new Error("usage: final.mjs <before|after> [--only 04,05]");
}
const args = process.argv.slice(3);
const onlyIds = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;

const SERVERS = {
  before: { authOn: "http://localhost:3140", authOff: "http://localhost:3140" },
  after: { authOn: "http://localhost:3120", authOff: "http://localhost:3130" },
};
const BASE_URL = SERVERS[phase].authOn;
const CONVEX_URL = process.env.AUDIT_CONVEX_URL ?? "http://127.0.0.1:3212";

const SOURCE_DIR = path.resolve("docs/audit/2026-12-05");
const STATE_DIR = path.join(SOURCE_DIR, ".state");
const FIXTURES = JSON.parse(readFileSync(path.join(SOURCE_DIR, "fixtures.json"), "utf8"));
const BOOT = JSON.parse(readFileSync(path.join(STATE_DIR, "bootstrap.json"), "utf8"));
const OUT_DIR = path.join(os.homedir(), "dev/sprioleau.dev/.flock-audit-round2/final");

const DESKTOP = { width: 1440, height: 900 };
const LAPTOP = { width: 1024, height: 768 };

const TOUR_DISMISSED = JSON.stringify({ status: "dismissed", resumeStopId: null });
const AGENTS = {
  qa: { slug: "builtin/qa-reviewer", name: "QA Reviewer", color: "#9333ea" },
  tone: { slug: "builtin/tone-police", name: "Tone Police", color: "#e11d48" },
  styling: { slug: "builtin/styling-recommender", name: "Styling Recommender", color: "#0f766e" },
};
const CAPTURE_PATTERN_PREFIX = "final-capture-";

const convex = new ConvexHttpClient(CONVEX_URL);

function quiet(canvasId, sessionId) {
  return {
    theme: "light",
    "flock:tour-progress": TOUR_DISMISSED,
    ...(canvasId ? { [`flock:agent-review-prompt:${canvasId}`]: "no" } : {}),
    ...(sessionId ? { [`flock:brand-onboarding-dismissed:${sessionId}`]: "1" } : {}),
  };
}
const anonQuiet = quiet(BOOT.anonCanvasId, BOOT.anonSessionId);
const noAgents = { flock_enabled_agents: "[]" };

function panels({ isChatOpen, isRailOpen = true }) {
  return {
    "flock:panel-preferences": JSON.stringify({
      isChatPanelExpanded: isChatOpen,
      isRightRailExpanded: isRailOpen,
    }),
  };
}

async function hidePortal(page) {
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
}

async function settle(page, ms = 1500) {
  await page.waitForTimeout(ms);
  await hidePortal(page);
}

async function openStudio(page, documentId, baseUrl = BASE_URL) {
  await page.goto(`${baseUrl}/studio?doc=${documentId}`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("draft-frames-canvas").or(page.getByTestId("editor-canvas")).first()
    .waitFor({ timeout: 90_000 });
  /* The editor store hydrates a beat after the canvas mounts. */
  await page.waitForFunction(
    () => Object.keys(window.__flockEditorStore?.getState().doc ?? {}).length > 0,
    undefined,
    { timeout: 30_000 },
  ).catch(() => {});
  await settle(page, 3000);
}

async function openRoute(page, url, wait = 5000) {
  await page.goto(`${BASE_URL}${url}`, { waitUntil: "domcontentloaded" });
  await settle(page, wait);
}

/*
  Selects the deepest leaf that sits in a column of a multi-column row, so
  the breadcrumb shows the full Email > Section > Columns > Column > leaf.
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

async function selectFirstOfType(page, types) {
  return await page.evaluate((wanted) => {
    const store = window.__flockEditorStore;
    if (store === undefined) {
      return null;
    }
    const blocks = Object.values(store.getState().doc);
    for (const type of wanted) {
      const block = blocks.find((candidate) => candidate.type === type);
      if (block !== undefined) {
        store.getState().selectBlock(block.id);
        return { id: block.id, type: block.type };
      }
    }
    return null;
  }, types);
}

/*
  Scrolls the selected block into the middle of the viewport so the
  selection chrome is in the shot.
*/
async function revealSelected(page) {
  await page.evaluate(() => {
    const store = window.__flockEditorStore;
    const id = store?.getState().selectedBlockId;
    const element = id ? document.querySelector(`[data-block-id="${id}"]`) : null;
    element?.scrollIntoView({ block: "center", inline: "center" });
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

/*
  Agent presence is driven through the same public mutations the persona
  runner uses, so no model is called. Findings this script records carry a
  prefixed pattern key and are dismissed again afterwards.
*/
async function setAgentStatus(documentId, agent, status) {
  await convex.mutation(anyApi.personas.setPersonaStatus, { documentId, slug: agent.slug, status });
}

async function recordFinding({ documentId, agent, blockId, title, description }) {
  await convex.mutation(anyApi.personaFindings.recordFindings, {
    documentId,
    findings: [
      {
        personaSlug: agent.slug,
        personaName: agent.name,
        personaColor: agent.color,
        patternKey: `${CAPTURE_PATTERN_PREFIX}${agent.slug}-${Date.now()}`,
        title,
        description,
        targetBlockNames: ["the first block"],
        targetBlockIds: [blockId],
        ops: [],
        targetSnapshots: {},
      },
    ],
  });
}

async function resetAgents(documentId) {
  const rows = await convex.query(anyApi.personaFindings.listOpenFindings, { documentId });
  for (const row of rows) {
    if (row.patternKey.startsWith(CAPTURE_PATTERN_PREFIX) || row.patternKey.startsWith("presence-capture-")) {
      await convex.mutation(anyApi.personaFindings.dismissFinding, { findingId: row.findingId });
    }
  }
  for (const agent of Object.values(AGENTS)) {
    await setAgentStatus(documentId, agent, "idle");
  }
}

async function canvasBlockIds(page) {
  return await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="draft-frames-canvas"]') ?? document;
    return {
      firstBlockId: canvas.querySelector("[data-block-id]")?.getAttribute("data-block-id") ?? null,
      buttonBlockId: canvas.querySelector("[data-block-id^='btn_']")?.getAttribute("data-block-id") ?? null,
    };
  });
}

async function clickFirstVisible(page, locators, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const locator of locators) {
      const candidate = locator.first();
      if (await candidate.isVisible().catch(() => false)) {
        await candidate.click();
        return;
      }
    }
    await page.waitForTimeout(300);
  }
  throw new Error("none of the expected controls became visible");
}

async function boxOf(locator) {
  const box = await locator.first().boundingBox();
  if (box === null) {
    throw new Error("element has no box");
  }
  return box;
}

function padClip(box, viewport, pad = 24) {
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  return {
    x,
    y,
    width: Math.min(viewport.width - x, box.width + pad * 2),
    height: Math.min(viewport.height - y, box.height + pad * 2),
  };
}

function unionBox(boxes) {
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/*
  Each item returns nothing (full viewport shot) or { clip } to crop.
*/
const ITEMS = [
  {
    id: "01",
    name: "breadcrumb-pills",
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents, ...panels({ isChatOpen: false }) },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      let selected = await selectNestedLeaf(page);
      if (selected === null) {
        selected = await selectFirstOfType(page, ["button", "text", "heading"]);
      }
      if (selected === null) {
        throw new Error("nothing to select");
      }
      await page.waitForTimeout(600);
      await revealSelected(page);
      await settle(page);
    },
  },
  {
    id: "02",
    name: "library-focus",
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      await clickFirstVisible(page, [page.getByTestId("library-open-button")], 4000).catch(async () => {
        await page.getByTestId("theme-menu-trigger").first().click({ timeout: 10_000 });
        await page.getByTestId("brand-menu-library").first().click({ timeout: 10_000 });
      });
      const panel = page.getByTestId("library-panel").first();
      await panel.waitFor({ timeout: 15_000 });
      await page.waitForTimeout(2500);
      /* Tab until focus lands on something that holds an image in the grid. */
      for (let step = 0; step < 25; step += 1) {
        await page.keyboard.press("Tab");
        const isOnImage = await page.evaluate(() => {
          const active = document.activeElement;
          const panelElement = document.querySelector('[data-testid="library-panel"]');
          return Boolean(
            active && panelElement?.contains(active) && (active.querySelector("img") || active.tagName === "IMG"),
          );
        });
        if (isOnImage) {
          await settle(page, 600);
          return;
        }
      }
      throw new Error("focus never reached a library image");
    },
  },
  {
    id: "03",
    name: "presence-pill",
    storage: "anon.json",
    local: {
      ...anonQuiet,
      flock_enabled_agents: JSON.stringify(Object.values(AGENTS).map((agent) => agent.slug)),
    },
    run: async (page) => {
      const documentId = BOOT.anonDocumentId;
      await resetAgents(documentId);
      await openStudio(page, documentId);
      await page.getByTestId("persona-cursor-overlay").first().waitFor({ state: "attached", timeout: 30_000 })
        .catch(() => {});
      const { firstBlockId, buttonBlockId } = await canvasBlockIds(page);
      if (firstBlockId === null) {
        throw new Error("no blocks on the canvas");
      }
      await setAgentStatus(documentId, AGENTS.tone, "thinking");
      await recordFinding({
        documentId,
        agent: AGENTS.qa,
        blockId: buttonBlockId ?? firstBlockId,
        title: "Fix the button link",
        description: "Audit capture finding.",
      });
      /* Inside the finding dwell window, so the pointers are still parked. */
      await page.waitForTimeout(3500);
      await hidePortal(page);
    },
    cleanup: async () => {
      await resetAgents(BOOT.anonDocumentId);
    },
  },
  {
    id: "04",
    name: "pill-dock",
    viewport: LAPTOP,
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents, ...panels({ isChatOpen: true }) },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
    },
  },
  {
    id: "05",
    name: "toolbar-history",
    viewport: LAPTOP,
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents, ...panels({ isChatOpen: true }) },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      return { clip: { x: 0, y: 0, width: LAPTOP.width, height: 220 } };
    },
  },
  {
    id: "06",
    name: "overlays",
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      await page.getByTestId("history-open-button").first().click({ timeout: 15_000 });
      await page.getByTestId("replay-panel").first().waitFor({ timeout: 15_000 });
      await settle(page, 2500);
    },
  },
  {
    id: "07",
    name: "menus",
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      /*
        The settings cog is gone: show the canvas corner without it.
      */
      await settle(page, 1000);
    },
  },
  {
    id: "08",
    name: "related-edits",
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      await triggerRelatedEdits(page);
      await settle(page);
    },
  },
  {
    id: "09",
    name: "text-roles",
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents, ...panels({ isChatOpen: false, isRailOpen: true }) },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      const selected = await selectFirstOfType(page, ["button", "heading", "text"]);
      if (selected === null) {
        throw new Error("nothing to select");
      }
      await page.waitForTimeout(600);
      await revealSelected(page);
      await settle(page);
    },
  },
  {
    id: "10",
    name: "form-controls",
    storage: "anon.json",
    local: anonQuiet,
    run: async (page) => {
      await openRoute(page, "/brand/fonts");
      const editor = page.getByTestId("brand-kit-fonts-editor").first();
      await editor.waitFor({ timeout: 20_000 }).catch(() => {});
      /*
        Newer builds put a brand kit picker above the fonts, so target the
        Heading font select by name and fall back to the editor's first one.
      */
      const byName = page.getByRole("combobox", { name: /heading/i }).first();
      const trigger = (await byName.isVisible().catch(() => false))
        ? byName
        : editor.getByRole("combobox").first();
      await trigger.scrollIntoViewIfNeeded({ timeout: 15_000 });
      await trigger.click({ timeout: 15_000 });
      await settle(page, 1500);
    },
  },
  {
    id: "11",
    name: "dashboard-cards",
    storage: "many.json",
    local: { theme: "light", "flock:tour-progress": TOUR_DISMISSED },
    run: async (page) => {
      await openRoute(page, "/emails", 6000);
      await page.getByTestId("canvas-card").first().waitFor({ timeout: 20_000 });
      await settle(page, 2000);
    },
  },
  {
    id: "12",
    name: "copy",
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      await page.getByTestId("agent-collaborators-button").first().click({ timeout: 15_000 });
      /* Older builds open a menu first; the dialog sits behind "Choose agents". */
      const chooseAgents = page.getByRole("menuitem", { name: /choose agents/i }).first();
      if (await chooseAgents.isVisible({ timeout: 2000 }).catch(() => false)) {
        await chooseAgents.click();
      }
      await page.getByRole("dialog").first().waitFor({ timeout: 15_000 });
      await settle(page, 1200);
    },
  },
  {
    id: "13",
    name: "suggestions",
    storage: "anon.json",
    local: {
      ...anonQuiet,
      ...panels({ isChatOpen: true }),
      flock_enabled_agents: JSON.stringify([AGENTS.styling.slug, AGENTS.qa.slug]),
    },
    run: async (page) => {
      const documentId = BOOT.anonDocumentId;
      await resetAgents(documentId);
      await openStudio(page, documentId);
      const { firstBlockId, buttonBlockId } = await canvasBlockIds(page);
      if (firstBlockId === null) {
        throw new Error("no blocks on the canvas");
      }
      await recordFinding({
        documentId,
        agent: AGENTS.styling,
        blockId: firstBlockId,
        title: "Match the heading styles",
        description: "The two headings use different sizes. Make them match.",
      });
      await recordFinding({
        documentId,
        agent: AGENTS.qa,
        blockId: buttonBlockId ?? firstBlockId,
        title: "Fix the button link",
        description: "The button points to an empty link.",
      });
      await page.getByTestId("suggestions-tray").first().waitFor({ timeout: 20_000 });
      await settle(page, 4000);
    },
    cleanup: async () => {
      await resetAgents(BOOT.anonDocumentId);
    },
  },
  {
    id: "14",
    name: "a11y",
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents, ...panels({ isChatOpen: false, isRailOpen: false }) },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      await selectFirstOfType(page, ["button", "heading", "text"]);
      await page.waitForTimeout(600);
      /*
        Start the tab order just after the toolbar's last control, so the
        next stops are whatever follows it: the collapsed rail must not
        swallow focus there.
      */
      await page.getByTestId("history-open-button").first().focus();
      for (let step = 0; step < 3; step += 1) {
        await page.keyboard.press("Tab");
      }
      const focused = await page.evaluate(() => {
        const active = document.activeElement;
        return active ? `${active.tagName} ${active.getAttribute("aria-label") ?? active.textContent?.slice(0, 40)}` : null;
      });
      console.log(`   14 focus on: ${focused}`);
      await hidePortal(page);
    },
  },
  {
    id: "15",
    name: "new-draft-framing",
    storage: "anon.json",
    local: { ...anonQuiet, ...noAgents },
    run: async (page) => {
      await openStudio(page, BOOT.anonDocumentId);
      await clickFirstVisible(page, [
        page.getByRole("button", { name: /^new draft$/i }),
        page.getByTestId("draft-selector-trigger"),
      ]);
      const item = page.getByRole("menuitem", { name: /^new draft$/i });
      await item.first().waitFor({ timeout: 5_000 }).catch(() => {});
      if (await item.first().isVisible().catch(() => false)) {
        await item.first().click();
      }
      await settle(page, 4500);
    },
    /*
      Delete the draft this item just created (it is the active one), so
      repeated runs do not pile drafts onto the shared anon canvas.
    */
    after: async (page) => {
      const trigger = page.getByTestId("draft-selector-trigger").first();
      const activeName = (await trigger.textContent({ timeout: 10_000 }))?.trim() ?? "";
      if (!/^Draft \d+$/.test(activeName)) {
        throw new Error(`active draft is "${activeName}", not a new draft; left alone`);
      }
      await trigger.click({ timeout: 10_000 });
      await page.getByTestId("draft-menu-delete").first().click({ timeout: 10_000 });
      await page.getByTestId("draft-delete-confirm").first().click({ timeout: 10_000 });
      await page.waitForTimeout(2000);
    },
  },
  {
    id: "16",
    name: "full-width-previews",
    storage: "many.json",
    local: { theme: "light", "flock:tour-progress": TOUR_DISMISSED },
    run: async (page) => {
      await openRoute(page, "/emails", 6000);
      const cards = page.getByTestId("canvas-card");
      await cards.first().waitFor({ timeout: 20_000 });
      await settle(page, 2500);
      const boxes = [await boxOf(cards.nth(0))];
      if ((await cards.count()) > 1) {
        boxes.push(await boxOf(cards.nth(1)));
      }
      return { clip: padClip(unionBox(boxes), DESKTOP, 24) };
    },
  },
];

async function capture(browser, item) {
  const viewport = item.viewport ?? DESKTOP;
  const contextOptions = { viewport, deviceScaleFactor: 2, colorScheme: "light" };
  if (item.storage !== undefined) {
    contextOptions.storageState = path.join(STATE_DIR, item.storage);
  }
  const context = await browser.newContext(contextOptions);
  await context.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
  }, item.local ?? { theme: "light" });
  const page = await context.newPage();
  const file = `${item.id}-${item.name}-${phase}.png`;
  const entry = { id: item.id, file };
  try {
    const result = await item.run(page);
    await hidePortal(page);
    await page.screenshot({ path: path.join(OUT_DIR, file), ...(result?.clip ? { clip: result.clip } : {}) });
  } catch (error) {
    entry.error = String(error).split("\n")[0].slice(0, 300);
    await page.screenshot({ path: path.join(OUT_DIR, file) }).catch(() => {});
  }
  if (item.after !== undefined) {
    await item.after(page).catch((error) => {
      entry.cleanupError = String(error).split("\n")[0].slice(0, 200);
    });
  }
  if (item.cleanup !== undefined) {
    await item.cleanup().catch((error) => {
      entry.cleanupError = String(error).slice(0, 200);
    });
  }
  await context.close();
  return entry;
}

mkdirSync(OUT_DIR, { recursive: true });
const browser = await chromium.launch();
const results = [];
const selected = ITEMS.filter((item) => onlyIds === null || onlyIds.includes(item.id));
for (const item of selected) {
  let entry = await capture(browser, item);
  if (entry.error !== undefined) {
    console.log(`    retrying ${item.id}: ${entry.error}`);
    entry = await capture(browser, item);
  }
  results.push(entry);
  console.log(`${entry.error ? "ERR" : "ok "} ${entry.file}${entry.error ? ` ${entry.error}` : ""}`);
  if (entry.cleanupError !== undefined) {
    console.log(`    cleanup failed: ${entry.cleanupError}`);
  }
}
await browser.close();
const failed = results.filter((entry) => entry.error !== undefined);
console.log(`\n${phase}: ${results.length - failed.length}/${results.length} succeeded`);
if (failed.length > 0) {
  console.log(`failed: ${failed.map((entry) => entry.id).join(", ")}`);
}

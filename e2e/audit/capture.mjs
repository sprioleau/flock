/*
  Visual audit capture harness (Phase 1).

  Drives the local, KEYLESS capture servers through every route and studio
  state and writes:
    docs/audit/<date>/<route>/<state>@<width>x<height>.png
    docs/audit/<date>/manifest.json   (per shot: console errors, axe
                                        violations, floating-UI overlaps,
                                        off-screen controls)
    docs/audit/<date>/contact-sheets/<route>.png

  The capture servers hold no model, email or OpenRouter keys (see
  playwright.config.ts for why that is the line that matters), so nothing
  here can spend quota or send mail. Convex is the worktree's local
  deployment.

  Usage:
    node e2e/audit/capture.mjs [--only <route>] [--state <substring>]
  Env:
    AUDIT_BASE_URL          keyless server, auth on   (default :3120)
    AUDIT_AUTH_OFF_BASE_URL keyless server, auth off  (default :3130)
    AUDIT_OUT               output dir (default docs/audit/2026-12-05)
*/
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const BASE_URL = process.env.AUDIT_BASE_URL ?? "http://localhost:3120";
const AUTH_OFF_BASE_URL = process.env.AUDIT_AUTH_OFF_BASE_URL ?? "http://localhost:3130";
const OUT_DIR = path.resolve(process.env.AUDIT_OUT ?? "docs/audit/2026-12-05");
const STATE_DIR = path.join(OUT_DIR, ".state");
const AXE_SOURCE = readFileSync(
  path.resolve("node_modules/.pnpm/axe-core@4.12.1/node_modules/axe-core/axe.min.js"),
  "utf8",
);
const FIXTURES = JSON.parse(readFileSync(path.join(OUT_DIR, "fixtures.json"), "utf8"));

const PRIMARY_VIEWPORT = { width: 1440, height: 900 };
const SECONDARY_VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
];

const args = process.argv.slice(2);
const onlyRoutes = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
/* Parallel runs write their own manifest part; --sheets-only merges them. */
const manifestPart = args.includes("--part") ? args[args.indexOf("--part") + 1] : null;
const isSheetsOnly = args.includes("--sheets-only");
const onlyState = args.includes("--state") ? args[args.indexOf("--state") + 1] : null;

mkdirSync(STATE_DIR, { recursive: true });

const TOUR_DISMISSED = JSON.stringify({ status: "dismissed", resumeStopId: null });

/* ------------------------------------------------------------------ */
/* Page helpers                                                        */
/* ------------------------------------------------------------------ */

async function hideDevChrome(page) {
  await page
    .addStyleTag({ content: "nextjs-portal{display:none!important}" })
    .catch(() => {});
}

async function settle(page, ms = 1200) {
  await page.waitForTimeout(ms);
  await hideDevChrome(page);
}

async function openStudio(page, documentId, { baseUrl = BASE_URL } = {}) {
  await page.goto(`${baseUrl}/studio?doc=${documentId}`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("draft-frames-canvas").or(page.getByTestId("editor-canvas")).first()
    .waitFor({ timeout: 90_000 });
  await settle(page, 2500);
}

async function selectBlockOfType(page, type) {
  return await page.evaluate((blockType) => {
    const store = window.__flockEditorStore;
    if (store === undefined) {
      return false;
    }
    const entry = Object.values(store.getState().doc).find((block) => block.type === blockType);
    if (entry === undefined) {
      return false;
    }
    store.getState().selectBlock(entry.id);
    return true;
  }, type);
}

async function clickTestId(page, testId, options = {}) {
  await page.getByTestId(testId).first().click({ timeout: 15_000, ...options });
}

async function clickButton(page, name) {
  await page.getByRole("button", { name }).first().click({ timeout: 15_000 });
}

async function clickMenuItem(page, name) {
  await page.getByRole("menuitem", { name }).first().click({ timeout: 15_000 });
}

/* ------------------------------------------------------------------ */
/* Per-shot checks                                                     */
/* ------------------------------------------------------------------ */

async function runAxe(page) {
  try {
    await page.addScriptTag({ content: AXE_SOURCE });
    return await page.evaluate(async () => {
      const result = await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
        resultTypes: ["violations"],
      });
      return result.violations.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        count: violation.nodes.length,
        targets: violation.nodes.slice(0, 3).map((node) => node.target.join(" ")),
      }));
    });
  } catch (error) {
    return [{ id: "axe-failed", impact: null, count: 0, targets: [String(error).slice(0, 200)] }];
  }
}

/*
  Floating UI: fixed elements, and absolute/sticky ones with a z-index,
  that are visible and smaller than half the viewport (so scrims and
  full-bleed layers are skipped). Pairs that overlap by more than 16px²
  and are not nested are reported, plus floating controls that poke
  outside the viewport.
*/
async function checkFloatingUi(page) {
  return await page.evaluate(() => {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const describe = (element) => {
      const testId = element.closest("[data-testid]")?.getAttribute("data-testid");
      const label = element.getAttribute("aria-label");
      const role = element.getAttribute("role");
      return (
        testId ??
        label ??
        (role !== null ? `[role=${role}]` : null) ??
        `${element.tagName.toLowerCase()}.${String(element.className).split(" ").slice(0, 3).join(".")}`
      );
    };
    const floating = [];
    for (const element of document.querySelectorAll("body *")) {
      const style = getComputedStyle(element);
      const isFloating =
        style.position === "fixed" ||
        ((style.position === "absolute" || style.position === "sticky") &&
          style.zIndex !== "auto" &&
          Number(style.zIndex) >= 10);
      if (!isFloating || style.visibility === "hidden" || style.display === "none") {
        continue;
      }
      if (Number(style.opacity) === 0 || style.pointerEvents === "none") {
        continue;
      }
      const rect = element.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) {
        continue;
      }
      if (rect.width * rect.height > viewportWidth * viewportHeight * 0.5) {
        continue;
      }
      if (element.closest("nextjs-portal") !== null) {
        continue;
      }
      floating.push({ element, rect });
    }
    /* Keep the outermost floating element of each nested chain. */
    const roots = floating.filter(
      (candidate) =>
        !floating.some(
          (other) => other !== candidate && other.element.contains(candidate.element),
        ),
    );
    const overlaps = [];
    for (let i = 0; i < roots.length; i += 1) {
      for (let j = i + 1; j < roots.length; j += 1) {
        const a = roots[i].rect;
        const b = roots[j].rect;
        const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (width > 4 && height > 4) {
          overlaps.push({
            a: describe(roots[i].element),
            b: describe(roots[j].element),
            area: Math.round(width * height),
          });
        }
      }
    }
    const offscreen = roots
      .filter(
        ({ rect }) =>
          rect.left < -2 || rect.top < -2 || rect.right > viewportWidth + 2 || rect.bottom > viewportHeight + 2,
      )
      .map(({ element, rect }) => ({
        element: describe(element),
        rect: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.right), Math.round(rect.bottom)],
      }));
    return { floatingCount: roots.length, overlaps, offscreen };
  });
}

/* ------------------------------------------------------------------ */
/* Bootstrap: storage states for the visitor kinds                     */
/* ------------------------------------------------------------------ */

async function readLocal(page, key) {
  return await page.evaluate((storageKey) => window.localStorage.getItem(storageKey), key);
}

async function bootstrap(browser) {
  const statePath = path.join(STATE_DIR, "bootstrap.json");
  if (existsSync(statePath)) {
    return JSON.parse(readFileSync(statePath, "utf8"));
  }
  const result = { brands: {} };

  /* Anonymous visitor on the Patagonia demo canvas. */
  {
    const context = await browser.newContext({ viewport: PRIMARY_VIEWPORT });
    await context.addInitScript((tour) => localStorage.setItem("flock:tour-progress", tour), TOUR_DISMISSED);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/start?brand=patagonia`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/studio\?doc=/, { timeout: 120_000 });
    result.anonDocumentId = new URL(page.url()).searchParams.get("doc");
    await page.getByTestId("draft-frames-canvas").waitFor({ timeout: 90_000 });
    result.anonSessionId = await readLocal(page, "flock_session_id");
    result.anonCanvasId = await page.evaluate(() => window.__flockEditorStore?.getState().canvasId);
    await context.storageState({ path: path.join(STATE_DIR, "anon.json") });
    await context.close();
  }

  /* Anonymous visitor with many canvases: fresh drafts from bare /studio. */
  {
    const context = await browser.newContext({ viewport: PRIMARY_VIEWPORT });
    await context.addInitScript((tour) => localStorage.setItem("flock:tour-progress", tour), TOUR_DISMISSED);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/start?brand=allbirds`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/studio\?doc=/, { timeout: 120_000 });
    for (let index = 0; index < 7; index += 1) {
      await page.goto(`${BASE_URL}/studio`, { waitUntil: "domcontentloaded" });
      await page.waitForURL(/\/studio\?doc=/, { timeout: 60_000 });
      await page.waitForTimeout(1500);
    }
    result.manySessionId = await readLocal(page, "flock_session_id");
    await context.storageState({ path: path.join(STATE_DIR, "many.json") });
    await context.close();
  }

  /* A fresh studio draft with no brand kit: the onboarding gate. */
  {
    const context = await browser.newContext({ viewport: PRIMARY_VIEWPORT });
    await context.addInitScript((tour) => localStorage.setItem("flock:tour-progress", tour), TOUR_DISMISSED);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/studio`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/studio\?doc=/, { timeout: 120_000 });
    result.noKitDocumentId = new URL(page.url()).searchParams.get("doc");
    result.noKitSessionId = await readLocal(page, "flock_session_id");
    await context.storageState({ path: path.join(STATE_DIR, "nokit.json") });
    await context.close();
  }

  /* A visitor who started a starter kit (no website). */
  {
    const context = await browser.newContext({ viewport: PRIMARY_VIEWPORT });
    await context.addInitScript((tour) => localStorage.setItem("flock:tour-progress", tour), TOUR_DISMISSED);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/studio`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/studio\?doc=/, { timeout: 120_000 });
    result.starterDocumentId = new URL(page.url()).searchParams.get("doc");
    await page.getByTestId("brand-onboarding-no-website").click({ timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(1500);
    /* Pick the first curated look, which seeds the starter kit. */
    const archetype = page.getByTestId("brand-onboarding-gate").getByRole("button").filter({ hasNotText: /website|continue|back/i }).first();
    await archetype.click({ timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(4000);
    result.starterSessionId = await readLocal(page, "flock_session_id");
    await context.storageState({ path: path.join(STATE_DIR, "starter.json") });
    await context.close();
  }

  writeFileSync(statePath, JSON.stringify(result, null, 2));
  return result;
}

/* ------------------------------------------------------------------ */
/* Scenarios                                                           */
/* ------------------------------------------------------------------ */

function buildScenarios(boot) {
  const anon = { storage: "anon.json" };
  const quiet = (canvasId, sessionId) => ({
    "flock:tour-progress": TOUR_DISMISSED,
    ...(canvasId ? { [`flock:agent-review-prompt:${canvasId}`]: "no" } : {}),
    ...(sessionId ? { [`flock:brand-onboarding-dismissed:${sessionId}`]: "1" } : {}),
  });
  const anonQuiet = quiet(boot.anonCanvasId, boot.anonSessionId);
  const fixtureQuiet = (canvasId) => ({
    ...quiet(canvasId, boot.anonSessionId),
    flock_enabled_agents: "[]",
  });
  const studio = (state, setup, extra = {}) => ({
    route: "studio",
    state,
    ...anon,
    local: anonQuiet,
    run: async (page) => {
      await openStudio(page, boot.anonDocumentId);
      if (setup !== undefined) {
        await setup(page);
        await settle(page);
      }
    },
    ...extra,
  });
  const onFixture = (state, fixture, setup, extra = {}) => ({
    route: "studio",
    state,
    ...anon,
    local: fixtureQuiet(fixture.canvasId),
    run: async (page) => {
      await openStudio(page, fixture.documentId);
      if (setup !== undefined) {
        await setup(page);
        await settle(page);
      }
    },
    ...extra,
  });

  const scenarios = [];

  /* / : where each visitor lands */
  scenarios.push({
    route: "root",
    state: "signed-out-lands",
    core: true,
    run: async (page) => {
      await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
      await page.waitForURL(/\/studio|\/start|\/login|\/dashboard/, { timeout: 120_000 });
      await settle(page, 6000);
    },
  });
  scenarios.push({
    route: "root",
    state: "anonymous-lands",
    ...anon,
    local: anonQuiet,
    run: async (page) => {
      await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
      await settle(page, 8000);
    },
  });
  scenarios.push({
    route: "root",
    state: "auth-off-lands",
    run: async (page) => {
      await page.goto(`${AUTH_OFF_BASE_URL}/`, { waitUntil: "domcontentloaded" });
      await settle(page, 6000);
    },
  });

  /* /start */
  scenarios.push({
    route: "start",
    state: "loading",
    core: true,
    run: async (page) => {
      await page.routeWebSocket(/127\.0\.0\.1:3212/, () => {
        /* never connect: the page stays on its loading state */
      });
      await page.goto(`${BASE_URL}/start?brand=patagonia`, { waitUntil: "domcontentloaded" });
      await settle(page, 2500);
    },
  });
  scenarios.push({
    route: "start",
    state: "error",
    run: async (page) => {
      await page.routeWebSocket(/127\.0\.0\.1:3212/, (socket) => socket.close());
      await page.goto(`${BASE_URL}/start?brand=patagonia`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Try again" }).waitFor({ timeout: 60_000 }).catch(() => {});
      await settle(page);
    },
  });
  for (const brand of ["patagonia", "allbirds", "starbucks"]) {
    scenarios.push({
      route: "start",
      state: `brand-${brand}`,
      core: brand === "starbucks",
      local: { "flock:tour-progress": TOUR_DISMISSED },
      run: async (page) => {
        await page.goto(`${BASE_URL}/start?brand=${brand}`, { waitUntil: "domcontentloaded" });
        await page.waitForURL(/\/studio\?doc=/, { timeout: 120_000 });
        await page.getByTestId("draft-frames-canvas").waitFor({ timeout: 90_000 });
        await settle(page, 4000);
      },
    });
  }

  /* /login */
  const login = (state, setup, core = false) => ({
    route: "login",
    state,
    core,
    run: async (page) => {
      if (setup?.before !== undefined) {
        await setup.before(page);
      }
      await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
      await page.locator("#login-email").waitFor({ timeout: 60_000 });
      if (setup?.after !== undefined) {
        await setup.after(page);
      }
      await settle(page);
    },
  });
  scenarios.push(login("empty", undefined, true));
  scenarios.push(
    login("error-empty-email", {
      after: async (page) => clickButton(page, "Continue with email"),
    }),
  );
  scenarios.push(
    login("sending", {
      before: async (page) =>
        page.route(/sign-in\/magic-link/, () => {
          /* hold the request open */
        }),
      after: async (page) => {
        await page.locator("#login-email").fill("sam@example.com");
        await clickButton(page, "Continue with email");
      },
    }),
  );
  scenarios.push(
    login("sent", {
      before: async (page) =>
        page.route(/sign-in\/magic-link/, (route) =>
          route.fulfill({ status: 200, contentType: "application/json", body: '{"status":true}' }),
        ),
      after: async (page) => {
        await page.locator("#login-email").fill("sam@example.com");
        await clickButton(page, "Continue with email");
        await page.getByText("Check your inbox").waitFor({ timeout: 15_000 }).catch(() => {});
      },
    }, true),
  );
  scenarios.push(
    login("error-server", {
      before: async (page) =>
        page.route(/sign-in\/magic-link/, (route) =>
          route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"boom"}' }),
        ),
      after: async (page) => {
        await page.locator("#login-email").fill("sam@example.com");
        await clickButton(page, "Continue with email");
        await page.locator("#login-error").waitFor({ timeout: 15_000 }).catch(() => {});
      },
    }),
  );

  /* /dashboard */
  const dashboard = (state, storage, core = false, baseUrl = BASE_URL) => ({
    route: "dashboard",
    state,
    core,
    ...(storage !== null ? { storage } : {}),
    local: { "flock:tour-progress": TOUR_DISMISSED },
    run: async (page) => {
      await page.goto(`${baseUrl}/dashboard`, { waitUntil: "domcontentloaded" });
      await settle(page, 5000);
    },
  });
  scenarios.push(dashboard("signed-out", null));
  scenarios.push(dashboard("anonymous-few", "anon.json", true));
  scenarios.push(dashboard("anonymous-many", "many.json", true));
  scenarios.push(dashboard("auth-off", null, false, AUTH_OFF_BASE_URL));
  scenarios.push({
    ...dashboard("card-menu", "many.json"),
    run: async (page) => {
      await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("canvas-card").first().hover({ timeout: 30_000 });
      await clickTestId(page, "canvas-card-menu-trigger");
      await settle(page);
    },
  });
  scenarios.push({
    ...dashboard("rename-dialog", "many.json"),
    run: async (page) => {
      await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("canvas-card").first().hover({ timeout: 30_000 });
      await clickTestId(page, "canvas-card-menu-trigger");
      await clickMenuItem(page, "Rename");
      await settle(page);
    },
  });
  scenarios.push({
    ...dashboard("delete-dialog", "many.json"),
    run: async (page) => {
      await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("canvas-card").first().hover({ timeout: 30_000 });
      await clickTestId(page, "canvas-card-menu-trigger");
      await clickMenuItem(page, "Delete");
      await settle(page);
    },
  });
  scenarios.push({
    ...dashboard("user-menu", "anon.json"),
    run: async (page) => {
      await page.goto(`${BASE_URL}/dashboard`, { waitUntil: "domcontentloaded" });
      await clickTestId(page, "account-menu-trigger");
      await settle(page);
    },
  });

  /* /brand */
  const brandSections = ["email-design", "identity", "colors", "fonts", "voice", "links", "image-style", "assets"];
  for (const section of brandSections) {
    scenarios.push({
      route: "brand",
      state: `scanned-${section}`,
      core: section === "email-design" || section === "colors",
      storage: "anon.json",
      local: anonQuiet,
      run: async (page) => {
        await page.goto(`${BASE_URL}/brand/${section}`, { waitUntil: "domcontentloaded" });
        await settle(page, 5000);
      },
    });
  }
  for (const section of ["email-design", "colors", "voice"]) {
    scenarios.push({
      route: "brand",
      state: `starter-${section}`,
      storage: "starter.json",
      local: { "flock:tour-progress": TOUR_DISMISSED },
      run: async (page) => {
        await page.goto(`${BASE_URL}/brand/${section}`, { waitUntil: "domcontentloaded" });
        await settle(page, 5000);
      },
    });
  }
  for (const section of ["email-design", "colors"]) {
    scenarios.push({
      route: "brand",
      state: `no-kit-${section}`,
      storage: "nokit.json",
      local: { "flock:tour-progress": TOUR_DISMISSED },
      run: async (page) => {
        await page.goto(`${BASE_URL}/brand/${section}`, { waitUntil: "domcontentloaded" });
        await settle(page, 5000);
      },
    });
  }

  /* /demo narration */
  const demo = (state, advance, core = false) => ({
    route: "demo",
    state,
    core,
    local: {},
    run: async (page) => {
      await page.goto(`${BASE_URL}/demo`, { waitUntil: "domcontentloaded" });
      await page.waitForURL(/\/studio\?doc=/, { timeout: 120_000 });
      await page.getByTestId("demo-run-panel").waitFor({ timeout: 60_000 });
      if (advance !== undefined) {
        await advance(page);
      }
      await settle(page, 1500);
    },
  });
  scenarios.push(demo("step-1-watching", async (page) => page.waitForTimeout(3000), true));
  scenarios.push(
    demo("step-1-done", async (page) => {
      await page.getByTestId("demo-next").and(page.locator(":not([disabled])")).waitFor({ timeout: 120_000 });
    }),
  );
  scenarios.push(
    demo("step-2-recommendations", async (page) => {
      await page.getByTestId("demo-next").and(page.locator(":not([disabled])")).waitFor({ timeout: 120_000 });
      await clickTestId(page, "demo-next");
      await page.waitForTimeout(2000);
    }),
  );
  scenarios.push(
    demo("step-3-comments", async (page) => {
      await page.getByTestId("demo-next").and(page.locator(":not([disabled])")).waitFor({ timeout: 120_000 });
      await clickTestId(page, "demo-next");
      await page.waitForTimeout(1500);
      for (let index = 0; index < 4; index += 1) {
        const card = page.getByTestId("demo-recommendation").first();
        if (!(await card.isVisible().catch(() => false))) {
          break;
        }
        await card.getByRole("button", { name: /dismiss|not now|skip/i }).first().click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(800);
      }
      await page.getByTestId("demo-next").and(page.locator(":not([disabled])")).waitFor({ timeout: 30_000 }).catch(() => {});
      await clickTestId(page, "demo-next").catch(() => {});
      await page.waitForTimeout(1500);
    }),
  );

  /* /override */
  scenarios.push({
    route: "override",
    state: "default",
    core: true,
    run: async (page) => {
      await page.goto(`${BASE_URL}/override`, { waitUntil: "domcontentloaded" });
      await settle(page, 4000);
    },
  });

  /* /studio: visitor */
  scenarios.push(studio("visitor-anonymous-default", undefined, { core: true }));
  scenarios.push({
    route: "studio",
    state: "visitor-auth-off",
    core: true,
    local: { "flock:tour-progress": TOUR_DISMISSED, flock_enabled_agents: "[]" },
    run: async (page) => {
      await openStudio(page, boot.anonDocumentId, { baseUrl: AUTH_OFF_BASE_URL });
    },
  });

  /* canvas */
  scenarios.push(onFixture("canvas-single-draft-every-block", FIXTURES.everyBlock, undefined, { core: true }));
  scenarios.push(onFixture("canvas-many-drafts-in-groups", FIXTURES.manyDrafts, undefined, { core: true }));
  scenarios.push(
    onFixture("canvas-many-drafts-zoomed-out", FIXTURES.manyDrafts, async (page) => {
      for (let index = 0; index < 4; index += 1) {
        await clickTestId(page, "canvas-zoom-out");
      }
    }),
  );

  /* brand states in the studio */
  scenarios.push({
    route: "studio",
    state: "brand-no-kit-onboarding-gate",
    core: true,
    storage: "nokit.json",
    local: { "flock:tour-progress": TOUR_DISMISSED },
    run: async (page) => {
      await page.goto(`${BASE_URL}/studio?doc=${boot.noKitDocumentId}`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("brand-onboarding-gate").waitFor({ timeout: 90_000 });
      await settle(page, 1500);
    },
  });
  scenarios.push({
    route: "studio",
    state: "brand-no-kit-gate-archetypes",
    storage: "nokit.json",
    local: { "flock:tour-progress": TOUR_DISMISSED },
    run: async (page) => {
      await page.goto(`${BASE_URL}/studio?doc=${boot.noKitDocumentId}`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("brand-onboarding-gate").waitFor({ timeout: 90_000 });
      await clickTestId(page, "brand-onboarding-no-website");
      await settle(page, 1500);
    },
  });
  scenarios.push({
    route: "studio",
    state: "brand-starter-kit",
    storage: "starter.json",
    local: { "flock:tour-progress": TOUR_DISMISSED, flock_enabled_agents: "[]" },
    run: async (page) => {
      await openStudio(page, boot.starterDocumentId);
    },
  });

  /* panels */
  scenarios.push(
    studio("panel-chat-open", undefined, {
      core: true,
      local: { ...anonQuiet, "flock:panel-preferences": JSON.stringify({ isChatPanelExpanded: true, isRightRailExpanded: true }) },
    }),
  );
  scenarios.push(
    studio("panel-right-rail-collapsed", undefined, {
      local: { ...anonQuiet, "flock:panel-preferences": JSON.stringify({ isChatPanelExpanded: false, isRightRailExpanded: false }) },
    }),
  );
  scenarios.push(studio("panel-section-gallery", async (page) => clickTestId(page, "open-section-gallery")));
  scenarios.push(onFixture("panel-properties-document", FIXTURES.everyBlock, async (page) => clickTestId(page, "right-rail-tab-properties")));
  for (const blockType of ["section", "heading", "text", "button", "image", "logo", "divider", "spacer", "columns", "link", "code", "socialLinks"]) {
    scenarios.push(
      onFixture(`panel-properties-${blockType}`, FIXTURES.everyBlock, async (page) => {
        const isSelected = await selectBlockOfType(page, blockType);
        if (!isSelected) {
          throw new Error(`no ${blockType} block in the fixture`);
        }
      }, { core: blockType === "text" }),
    );
  }

  /* overlays: menus */
  scenarios.push(studio("menu-brand", async (page) => clickTestId(page, "theme-menu-trigger"), { core: true }));
  scenarios.push(studio("panel-agents", async (page) => clickTestId(page, "suggestion-inbox-button")));
  scenarios.push(studio("menu-draft-selector", async (page) => clickTestId(page, "draft-selector-trigger")));
  scenarios.push(studio("menu-settings-fab", async (page) => clickTestId(page, "settings-fab")));
  scenarios.push(studio("menu-demo-brand-switcher", async (page) => clickTestId(page, "demo-brand-switcher")));
  scenarios.push(studio("menu-claim-more-options", async (page) => clickButton(page, "More canvas options")));
  scenarios.push(studio("menu-account", async (page) => clickTestId(page, "account-menu-trigger")));
  scenarios.push(
    onFixture("menu-group-move-draft", FIXTURES.manyDrafts, async (page) => {
      await page.getByTestId("draft-group-move-trigger").first().click({ timeout: 15_000, force: true });
    }),
  );
  scenarios.push(
    onFixture("menu-bubble-text-format", FIXTURES.everyBlock, async (page) => {
      await page.evaluate(() => {
        const store = window.__flockEditorStore;
        const block = Object.values(store.getState().doc).find((entry) => entry.type === "text");
        store.getState().selectBlock(block.id);
        store.getState().startTextEditing(block.id);
      });
      await page.waitForTimeout(800);
      await page.keyboard.press("Meta+a");
    }),
  );
  scenarios.push(
    onFixture("menu-quick-prompt", FIXTURES.everyBlock, async (page) => {
      await selectBlockOfType(page, "heading");
      await page.locator("body").press("/");
    }),
  );

  /* overlays: popovers */
  scenarios.push(studio("popover-self-presence", async (page) => clickTestId(page, "presence-avatar-self")));
  scenarios.push(
    studio("popover-persona-hover-card", async (page) => {
      await page.locator('[data-testid="presence-avatar"][data-presence-user^="persona"]').first().hover({ timeout: 15_000 });
      await page.getByTestId("persona-hover-card").waitFor({ timeout: 10_000 });
    }),
  );
  scenarios.push(studio("popover-claim-canvas", async (page) => clickButton(page, "Claim this canvas")));
  scenarios.push(
    onFixture("popover-color-picker", FIXTURES.everyBlock, async (page) => {
      await clickTestId(page, "right-rail-tab-properties");
      await page.getByTestId("color-picker-trigger").first().click({ timeout: 15_000 });
    }),
  );
  scenarios.push(
    onFixture("popover-comment-thread", FIXTURES.review, async (page) => {
      await page.locator('[data-testid^="comment-pin-"]').first().click({ timeout: 15_000 });
    }),
  );
  scenarios.push(
    studio("popover-library-import-url", async (page) => {
      await clickTestId(page, "theme-menu-trigger");
      await clickTestId(page, "brand-menu-library");
      await clickTestId(page, "library-import-url-button");
    }),
  );

  /* overlays: sheets */
  scenarios.push(
    studio("sheet-brand-kit", async (page) => {
      await clickTestId(page, "theme-menu-trigger");
      await clickTestId(page, "brand-menu-brand-kit");
      await page.getByTestId("brand-kit-panel").waitFor({ timeout: 15_000 });
    }, { core: true }),
  );
  scenarios.push(
    studio("sheet-history", async (page) => {
      await clickTestId(page, "history-open-button");
      await page.getByTestId("history-panel").waitFor({ timeout: 15_000 });
    }),
  );
  scenarios.push(
    studio("sheet-history-preview", async (page) => {
      await clickTestId(page, "history-open-button");
      await page.getByTestId("history-row").nth(1).click({ timeout: 15_000 });
    }),
  );
  scenarios.push(
    studio("sheet-replay", async (page) => clickTestId(page, "replay-open-button"), {
      local: { ...anonQuiet, "flock:app-settings": JSON.stringify({ isTimeTravelReplayEnabled: true, isOpInspectorEnabled: true, isSuggestionsEnabled: true, chatProviderId: null }) },
    }),
  );
  scenarios.push(
    studio("sheet-op-inspector", async (page) => clickTestId(page, "inspector-open-button"), {
      local: { ...anonQuiet, "flock:app-settings": JSON.stringify({ isTimeTravelReplayEnabled: true, isOpInspectorEnabled: true, isSuggestionsEnabled: true, chatProviderId: null }) },
    }),
  );

  /* overlays: dialogs */
  scenarios.push(
    studio("dialog-library", async (page) => {
      await clickTestId(page, "theme-menu-trigger");
      await clickTestId(page, "brand-menu-library");
      await page.getByTestId("library-panel").waitFor({ timeout: 15_000 });
    }, { core: true }),
  );
  scenarios.push(
    studio("dialog-html-import", async (page) => {
      await clickTestId(page, "theme-menu-trigger");
      await clickTestId(page, "brand-menu-html-import");
    }),
  );
  scenarios.push(
    studio("dialog-agents", async (page) => {
      await clickTestId(page, "suggestion-inbox-button");
      await clickTestId(page, "agents-tab-agents");
      await page.getByTestId("agents-roster-tab").getByRole("button", { name: /settings$/ }).first().click();
      await page.getByTestId("persona-picker").waitFor({ timeout: 15_000 });
    }, { core: true }),
  );
  scenarios.push(
    studio("dialog-agents-create", async (page) => {
      await clickTestId(page, "suggestion-inbox-button");
      await clickTestId(page, "agents-tab-agents");
      await clickTestId(page, "agents-create-button");
    }),
  );
  scenarios.push(
    studio("panel-agents-suggestions", async (page) => {
      await clickTestId(page, "suggestion-inbox-button");
      await page.getByTestId("agents-panel").waitFor({ timeout: 15_000 });
    }),
  );
  scenarios.push(
    onFixture("panel-agents-with-findings", FIXTURES.review, async (page) => {
      await clickTestId(page, "suggestion-inbox-button");
      await page.getByTestId("agents-panel").waitFor({ timeout: 15_000 });
    }),
  );
  scenarios.push(
    onFixture("dialog-comments-review", FIXTURES.review, async (page) => clickTestId(page, "comments-review-trigger"), { core: true }),
  );
  scenarios.push(
    studio("dialog-draft-ideate", async (page) => {
      await clickTestId(page, "draft-selector-trigger");
      await clickTestId(page, "draft-menu-generate");
    }),
  );
  scenarios.push(
    studio("dialog-draft-delete", async (page) => {
      await clickTestId(page, "draft-selector-trigger");
      await clickTestId(page, "draft-menu-delete");
    }),
  );
  scenarios.push(
    onFixture("dialog-group-delete", FIXTURES.manyDrafts, async (page) => {
      await page.getByTestId("draft-group-delete").first().click({ timeout: 15_000, force: true });
    }),
  );
  scenarios.push(studio("dialog-saved-sections", async (page) => clickTestId(page, "open-saved-sections-manager")));
  scenarios.push(
    studio("dialog-brand-apply", async (page) => {
      await clickTestId(page, "theme-menu-trigger");
      await clickTestId(page, "brand-menu-brand-kit");
      await clickTestId(page, "brand-kit-update-drafts-button");
    }),
  );
  scenarios.push(
    studio("dialog-history-restore", async (page) => {
      await clickTestId(page, "history-open-button");
      await page.getByTestId("history-row").nth(1).click({ timeout: 15_000 });
      await clickTestId(page, "history-restore-button");
    }),
  );
  scenarios.push(
    studio("dialog-image-lightbox", async (page) => {
      await clickTestId(page, "theme-menu-trigger");
      await clickTestId(page, "brand-menu-brand-kit");
      await page.getByRole("button", { name: "View logo larger" }).first().click({ timeout: 15_000 });
    }),
  );
  scenarios.push(
    studio("dialog-library-delete", async (page) => {
      await clickTestId(page, "theme-menu-trigger");
      await clickTestId(page, "brand-menu-library");
      await page.getByRole("button", { name: /^Delete / }).first().click({ timeout: 15_000, force: true });
    }),
  );
  scenarios.push(
    studio("dialog-brand-theme-delete", async (page) => {
      await clickTestId(page, "theme-menu-trigger");
      await clickTestId(page, "brand-menu-brand-kit");
      await page.locator('[data-testid^="brand-theme-delete-"]').first().click({ timeout: 15_000, force: true });
    }),
  );

  /* activity */
  scenarios.push(
    studio("activity-review-prompt", async (page) => {
      await page.getByTestId("agent-review-prompt").waitFor({ timeout: 20_000 });
    }, { local: { "flock:tour-progress": TOUR_DISMISSED }, core: true }),
  );
  scenarios.push(
    studio("activity-agents-working", async (page) => {
      await page.getByRole("button", { name: "Yes, review it" }).click({ timeout: 20_000 });
      await page.locator('[data-testid="persona-status-dot"][data-status="thinking"], [data-testid="persona-status-dot"][data-status="reading"]').first().waitFor({ timeout: 30_000 }).catch(() => {});
    }, { local: { "flock:tour-progress": TOUR_DISMISSED } }),
  );
  scenarios.push(
    onFixture("activity-findings-waiting", FIXTURES.review, undefined, {
      local: {
        ...quiet(FIXTURES.review.canvasId, boot.anonSessionId),
        "flock:panel-preferences": JSON.stringify({ isChatPanelExpanded: true, isRightRailExpanded: true }),
      },
    }),
  );
  scenarios.push(onFixture("activity-comments-mode", FIXTURES.review, async (page) => clickTestId(page, "comments-mode-toggle")));
  scenarios.push(
    onFixture("activity-comment-composer", FIXTURES.review, async (page) => {
      await clickTestId(page, "comments-mode-toggle");
      await page.locator("[data-block-type=heading]").first().click({ timeout: 15_000, force: true });
    }),
  );
  scenarios.push(
    studio("activity-tour", async (page) => {
      await clickTestId(page, "settings-fab");
      await clickTestId(page, "settings-restart-tour");
      await page.getByTestId("studio-tour-card").waitFor({ timeout: 15_000 });
    }),
  );

  /* preview */
  scenarios.push(studio("preview-mobile-frame", async (page) => page.getByRole("button", { name: "Mobile viewport" }).first().click({ timeout: 15_000 }), { core: true }));
  scenarios.push(studio("preview-html-dialog", async (page) => clickTestId(page, "html-preview-trigger"), { core: true }));
  scenarios.push(
    studio("preview-html-dialog-mobile", async (page) => {
      await clickTestId(page, "html-preview-trigger");
      await clickTestId(page, "html-preview-viewport-mobile");
    }),
  );
  scenarios.push(
    studio("preview-html-dialog-html-tab", async (page) => {
      await clickTestId(page, "html-preview-trigger");
      await clickTestId(page, "html-preview-tab-html");
    }),
  );
  scenarios.push(studio("preview-test-send", async (page) => clickTestId(page, "send-test-email-trigger"), { core: true }));
  scenarios.push(
    studio("preview-test-send-error", async (page) => {
      await clickTestId(page, "send-test-email-trigger");
      const dialog = page.getByRole("dialog", { name: /send a test/i });
      await dialog.getByRole("textbox").first().fill("sam@example.com");
      await dialog.getByRole("button", { name: /^send/i }).last().click({ timeout: 10_000 });
      await page.waitForTimeout(4000);
    }),
  );

  /* gate screens */
  scenarios.push({
    route: "studio",
    state: "gate-missing-document",
    ...anon,
    local: anonQuiet,
    run: async (page) => {
      await page.goto(`${BASE_URL}/studio?doc=j970000000000000000000000000000x`, { waitUntil: "domcontentloaded" });
      await settle(page, 6000);
    },
  });

  return scenarios;
}

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */

async function capture(browser, scenario, viewport) {
  const contextOptions = { viewport, deviceScaleFactor: 1 };
  if (scenario.storage !== undefined) {
    contextOptions.storageState = path.join(STATE_DIR, scenario.storage);
  }
  const context = await browser.newContext(contextOptions);
  const local = scenario.local ?? { "flock:tour-progress": TOUR_DISMISSED };
  await context.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
  }, local);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text().slice(0, 300));
    }
  });
  page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${String(error).slice(0, 300)}`));

  const relativeFile = path.join(scenario.route, `${scenario.state}@${viewport.width}x${viewport.height}.png`);
  const entry = {
    route: scenario.route,
    state: scenario.state,
    viewport: `${viewport.width}x${viewport.height}`,
    file: relativeFile,
  };
  try {
    await scenario.run(page);
    await hideDevChrome(page);
    mkdirSync(path.join(OUT_DIR, scenario.route), { recursive: true });
    await page.screenshot({ path: path.join(OUT_DIR, relativeFile) });
    entry.url = page.url();
    entry.floating = await checkFloatingUi(page);
    entry.axe = await runAxe(page);
  } catch (error) {
    entry.error = String(error).split("\n")[0].slice(0, 300);
    try {
      mkdirSync(path.join(OUT_DIR, scenario.route), { recursive: true });
      await hideDevChrome(page);
      await page.screenshot({ path: path.join(OUT_DIR, relativeFile) });
      entry.url = page.url();
    } catch {
      delete entry.file;
    }
  }
  entry.consoleErrors = [...new Set(consoleErrors)];
  await context.close();
  return entry;
}

async function buildContactSheets(browser, manifest) {
  const sheetDir = path.join(OUT_DIR, "contact-sheets");
  mkdirSync(sheetDir, { recursive: true });
  const routes = [...new Set(manifest.map((entry) => entry.route))];
  const context = await browser.newContext({ viewport: { width: 1800, height: 1000 } });
  const page = await context.newPage();
  for (const route of routes) {
    const entries = manifest.filter((entry) => entry.route === route && entry.file !== undefined);
    const tiles = entries
      .map((entry) => {
        const flags = [
          entry.error ? "⚠ setup failed" : "",
          entry.floating?.overlaps?.length ? `${entry.floating.overlaps.length} overlap` : "",
          entry.axe?.length ? `${entry.axe.length} axe` : "",
          entry.consoleErrors?.length ? `${entry.consoleErrors.length} console` : "",
        ].filter(Boolean).join(" · ");
        return `<figure><img src="file://${path.join(OUT_DIR, entry.file)}"><figcaption><b>${entry.state}</b> @${entry.viewport}<br><span>${flags}</span></figcaption></figure>`;
      })
      .join("");
    await page.setContent(
      `<html><body style="margin:0;padding:16px;font:12px system-ui;background:#f4f4f5">
        <h1 style="font-size:18px;margin:0 0 12px">${route} (${entries.length} shots)</h1>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px">${tiles}</div>
        <style>figure{margin:0;background:#fff;border:1px solid #ddd;border-radius:6px;padding:6px}
        img{width:100%;display:block;border:1px solid #eee}figcaption{margin-top:4px}span{color:#b45309}</style>
      </body></html>`,
      { waitUntil: "load" },
    );
    await page.screenshot({ path: path.join(sheetDir, `${route}.png`), fullPage: true });
  }
  await context.close();
}

const browser = await chromium.launch();
const boot = await bootstrap(browser);
const scenarios = buildScenarios(boot).filter(
  (scenario) =>
    !isSheetsOnly &&
    (onlyRoutes === null || onlyRoutes.includes(scenario.route)) &&
    (onlyState === null || scenario.state.includes(onlyState)) &&
    (!args.includes("--exclude-state") || !scenario.state.includes(args[args.indexOf("--exclude-state") + 1])),
);

const manifestPath = path.join(OUT_DIR, "manifest.json");
const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []);
const manifestByKey = new Map();
const keyOf = (entry) => `${entry.route}/${entry.state}@${entry.viewport}`;
for (const entry of readJson(manifestPath)) {
  manifestByKey.set(keyOf(entry), entry);
}
for (const file of readdirSync(OUT_DIR).filter((name) => /^manifest\.part-.+\.json$/.test(name))) {
  for (const entry of readJson(path.join(OUT_DIR, file))) {
    manifestByKey.set(keyOf(entry), entry);
  }
}
const partPath = manifestPart !== null ? path.join(OUT_DIR, `manifest.part-${manifestPart}.json`) : manifestPath;
const partEntries = new Map(readJson(partPath).map((entry) => [keyOf(entry), entry]));

for (const scenario of scenarios) {
  const viewports = scenario.core ? [PRIMARY_VIEWPORT, ...SECONDARY_VIEWPORTS] : [PRIMARY_VIEWPORT];
  for (const viewport of viewports) {
    const key = `${scenario.route}/${scenario.state}@${viewport.width}x${viewport.height}`;
    const existing = manifestByKey.get(key);
    if (args.includes("--skip-existing") && existing !== undefined && existing.error === undefined) {
      continue;
    }
    const entry = await capture(browser, scenario, viewport);
    manifestByKey.set(keyOf(entry), entry);
    partEntries.set(keyOf(entry), entry);
    console.log(
      `${entry.error ? "✗" : "✓"} ${entry.route}/${entry.state}@${entry.viewport}` +
        (entry.error ? `  ${entry.error}` : ""),
    );
    writeFileSync(partPath, JSON.stringify([...partEntries.values()], null, 2));
  }
}

const manifest = [...manifestByKey.values()];
if (isSheetsOnly) {
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  await buildContactSheets(browser, manifest);
}
await browser.close();
console.log(`shots: ${manifest.filter((entry) => entry.file).length}, setup failures: ${manifest.filter((entry) => entry.error).length}`);

import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import {
  getBlock,
  getCanvasRoot,
  leaveDemoNarration,
  openDemoDocument,
  readBlockProperties,
  suppressOnboardingTour,
} from "./support/studio";
import {
  getMaxPointersPerAgent,
  isTipOnInbox,
  startAgentCursorSampler,
  stopAgentCursorSampler,
  type CursorFrameSample,
} from "./support/agent-cursor-sampler";

/*
  Agent suggestions as pins on the canvas edge plus the Agents side panel,
  opened from the toolbar's Agents button (which carries the count).

  Findings are staged straight into Convex with the same mutation the persona
  runner uses (personaFindings.recordFindings), so no model is called and the
  agents can stay disabled. The document is a /demo row with the narration
  dropped, which keeps any stray inference on the mock.
*/

function readConvexUrl(): string {
  const envFile = readFileSync(path.resolve("apps/web/.env.local"), "utf8");
  const match = /^NEXT_PUBLIC_CONVEX_URL=(.+)$/m.exec(envFile);
  if (match === null) {
    throw new Error("apps/web/.env.local has no NEXT_PUBLIC_CONVEX_URL.");
  }
  return match[1]!.trim();
}

const TONE_AGENT = { slug: "builtin/tone-police", name: "Tone Police", color: "#e11d48" };
const QA_AGENT = { slug: "builtin/qa-reviewer", name: "QA Reviewer", color: "#9333ea" };
const APPLIED_LABEL = "Start your free trial";

async function stageFinding({
  documentId,
  agent,
  blockId,
  title,
  ops,
}: {
  documentId: string;
  agent: typeof TONE_AGENT;
  blockId: string;
  title: string;
  ops: unknown[];
}): Promise<void> {
  const convex = new ConvexHttpClient(readConvexUrl());
  await convex.mutation(anyApi.personaFindings.recordFindings, {
    documentId,
    findings: [
      {
        personaSlug: agent.slug,
        personaName: agent.name,
        personaColor: agent.color,
        patternKey: `e2e-inbox-${agent.slug}-${blockId}`,
        title,
        description: `${title}, staged by the e2e suite.`,
        targetBlockNames: ["a button"],
        targetBlockIds: [blockId],
        ops,
        targetSnapshots: {},
      },
    ],
  });
}

/*
  /demo starts its two agents on load, and their (mocked) run records the
  demo's fixture findings a few seconds later, even after the narration is
  dropped. Block the persona route so the only suggestions on the page are
  the ones each test stages.
*/
async function blockAgentRuns(page: Page): Promise<void> {
  await page.route("**/api/personas**", (route) => route.abort());
}

async function openStudioWithTwoSuggestions(page: Page): Promise<string> {
  await suppressOnboardingTour(page);
  await blockAgentRuns(page);
  const documentId = await openDemoDocument(page);
  await leaveDemoNarration(page);
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
  await expect(getInboxButton(page)).toHaveAccessibleName("Agents, nothing pending");
  await stageFinding({
    documentId,
    agent: TONE_AGENT,
    blockId: "btn_prim",
    title: "Make the button say what you get",
    ops: [{ name: "updateBlockProperties", blockId: "btn_prim", properties: { label: APPLIED_LABEL } }],
  });
  await stageFinding({
    documentId,
    agent: QA_AGENT,
    blockId: "btn_scnd",
    title: "Second button link is a placeholder",
    ops: [],
  });
  return documentId;
}

/*
  The toolbar's Agents button: it carries the pending count, is where the
  agents' cursors hand suggestions in and opens the Agents side panel.
*/
function getInboxButton(page: Page) {
  return page.getByRole("button", { name: /^Agents(?: \(paused\))?, / });
}

function getAgentsPanel(page: Page) {
  return page.getByTestId("agents-panel");
}

test.describe("suggestions in the Agents panel", () => {
  test("pins each suggestion beside its block and counts it in the inbox", async ({ page }) => {
    const documentId = await openStudioWithTwoSuggestions(page);

    const tonePin = page.getByRole("button", { name: /^Suggestion from Tone Police/ });
    await expect(tonePin).toBeVisible();
    await expect(tonePin).toHaveAttribute("data-suggestion-pin-block-id", "btn_prim");
    await expect(page.getByRole("button", { name: /^Suggestion from QA Reviewer/ })).toBeVisible();

    /*
      The badge counts a suggestion once its hand-off lands.
    */
    await expect(getInboxButton(page)).toHaveAccessibleName("Agents, 2 pending");

    /*
      Never covering content: the pin sits in the gutter left of the email.
    */
    const [pinBox, canvasBox] = await Promise.all([
      tonePin.boundingBox(),
      getCanvasRoot(page, documentId).boundingBox(),
    ]);
    expect(pinBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();
    expect(pinBox!.x + pinBox!.width).toBeLessThanOrEqual(canvasBox!.x);

    /*
      Pending suggestions left the chat panel.
    */
    await expect(page.getByTestId("persona-finding-card")).toHaveCount(0);
  });

  test("Show me selects the suggestion's block", async ({ page }) => {
    const documentId = await openStudioWithTwoSuggestions(page);
    await expect(getInboxButton(page)).toHaveAccessibleName("Agents, 2 pending");

    await getInboxButton(page).click();
    await getAgentsPanel(page)
      .getByTestId("suggestion-inbox-card")
      .filter({ hasText: "QA Reviewer" })
      .getByRole("button", { name: "Show me" })
      .click();

    await expect(getBlock(page, { documentId, blockId: "btn_scnd" })).toHaveAttribute(
      "data-selected",
      "true",
    );
    /*
      The panel stays open beside the highlighted block.
    */
    await expect(getAgentsPanel(page)).toBeVisible();
  });

  test("Apply in the panel applies the change and keeps the panel open", async ({ page }) => {
    await openStudioWithTwoSuggestions(page);
    await expect(getInboxButton(page)).toHaveAccessibleName("Agents, 2 pending");

    await getInboxButton(page).click();
    await getAgentsPanel(page)
      .getByTestId("suggestion-inbox-card")
      .filter({ hasText: "Make the button say what you get" })
      .getByRole("button", { name: "Apply" })
      .click();

    await expect
      .poll(async () => (await readBlockProperties(page, { blockId: "btn_prim" }))?.label)
      .toBe(APPLIED_LABEL);
    await expect(getInboxButton(page)).toHaveAccessibleName("Agents, 1 pending");
    await expect(getAgentsPanel(page)).toBeVisible();
    await getAgentsPanel(page).getByTestId("agents-earlier-toggle").click();
    await expect(
      getAgentsPanel(page).getByTestId("recommendation-row").filter({ hasText: "Applied" }),
    ).toHaveCount(1);
  });

  test("a pin's See all opens the panel with every suggestion", async ({ page }) => {
    await openStudioWithTwoSuggestions(page);
    await expect(getInboxButton(page)).toHaveAccessibleName("Agents, 2 pending");

    await page.getByRole("button", { name: /^Suggestion from Tone Police/ }).click();
    await page.getByTestId("suggestion-pin-see-all").click();
    await expect(getAgentsPanel(page).getByTestId("suggestion-inbox-card")).toHaveCount(2);
  });

  test("Dismiss removes the suggestion from the inbox and the canvas", async ({ page }) => {
    await openStudioWithTwoSuggestions(page);
    await expect(getInboxButton(page)).toHaveAccessibleName("Agents, 2 pending");

    await getInboxButton(page).click();
    await page.getByRole("button", { name: "Dismiss QA Reviewer suggestion" }).click();

    await expect(getInboxButton(page)).toHaveAccessibleName("Agents, 1 pending");
    await expect(page.getByRole("button", { name: /^Suggestion from QA Reviewer/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Suggestion from Tone Police/ })).toBeVisible();
  });

  test("Apply from a pin applies the change and clears it from both places", async ({ page }) => {
    await openStudioWithTwoSuggestions(page);
    await expect(getInboxButton(page)).toHaveAccessibleName("Agents, 2 pending");

    await page.getByRole("button", { name: /^Suggestion from Tone Police/ }).click();
    await page.getByRole("button", { name: "Apply" }).click();

    await expect
      .poll(async () => (await readBlockProperties(page, { blockId: "btn_prim" }))?.label)
      .toBe(APPLIED_LABEL);
    await expect(getInboxButton(page)).toHaveAccessibleName("Agents, 1 pending");
    await expect(page.getByRole("button", { name: /^Suggestion from Tone Police/ })).toHaveCount(0);

    await getInboxButton(page).click();
    await expect(getAgentsPanel(page)).toBeVisible();
    await expect(
      getAgentsPanel(page).getByText("Make the button say what you get"),
    ).toHaveCount(0);
  });
});

/*
  Puts an agent in the document's presence room, idle, the way the persona
  runner does before it records findings. Its cursor then presents each
  fresh finding on the canvas.
*/
async function bringAgentOnline({
  documentId,
  agent,
}: {
  documentId: string;
  agent: typeof TONE_AGENT;
}): Promise<void> {
  const convex = new ConvexHttpClient(readConvexUrl());
  await convex.mutation(anyApi.personas.setPersonaStatus, {
    documentId,
    slug: agent.slug,
    status: "idle",
  });
}

async function openStudioWithOnlineAgents(page: Page): Promise<string> {
  await suppressOnboardingTour(page);
  await blockAgentRuns(page);
  const documentId = await openDemoDocument(page);
  await leaveDemoNarration(page);
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
  await expect(getInboxButton(page)).toHaveAccessibleName("Agents, nothing pending");
  await bringAgentOnline({ documentId, agent: TONE_AGENT });
  await bringAgentOnline({ documentId, agent: QA_AGENT });
  return documentId;
}

/*
  Scrolls the canvas so both buttons (where the staged suggestions point)
  are in full view, with room above the first for its agent's cursor.
*/
async function scrollButtonsIntoView(page: Page, documentId: string): Promise<void> {
  await getBlock(page, { documentId, blockId: "btn_prim" }).evaluate((element) => {
    element.scrollIntoView({ block: "start" });
    let scroller = element.parentElement;
    while (scroller !== null && scroller.scrollHeight <= scroller.clientHeight) {
      scroller = scroller.parentElement;
    }
    scroller?.scrollBy({ top: -140 });
  });
}

function getTips(samples: readonly CursorFrameSample[], color: string) {
  return samples.flatMap((sample) =>
    (sample.pointersByColor[color] ?? []).map((tip) => ({ tip, sample })),
  );
}

function hasReachedInbox(samples: readonly CursorFrameSample[], color: string): boolean {
  return getTips(samples, color).some(
    ({ tip, sample }) => sample.inbox !== null && isTipOnInbox({ tip, inbox: sample.inbox }),
  );
}

/*
  Lets the hand-off play out, then a little longer so the cursor is seen
  back at its work spot.
*/
async function sampleHandoff(page: Page, pendingLabel: string): Promise<CursorFrameSample[]> {
  await expect(getInboxButton(page)).toHaveAccessibleName(pendingLabel);
  await page.waitForTimeout(1_500);
  return stopAgentCursorSampler(page);
}

test.describe("suggestion hand-off", () => {
  test("the agent's own cursor carries the suggestion to the inbox and comes back", async ({
    page,
  }) => {
    const documentId = await openStudioWithOnlineAgents(page);
    await scrollButtonsIntoView(page, documentId);
    await startAgentCursorSampler(page);
    await stageFinding({
      documentId,
      agent: TONE_AGENT,
      blockId: "btn_prim",
      title: "Make the button say what you get",
      ops: [],
    });
    const samples = await sampleHandoff(page, "Agents, 1 pending");

    /*
      The agent was on the canvas before it handed anything in.
    */
    expect(getTips(samples, TONE_AGENT.color).length).toBeGreaterThan(0);
    expect(getMaxPointersPerAgent(samples)).toBe(1);
    expect(hasReachedInbox(samples, TONE_AGENT.color)).toBe(true);

    /*
      The badge only counted it once the cursor got there.
    */
    const firstOnInbox = samples.findIndex((sample) =>
      (sample.pointersByColor[TONE_AGENT.color] ?? []).some(
        (tip) => sample.inbox !== null && isTipOnInbox({ tip, inbox: sample.inbox }),
      ),
    );
    expect(samples[firstOnInbox]!.inboxLabel).toBe("Agents, nothing pending");

    /*
      Back at its work spot, well clear of the inbox.
    */
    const last = samples.at(-1)!;
    const lastTips = last.pointersByColor[TONE_AGENT.color] ?? [];
    expect(lastTips).toHaveLength(1);
    expect(last.inbox).not.toBeNull();
    const inbox = last.inbox!;
    const distanceFromInbox = Math.hypot(
      Math.max(inbox.left - lastTips[0]!.x, 0, lastTips[0]!.x - inbox.right),
      Math.max(inbox.top - lastTips[0]!.y, 0, lastTips[0]!.y - inbox.bottom),
    );
    expect(distanceFromInbox).toBeGreaterThan(100);
  });

  test("agents depositing at once, and a suggestion mid-flight, stay one cursor each", async ({
    page,
  }) => {
    const documentId = await openStudioWithOnlineAgents(page);
    await scrollButtonsIntoView(page, documentId);
    await startAgentCursorSampler(page);
    await Promise.all([
      stageFinding({
        documentId,
        agent: TONE_AGENT,
        blockId: "btn_prim",
        title: "Make the button say what you get",
        ops: [],
      }),
      stageFinding({
        documentId,
        agent: QA_AGENT,
        blockId: "btn_scnd",
        title: "Second button link is a placeholder",
        ops: [],
      }),
    ]);
    /*
      Each suggestion arrives a fixed time after it is recorded, so one
      recorded 600ms later arrives while Tone Police is still on the move.
    */
    await page.waitForTimeout(600);
    await stageFinding({
      documentId,
      agent: TONE_AGENT,
      blockId: "btn_scnd",
      title: "Soften the second button",
      ops: [],
    });
    const samples = await sampleHandoff(page, "Agents, 3 pending");

    expect(getMaxPointersPerAgent(samples)).toBe(1);
    expect(hasReachedInbox(samples, TONE_AGENT.color)).toBe(true);
    expect(hasReachedInbox(samples, QA_AGENT.color)).toBe(true);
  });

  test("with reduced motion the badge counts up and the cursor stays put", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const documentId = await openStudioWithOnlineAgents(page);
    await scrollButtonsIntoView(page, documentId);
    await startAgentCursorSampler(page);
    await stageFinding({
      documentId,
      agent: TONE_AGENT,
      blockId: "btn_prim",
      title: "Make the button say what you get",
      ops: [],
    });
    const samples = await sampleHandoff(page, "Agents, 1 pending");

    expect(getTips(samples, TONE_AGENT.color).length).toBeGreaterThan(0);
    expect(getMaxPointersPerAgent(samples)).toBe(1);
    expect(hasReachedInbox(samples, TONE_AGENT.color)).toBe(false);
  });

  test("an agent scrolled out of view lands its suggestion without flying", async ({ page }) => {
    const documentId = await openStudioWithOnlineAgents(page);
    await getBlock(page, { documentId, blockId: "btn_prim" }).evaluate((element) =>
      element.scrollIntoView({ block: "end" }),
    );
    await page.setViewportSize({ width: 1280, height: 360 });
    await getCanvasRoot(page, documentId).evaluate((element) =>
      element.closest(".email-canvas")?.scrollTo({ top: 0 }),
    );
    await startAgentCursorSampler(page);
    await stageFinding({
      documentId,
      agent: TONE_AGENT,
      blockId: "btn_prim",
      title: "Make the button say what you get",
      ops: [],
    });
    const samples = await sampleHandoff(page, "Agents, 1 pending");

    /*
      The agent is presenting its finding, just out of sight.
    */
    await expect(
      page.locator(`[data-testid="persona-cursor"][data-persona-slug="${TONE_AGENT.slug}"]`),
    ).toHaveAttribute("data-activity", "selecting");
    expect(getTips(samples, TONE_AGENT.color)).toEqual([]);
  });
});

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

/*
  Agent suggestions as pins on the canvas edge plus one toolbar inbox.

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
  await expect(getInboxButton(page)).toHaveAccessibleName("Suggestions inbox, empty");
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

function getInboxButton(page: Page) {
  return page.getByRole("button", { name: /^Suggestions inbox/ });
}

test.describe("suggestions inbox", () => {
  test("pins each suggestion beside its block and counts it in the inbox", async ({ page }) => {
    const documentId = await openStudioWithTwoSuggestions(page);

    const tonePin = page.getByRole("button", { name: /^Suggestion from Tone Police/ });
    await expect(tonePin).toBeVisible();
    await expect(tonePin).toHaveAttribute("data-suggestion-pin-block-id", "btn_prim");
    await expect(page.getByRole("button", { name: /^Suggestion from QA Reviewer/ })).toBeVisible();

    /*
      The badge counts a suggestion once its hand-off lands.
    */
    await expect(getInboxButton(page)).toHaveAccessibleName("Suggestions inbox, 2 pending");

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
    await expect(getInboxButton(page)).toHaveAccessibleName("Suggestions inbox, 2 pending");

    await getInboxButton(page).click();
    await page
      .getByRole("region", { name: "QA Reviewer suggestions" })
      .getByRole("button", { name: "Show me" })
      .click();

    await expect(getBlock(page, { documentId, blockId: "btn_scnd" })).toHaveAttribute(
      "data-selected",
      "true",
    );
  });

  test("Dismiss removes the suggestion from the inbox and the canvas", async ({ page }) => {
    await openStudioWithTwoSuggestions(page);
    await expect(getInboxButton(page)).toHaveAccessibleName("Suggestions inbox, 2 pending");

    await getInboxButton(page).click();
    await page.getByRole("button", { name: "Dismiss QA Reviewer suggestion" }).click();

    await expect(getInboxButton(page)).toHaveAccessibleName("Suggestions inbox, 1 pending");
    await expect(page.getByRole("button", { name: /^Suggestion from QA Reviewer/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Suggestion from Tone Police/ })).toBeVisible();
  });

  test("Apply from a pin applies the change and clears it from both places", async ({ page }) => {
    await openStudioWithTwoSuggestions(page);
    await expect(getInboxButton(page)).toHaveAccessibleName("Suggestions inbox, 2 pending");

    await page.getByRole("button", { name: /^Suggestion from Tone Police/ }).click();
    await page.getByRole("button", { name: "Apply" }).click();

    await expect
      .poll(async () => (await readBlockProperties(page, { blockId: "btn_prim" }))?.label)
      .toBe(APPLIED_LABEL);
    await expect(getInboxButton(page)).toHaveAccessibleName("Suggestions inbox, 1 pending");
    await expect(page.getByRole("button", { name: /^Suggestion from Tone Police/ })).toHaveCount(0);

    await getInboxButton(page).click();
    await expect(
      page.getByTestId("suggestion-inbox-popover").getByText("Make the button say what you get"),
    ).toHaveCount(0);
  });
});

import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import {
  getCanvasRoot,
  leaveDemoNarration,
  openDemoDocument,
  suppressOnboardingTour,
} from "./support/studio";

/*
  A brand scan asked for in the chat keeps its card in the conversation on
  another device. The scan and the turn that asked for it are staged straight
  into Convex by their owner, so no website is scanned and no model is
  called. A separate browser then opens the canvas: it has no scan of its
  own, so the card it shows can only come from the turn.
*/

/*
  Run one Convex function as a signed-in owner. The local deployment only
  accepts a verified identity for brand scans, and a browser in this suite
  cannot sign in, so the first "device" acts through the Convex CLI with an
  identity of its own.
*/
function runAsOwner<Result>(functionName: string, args: Record<string, unknown>): Result {
  const output = execFileSync(
    "npx",
    [
      "convex",
      "run",
      "--identity",
      JSON.stringify({ subject: OWNER_SUBJECT, issuer: "e2e" }),
      functionName,
      JSON.stringify(args),
    ],
    { encoding: "utf8" },
  );
  /*
    The CLI prints nothing for a function that returns null.
  */
  const trimmedOutput = output.trim();
  return (trimmedOutput.length === 0 ? null : JSON.parse(trimmedOutput)) as Result;
}

const OWNER_SUBJECT = `e2e-brand-card-${Date.now()}`;

const REQUEST_TEXT = "Make a brand kit from acme.test";

/*
  Another device's scan and the chat turn that asked for it. Returns the
  kit's name, which the card is labelled with.
*/
function stageBrandScanTurn(canvasId: string): string {
  const sessionId = OWNER_SUBJECT;
  const jobId = runAsOwner<string>("brandKitGeneration:start", {
    sessionId,
    sourceUrl: "https://acme.test/",
  });
  const { kitId } = runAsOwner<{ kitId: string }>("brandKits:startDefaultBrandKit", {
    sessionId,
  });
  runAsOwner("brandKitGeneration:complete", { sessionId, jobId, brandKitId: kitId });
  runAsOwner("chat:persistFinalizedTurn", {
    canvasId,
    sessionId,
    turnId: `user:e2e-${jobId}`,
    idempotencyKey: `user:e2e-${jobId}`,
    role: "user",
    content: REQUEST_TEXT,
    artifacts: [{ kind: "brandKit", jobId }],
  });
  return runAsOwner<{ name: string }>("brandKits:getActiveBrandKit", { sessionId }).name;
}

async function openChat(page: Page): Promise<void> {
  const expandChat = page.getByRole("button", { name: /^Expand chat panel/ });
  if (await expandChat.isVisible()) {
    await expandChat.click();
  }
}

test("a brand card saved on a chat turn shows in a browser that did not scan", async ({
  page,
}) => {
  await suppressOnboardingTour(page);
  const documentId = await openDemoDocument(page);
  await leaveDemoNarration(page);
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
  const canvasId = await page.evaluate(() => window.__flockEditorStore?.getState().canvasId);
  expect(canvasId).toBeTruthy();

  const kitName = stageBrandScanTurn(canvasId!);
  await page.reload();
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
  await openChat(page);

  await expect(page.getByText(REQUEST_TEXT)).toBeVisible();
  await expect(page.getByRole("button", { name: `Open ${kitName} brand kit` })).toBeVisible();
  await expect(page.getByTestId("brand-kit-chat-artifact")).toHaveCount(1);
});

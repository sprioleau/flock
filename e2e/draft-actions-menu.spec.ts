import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  expectEditorSettled,
  getCanvasRoot,
  leaveDemoNarration,
  openDemoDocument,
  suppressOnboardingTour,
} from "./support/studio";

/*
  Each draft's action menu: the ⋯ in its title bar and the right-click menu
  on the draft, which share one item list. Regression (owner review): the ⋯
  used to be a "Move draft to group" menu, disabled whenever the canvas had
  a single group, so on a fresh canvas clicking it did nothing.

  Runs on a /demo document with the narration dropped (see
  leaveDemoNarration): one draft, no groups, and no way to spend inference.
*/

const CLEARED_HEADING_TEXT = "Add heading here";

/*
  Typed into a block before a clear, to tell old words from new.
*/
const EDITED_MARKER = " EDITED";

/*
  Every Convex round-trip pays this on the way out and on the way back.
*/
const SLOW_NETWORK_LATENCY_MS = 1500;

/*
  "At once" for a click: well under one slow round-trip.
*/
const INSTANT_RESTORE_BUDGET_MS = 300;

/*
  One Convex websocket frame, or null for anything that is not JSON.
*/
function readConvexMessage(payload: string | Buffer): { type?: unknown; udfPath?: unknown } | null {
  try {
    return JSON.parse(payload.toString()) as { type?: unknown; udfPath?: unknown };
  } catch {
    return null;
  }
}

async function openStudioOnDemoDocument(page: Page): Promise<string> {
  await suppressOnboardingTour(page);
  const documentId = await openDemoDocument(page);
  await leaveDemoNarration(page);
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
  await expectEditorSettled(page);
  return documentId;
}

function getDraftFrame(page: Page, documentId: string): Locator {
  return page.locator(`[data-testid="draft-frame"][data-document-id="${documentId}"]`);
}

function getDraftActionsMenu(page: Page): Locator {
  return page.getByRole("menu", { name: /^Draft actions for / });
}

async function expectDraftActionItems(menu: Locator): Promise<void> {
  for (const name of ["Rename", "Duplicate draft", "Version history", "Clear content"]) {
    await expect(menu.getByRole("menuitem", { name })).toBeEnabled();
  }
  /*
    The only draft on the canvas: there is no other group to move to and
    the canvas must keep one draft, so both read as unavailable, with why.
  */
  await expect(menu.getByRole("menuitem", { name: /Move to group/ })).toBeDisabled();
  await expect(menu.getByText("Create another group first")).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Delete draft/ })).toBeDisabled();
}

/*
  Open the draft's first heading in the inline editor and return the editor.
*/
async function openHeadlineEditor(page: Page, documentId: string): Promise<Locator> {
  await getCanvasRoot(page, documentId).locator("h1, h2").first().dblclick();
  const editor = getCanvasRoot(page, documentId).locator("[contenteditable=true]").first();
  await expect(editor).toBeVisible();
  return editor;
}

/*
  Type a marker into the first heading's text block, close the editor and
  wait for the session's commit to reach the server.
*/
async function editHeadlineBlock(page: Page, documentId: string): Promise<void> {
  const editor = await openHeadlineEditor(page, documentId);
  await page.keyboard.type(EDITED_MARKER);
  await expect(editor).toContainText(EDITED_MARKER);
  await page.keyboard.press("Escape");
  await expectEditorSettled(page);
  await expect(getCanvasRoot(page, documentId).getByText(EDITED_MARKER)).toBeVisible();
}

async function clearDraft(page: Page, documentId: string): Promise<void> {
  await getDraftFrame(page, documentId)
    .getByRole("button", { name: /^Draft actions for / })
    .click();
  await getDraftActionsMenu(page).getByRole("menuitem", { name: "Clear content" }).click();
}

test.describe("draft actions menu", () => {
  test("the ⋯ in the title bar opens the draft's actions on a one-group canvas", async ({
    page,
  }) => {
    const documentId = await openStudioOnDemoDocument(page);
    const trigger = getDraftFrame(page, documentId).getByRole("button", {
      name: /^Draft actions for /,
    });

    await expect(trigger).toBeEnabled();
    await trigger.click();
    await expectDraftActionItems(getDraftActionsMenu(page));
  });

  test("right-clicking the draft's title bar opens the same menu", async ({ page }) => {
    const documentId = await openStudioOnDemoDocument(page);

    await getDraftFrame(page, documentId).getByTestId("draft-frame-label").click({
      button: "right",
    });
    const menu = getDraftActionsMenu(page);
    await expect(menu).toHaveAttribute("data-testid", "draft-context-menu");
    await expectDraftActionItems(menu);
  });

  test("Clear content empties the writing and Undo in the toast puts it back", async ({
    page,
  }) => {
    const documentId = await openStudioOnDemoDocument(page);
    const headline = getCanvasRoot(page, documentId).locator("h1, h2").first();
    const originalText = (await headline.innerText()).trim();
    expect(originalText).not.toBe(CLEARED_HEADING_TEXT);

    await getDraftFrame(page, documentId)
      .getByRole("button", { name: /^Draft actions for / })
      .click();
    await getDraftActionsMenu(page).getByRole("menuitem", { name: "Clear content" }).click();

    await expect(headline).toHaveText(CLEARED_HEADING_TEXT);
    const toast = page.getByRole("status").filter({ hasText: "Content cleared" });
    await expect(toast).toBeVisible();
    await expectEditorSettled(page);

    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(headline).toHaveText(originalText);
  });

  /*
    Regression (owner, on prod): Undo restored the email about seven seconds
    after the click, with nothing on screen meanwhile. A clear is one Convex
    mutation per block and one client's mutations run one after another, so
    the server's revert queued behind all of them and the restore only
    arrived with its snapshot. Over a slow link the click must still put the
    email back at once, and the server must end up agreeing.
  */
  test("Undo puts the content back at once even while the server is slow", async ({ page }) => {
    const documentId = await openStudioOnDemoDocument(page);
    const headline = getCanvasRoot(page, documentId).locator("h1, h2").first();
    const originalText = (await headline.innerText()).trim();
    const network = await page.context().newCDPSession(page);
    await network.send("Network.enable");
    await network.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: SLOW_NETWORK_LATENCY_MS,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });

    await getDraftFrame(page, documentId)
      .getByRole("button", { name: /^Draft actions for / })
      .click();
    await getDraftActionsMenu(page).getByRole("menuitem", { name: "Clear content" }).click();
    await expect(headline).toHaveText(CLEARED_HEADING_TEXT);

    await page.getByTestId("toast-success").getByRole("button", { name: "Undo" }).click();
    await expect(headline).toHaveText(originalText, { timeout: INSTANT_RESTORE_BUDGET_MS });

    await network.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await expectEditorSettled(page);
    await expect(headline).toHaveText(originalText);
    await expect(page.getByTestId("toast-error")).toHaveCount(0);
    await page.reload();
    await expect(getCanvasRoot(page, documentId).locator("h1, h2").first()).toHaveText(
      originalText,
    );
  });

  /*
    Regression: a clear used to leave as one Convex mutation per block, and
    one client's mutations run one after another, so the server spent
    seconds catching up (about ten on production) while Undo and the next
    edit's text sync queued behind it. It is one save now.
  */
  test("Clear content is saved to the server in one call", async ({ page }) => {
    const sentMutationPaths: string[] = [];
    page.on("websocket", (socket) => {
      socket.on("framesent", (frame) => {
        const message = readConvexMessage(frame.payload);
        if (message?.type === "Mutation" && typeof message.udfPath === "string") {
          sentMutationPaths.push(message.udfPath);
        }
      });
    });
    const documentId = await openStudioOnDemoDocument(page);
    await expectEditorSettled(page);
    const sentBeforeClear = sentMutationPaths.length;

    await getDraftFrame(page, documentId)
      .getByRole("button", { name: /^Draft actions for / })
      .click();
    await getDraftActionsMenu(page).getByRole("menuitem", { name: "Clear content" }).click();
    await expect(getCanvasRoot(page, documentId).locator("h1, h2").first()).toHaveText(
      CLEARED_HEADING_TEXT,
    );
    await expectEditorSettled(page);

    expect(
      sentMutationPaths
        .slice(sentBeforeClear)
        .filter((path) => /^(documents:applyOperations|agentText:)/.test(path)),
    ).toEqual(["documents:applyOperations"]);
  });

  /*
    Regression (owner review): a heading that had been opened in the editor
    has a live text sync doc. Clear content wrote the placeholder to the
    block but not to that sync doc, so reopening the heading showed the old
    words, and closing it saved them back over the clear.
  */
  test("a heading edited before Clear content reopens with the cleared text", async ({
    page,
  }) => {
    const documentId = await openStudioOnDemoDocument(page);
    const headline = getCanvasRoot(page, documentId).locator("h1, h2").first();
    await editHeadlineBlock(page, documentId);

    await clearDraft(page, documentId);
    await expect(headline).toHaveText(CLEARED_HEADING_TEXT);
    await expectEditorSettled(page);

    const editor = await openHeadlineEditor(page, documentId);
    await expect(editor).toContainText(CLEARED_HEADING_TEXT);
    await expect(editor).not.toContainText(EDITED_MARKER);
    await page.keyboard.press("Escape");
    await expectEditorSettled(page);
    await page.reload();
    await expect(getCanvasRoot(page, documentId).locator("h1, h2").first()).toHaveText(
      CLEARED_HEADING_TEXT,
    );
    await expect(getCanvasRoot(page, documentId).getByText(EDITED_MARKER)).toHaveCount(0);
  });

  test("Undo after Clear content reopens an edited heading with its edited text", async ({
    page,
  }) => {
    const documentId = await openStudioOnDemoDocument(page);
    await editHeadlineBlock(page, documentId);

    await clearDraft(page, documentId);
    await expectEditorSettled(page);
    await page.getByTestId("toast-success").getByRole("button", { name: "Undo" }).click();
    await expect(getCanvasRoot(page, documentId).getByText(EDITED_MARKER)).toBeVisible();
    await expectEditorSettled(page);

    await expect(await openHeadlineEditor(page, documentId)).toContainText(EDITED_MARKER);
  });

  test("the Blocks panel no longer carries a Start over section", async ({ page }) => {
    await openStudioOnDemoDocument(page);
    const expandRail = page.getByRole("button", { name: "Expand blocks and properties panel" });
    if (await expandRail.isVisible()) {
      await expandRail.click();
    }
    await page.getByRole("tab", { name: "Blocks" }).click();
    const panel = page.getByTestId("add-blocks-panel");

    await expect(panel).toBeVisible();
    await expect(panel.getByText("Start over")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: /Clear the content/ })).toHaveCount(0);
  });
});

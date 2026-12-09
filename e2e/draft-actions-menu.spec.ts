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

import { expect, test, type Page } from "@playwright/test";
import {
  getBlock,
  getCanvasRoot,
  leaveDemoNarration,
  openDemoDocument,
  suppressOnboardingTour,
} from "./support/studio";

/*
  The canvas: selection and comment mode.

  Every test here runs on a /demo document with the scripted narration dropped
  (see leaveDemoNarration). That buys an ordinary studio whose document still
  cannot spend inference — nothing on this page calls a model, but a stray
  ambient persona sweep would, and on a demo row even that one is mocked.
*/

async function openStudioOnDemoDocument(page: Page): Promise<string> {
  await suppressOnboardingTour(page);
  const documentId = await openDemoDocument(page);
  await leaveDemoNarration(page);
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
  return documentId;
}

test.describe("studio canvas", () => {
  test("moves selection between blocks and clears it on the background", async ({ page }) => {
    const documentId = await openStudioOnDemoDocument(page);
    const primaryButton = getBlock(page, { documentId, blockId: "btn_prim" });
    const secondaryButton = getBlock(page, { documentId, blockId: "btn_scnd" });

    await primaryButton.scrollIntoViewIfNeeded();
    await primaryButton.click();
    await expect(primaryButton).toHaveAttribute("data-selected", "true");

    /*
      Selection is single: picking a second block must release the first.
      Worth pinning because the selected block is what the chat turn is ABOUT —
      two blocks reading as selected at once would make the composer's "describe
      a change to this button" prompt a lie about which button.
    */
    await secondaryButton.scrollIntoViewIfNeeded();
    await secondaryButton.click();
    await expect(secondaryButton).toHaveAttribute("data-selected", "true");
    await expect(primaryButton).not.toHaveAttribute("data-selected", "true");

    /* Clicking the canvas surround deselects — the escape hatch that gets a
       user out of the selection chrome without a keyboard. */
    await page.getByTestId("editor-canvas").click({ position: { x: 8, y: 8 } });
    await expect(secondaryButton).not.toHaveAttribute("data-selected", "true");
  });

  test("keeps the first block's name tag inside the email, clear of the draft title", async ({
    page,
  }) => {
    /*
      Regression (owner review, 8 Dec 2026): selecting the email's top block
      put its name tag above the block, where the frame clips it under the
      draft's title bar. The tag must land fully inside the email's canvas,
      which is the area the frame shows.
    */
    const documentId = await openStudioOnDemoDocument(page);
    const canvasRoot = getCanvasRoot(page, documentId);
    const firstLeaf = canvasRoot
      .locator(
        "[data-block-type]:not([data-block-type=section]):not([data-block-type=columns]):not([data-block-type=column])",
      )
      .first();
    await firstLeaf.scrollIntoViewIfNeeded();
    await firstLeaf.click({ position: { x: 4, y: 4 } });
    await expect(firstLeaf).toHaveAttribute("data-selected", "true");

    const tag = canvasRoot.locator('[data-testid^="block-tag-"]');
    await expect(tag).toBeVisible();
    await expect
      .poll(async () => {
        const [tagBox, rootBox] = await Promise.all([tag.boundingBox(), canvasRoot.boundingBox()]);
        return tagBox !== null && rootBox !== null && tagBox.y >= rootBox.y;
      })
      .toBe(true);
  });

  test("keeps a selected leaf's outline inside its column", async ({ page }) => {
    /*
      Regression (owner review, 8 Dec 2026): a leaf draws its outline 4px
      outside itself, so an image filling its column drew past the column's
      own outline. Where a leaf touches its parent's edge the outline must
      come in to the leaf's bounds.
    */
    const documentId = await openStudioOnDemoDocument(page);
    const canvasRoot = getCanvasRoot(page, documentId);
    const leaf = canvasRoot
      .locator("[data-block-type=column] :is([data-block-type=image], [data-block-type=text], [data-block-type=button])")
      .first();
    await leaf.scrollIntoViewIfNeeded();
    await leaf.click({ position: { x: 4, y: 4 } });
    await expect(leaf).toHaveAttribute("data-selected", "true");

    await expect
      .poll(() =>
        leaf.evaluate((element) => {
          const column = element.parentElement?.closest("[data-block-id]");
          if (column === null || column === undefined) {
            return null;
          }
          const leafBox = element.getBoundingClientRect();
          const columnBox = column.getBoundingClientRect();
          const outline = getComputedStyle(element, "::after");
          const spill = Math.max(
            columnBox.left - (leafBox.left + parseFloat(outline.left)),
            leafBox.right - parseFloat(outline.right) - columnBox.right,
            columnBox.top - (leafBox.top + parseFloat(outline.top)),
            leafBox.bottom - parseFloat(outline.bottom) - columnBox.bottom,
          );
          return spill <= 0.5;
        }),
      )
      .toBe(true);
  });

  test("lines the block tag up with the selected outline, inside its parent, at every zoom", async ({ page }) => {
    /*
      Regression (owner review, 9 Dec 2026): the "Text" tag sat on the
      block's box, 4px right of the outline drawn 4px outside it, and the
      outline could run past its parent's outline. For every leaf, at two
      zoom levels: the tag's left edge is the outline's left edge, the tag
      sits 4px above the outline at its constant 26px screen size, and the
      outline stays inside the parent's drawn outline.
    */
    const documentId = await openStudioOnDemoDocument(page);
    const canvasRoot = getCanvasRoot(page, documentId);
    const leaves = canvasRoot.locator(
      ":is([data-block-type=column], [data-block-type=section]) > * :is([data-block-type=image], [data-block-type=text], [data-block-type=button]), :is([data-block-type=column], [data-block-type=section]) > :is([data-block-type=image], [data-block-type=text], [data-block-type=button])",
    );
    for (const zoomStep of ["Zoom out", "Zoom in"]) {
      await page.getByRole("button", { name: zoomStep }).click();
      const count = Math.min(await leaves.count(), 8);
      expect(count).toBeGreaterThan(0);
      for (let index = 0; index < count; index += 1) {
        const leaf = leaves.nth(index);
        await leaf.scrollIntoViewIfNeeded();
        await leaf.click({ position: { x: 6, y: 6 } });
        await expect(leaf).toHaveAttribute("data-selected", "true");
        const blockId = await leaf.getAttribute("data-block-id");
        const tag = page.getByTestId(`block-tag-${blockId}`);
        await expect(tag).toBeVisible();
        await expect
          .poll(() =>
            leaf.evaluate((element, tagId) => {
              const zoom = Number.parseFloat(getComputedStyle(element).getPropertyValue("--canvas-zoom")) || 1;
              function drawn(target: Element) {
                const box = target.getBoundingClientRect();
                const after = getComputedStyle(target, "::after");
                return {
                  left: box.left + Number.parseFloat(after.left) * zoom,
                  top: box.top + Number.parseFloat(after.top) * zoom,
                  right: box.right - Number.parseFloat(after.right) * zoom,
                  bottom: box.bottom - Number.parseFloat(after.bottom) * zoom,
                };
              }
              const parent = element.parentElement?.closest("[data-block-id][data-block-type]");
              const tagBox = document.querySelector(`[data-testid="${tagId}"]`)?.getBoundingClientRect();
              if (!parent || !tagBox) {
                return "missing";
              }
              const outline = drawn(element);
              const parentOutline = drawn(parent);
              const problems = [];
              if (Math.abs(tagBox.left - outline.left) > 0.5) problems.push(`tag ${tagBox.left - outline.left}px off the outline`);
              if (tagBox.bottom <= outline.top && Math.abs(outline.top - tagBox.bottom - 4) > 0.75) {
                problems.push(`gap ${outline.top - tagBox.bottom}px`);
              }
              if (Math.abs(tagBox.height - 26) > 0.75) problems.push(`tag ${tagBox.height}px tall`);
              const spill = Math.max(
                parentOutline.left - outline.left,
                outline.right - parentOutline.right,
                parentOutline.top - outline.top,
                outline.bottom - parentOutline.bottom,
              );
              if (spill > 0.5) problems.push(`spills ${spill}px past its parent`);
              return problems.join("; ") || "ok";
            }, `block-tag-${blockId}`),
          )
          .toBe("ok");
      }
    }
  });

  test("scopes every block to the canvas of the document being edited", async ({ page }) => {
    /*
      Block ids are per document, not globally unique: two drafts forked from
      the same parent carry the SAME `btn_prim`. So the canvas root advertises
      which document it renders, and every lookup is expected to go through it.
      This test pins that advertisement — the thing drop-target.ts, the presence
      overlays and this suite all depend on.
    */
    const documentId = await openStudioOnDemoDocument(page);

    await expect(getBlock(page, { documentId, blockId: "btn_prim" })).toHaveCount(1);
    await expect(getBlock(page, { documentId, blockId: "no_such_block" })).toHaveCount(0);
    await expect(getCanvasRoot(page, "not-this-document")).toHaveCount(0);
  });

  test("arms and disarms comment mode from the header control", async ({ page }) => {
    await openStudioOnDemoDocument(page);

    /*
      Comment mode SUSPENDS ordinary canvas editing — while it is armed every
      click drops a pin instead of selecting a block. A toggle that got stuck on
      would look like an editor that had stopped responding, so both directions
      matter, and both are asserted through the label a screen reader would
      read rather than through the store.
    */
    const armButton = page.getByRole("button", { name: "Turn on comment mode" });
    await expect(armButton).toBeVisible();
    await armButton.click();

    const disarmButton = page.getByRole("button", { name: "Turn off comment mode" });
    await expect(disarmButton).toBeVisible();
    await expect(disarmButton).toHaveAttribute("aria-pressed", "true");

    /* Escape is the documented way out (the tooltip promises it). */
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Turn on comment mode" })).toBeVisible();
  });
});

import { expect, test, type Page } from "@playwright/test";
import { getCanvasRoot, leaveDemoNarration, openDemoDocument, suppressOnboardingTour } from "./support/studio";

/*
  The Layers panel as a keyboard tree: Up and Down walk the visible rows and
  select each block on the canvas, Right opens a row then steps into it, Left
  closes it then steps out to the parent. Runs on a /demo document with the
  narration dropped, so nothing here spends inference.
*/

async function openLayers(page: Page): Promise<string> {
  await suppressOnboardingTour(page);
  const documentId = await openDemoDocument(page);
  await leaveDemoNarration(page);
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
  /*
    The left rail may start collapsed: its "Open layers" button expands it
    straight onto the Layers tab.
  */
  const openLayersButton = page.getByRole("button", { name: "Open layers" });
  if (await openLayersButton.isVisible()) {
    await openLayersButton.click();
  } else {
    await page.getByTestId("chat-panel-tab-layers").click();
  }
  await expect(page.getByRole("tree", { name: "Layers" })).toBeVisible();
  return documentId;
}

function getSelectedBlockId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const frame = document.querySelector('[data-testid="draft-frame"][data-active="true"]') ?? document;
    return frame.querySelector('[data-block-id][data-selected="true"]')?.getAttribute("data-block-id") ?? null;
  });
}

test.describe("layers panel", () => {
  test("walks the tree with the arrow keys and selects each row's block", async ({ page }) => {
    await openLayers(page);
    const tree = page.getByRole("tree", { name: "Layers" });
    const rows = tree.getByRole("treeitem");

    const first = rows.first();
    await first.click();
    await expect(first).toBeFocused();
    const firstId = await first.getAttribute("data-layer-id");
    await expect.poll(() => getSelectedBlockId(page)).toBe(firstId);

    /*
      Down moves focus and the canvas selection together, and only one row
      is a tab stop at a time.
    */
    await page.keyboard.press("ArrowDown");
    const second = rows.nth(1);
    await expect(second).toBeFocused();
    const secondId = await second.getAttribute("data-layer-id");
    await expect.poll(() => getSelectedBlockId(page)).toBe(secondId);
    await expect(tree.locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1);

    await page.keyboard.press("ArrowUp");
    await expect(first).toBeFocused();
    await expect.poll(() => getSelectedBlockId(page)).toBe(firstId);

    /*
      The first row is a section: Left closes it, Right opens it again, a
      second Right steps onto its first child, and Left from there returns
      to the section.
    */
    await expect(first).toHaveAttribute("aria-expanded", "true");
    const visibleBefore = await rows.count();
    await page.keyboard.press("ArrowLeft");
    await expect(first).toHaveAttribute("aria-expanded", "false");
    expect(await rows.count()).toBeLessThan(visibleBefore);
    await page.keyboard.press("ArrowRight");
    await expect(first).toHaveAttribute("aria-expanded", "true");
    await expect(rows).toHaveCount(visibleBefore);

    await page.keyboard.press("ArrowRight");
    const child = tree.locator('[role="treeitem"][aria-level="2"]').first();
    await expect(child).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(first).toBeFocused();

    /*
      End and Home jump to the last and first visible rows.
    */
    await page.keyboard.press("End");
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(first).toBeFocused();
  });

  test("filters to matching blocks and says so when nothing matches", async ({ page }) => {
    await openLayers(page);
    const tree = page.getByRole("tree", { name: "Layers" });
    const filter = page.getByRole("searchbox", { name: "Filter layers" });

    await filter.fill("button");
    const matches = tree.getByRole("treeitem", { name: /^Button/ });
    await expect(matches.first()).toBeVisible();
    const kinds = await tree.getByRole("treeitem").evaluateAll((items) =>
      items.map((item) => item.getAttribute("aria-label") ?? ""),
    );
    expect(kinds.every((name) => /^(Section|Row|Column|Button)/.test(name))).toBe(true);

    await filter.fill("zzzz no such block");
    await expect(page.getByText("No layers match")).toBeVisible();
    await page.getByRole("button", { name: "Clear filter" }).click();
    await expect(tree.getByRole("treeitem").first()).toBeVisible();
  });
});

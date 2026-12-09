import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import {
  expectEditorSettled,
  getBlock,
  getCanvasRoot,
  leaveDemoNarration,
  openDemoDocument,
  readBlockProperties,
  suppressOnboardingTour,
} from "./support/studio";

/*
  Figma-style canvas keys: Delete and Backspace remove the selected block,
  ⌘Z / Ctrl+Z undo, ⇧⌘Z / Ctrl+Shift+Z / Ctrl+Y redo, and none of them
  reach into text editing or form fields.

  The modifier follows the machine running the suite. Playwright's "Desktop
  Chrome" profile reports a WINDOWS user agent even on a Mac, which is
  exactly the case that used to break ⌘Z (the old binding chose ⌘ or Ctrl
  by sniffing the user agent), so on a Mac these tests pin that regression.

  The demo email: sec_hero holds [txt_lead, img_hero, btn_prim].
*/

const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function openStudio(page: Page): Promise<string> {
  await suppressOnboardingTour(page);
  /*
    The demo's two agents would otherwise record findings mid-test.
  */
  await page.route("**/api/personas**", (route) => route.abort());
  const documentId = await openDemoDocument(page);
  await leaveDemoNarration(page);
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
  return documentId;
}

/*
  The toolbar buttons are the visible truth of the server history: a key
  pressed before the history query catches up has nothing to undo yet.
*/
function getUndoButton(page: Page) {
  return page.getByRole("button", { name: "Undo", exact: true });
}

function getRedoButton(page: Page) {
  return page.getByRole("button", { name: "Redo", exact: true });
}

async function selectBlock(page: Page, input: { documentId: string; blockId: string }) {
  const block = getBlock(page, input);
  await block.scrollIntoViewIfNeeded();
  await block.click();
  await expect(block).toHaveAttribute("data-selected", "true");
  return block;
}

async function openTextEditor(page: Page, input: { documentId: string; blockId: string }) {
  const block = getBlock(page, input);
  await block.scrollIntoViewIfNeeded();
  await block.dblclick();
  const editor = block.locator(".ProseMirror");
  await expect(editor).toBeVisible();
  await expect(editor).toBeFocused();
  return editor;
}

test.describe("canvas keyboard editing", () => {
  test("Delete removes the selected block, undo brings it back and redo removes it again", async ({
    page,
  }) => {
    const documentId = await openStudio(page);
    const image = await selectBlock(page, { documentId, blockId: "img_hero" });

    await page.keyboard.press("Delete");
    await expect(image).toHaveCount(0);
    await expect(getBlock(page, { documentId, blockId: "btn_prim" })).toHaveAttribute(
      "data-selected",
      "true",
    );

    await expect(getUndoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+z`);
    await expect(image).toHaveCount(1);

    await expect(getRedoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+Shift+z`);
    await expect(image).toHaveCount(0);

    /*
      Ctrl+Y is the other redo, on every platform.
    */
    await expect(getUndoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+z`);
    await expect(image).toHaveCount(1);
    await expect(getRedoButton(page)).toBeEnabled();
    await page.keyboard.press("Control+y");
    await expect(image).toHaveCount(0);
  });

  test("repeated Backspace keeps deleting, walking to the previous sibling then the parent", async ({
    page,
  }) => {
    const documentId = await openStudio(page);
    await selectBlock(page, { documentId, blockId: "btn_prim" });

    await page.keyboard.press("Backspace");
    await expect(getBlock(page, { documentId, blockId: "btn_prim" })).toHaveCount(0);
    await expect(getBlock(page, { documentId, blockId: "img_hero" })).toHaveAttribute(
      "data-selected",
      "true",
    );

    await page.keyboard.press("Backspace");
    await expect(getBlock(page, { documentId, blockId: "img_hero" })).toHaveCount(0);
    await expect(getBlock(page, { documentId, blockId: "txt_lead" })).toHaveAttribute(
      "data-selected",
      "true",
    );

    await page.keyboard.press("Backspace");
    await expect(getBlock(page, { documentId, blockId: "txt_lead" })).toHaveCount(0);
    await expect(getBlock(page, { documentId, blockId: "sec_hero" })).toHaveAttribute(
      "data-selected",
      "true",
    );
  });

  test("Backspace inside the text editor deletes characters, not the block", async ({ page }) => {
    const documentId = await openStudio(page);
    const editor = await openTextEditor(page, { documentId, blockId: "txt_lead" });

    await page.keyboard.press("End");
    await page.keyboard.type("QQ");
    await expect(editor).toContainText(/QQ$/);
    await page.keyboard.press("Backspace");

    await expect(editor).toContainText(/[^Q]Q$/);
    await expect(getBlock(page, { documentId, blockId: "txt_lead" })).toHaveCount(1);
    await expect(editor).toBeFocused();
  });

  test("undo while editing text undoes the typing and leaves the canvas history alone", async ({
    page,
  }) => {
    const documentId = await openStudio(page);
    await selectBlock(page, { documentId, blockId: "img_hero" });
    await page.keyboard.press("Delete");
    await expect(getBlock(page, { documentId, blockId: "img_hero" })).toHaveCount(0);
    await expect(getUndoButton(page)).toBeEnabled();

    const editor = await openTextEditor(page, { documentId, blockId: "txt_lead" });
    const originalText = await editor.textContent();
    await page.keyboard.press("End");
    await page.keyboard.type("QQ");
    await expect(editor).toContainText(/QQ$/);

    await page.keyboard.press(`${MOD}+z`);
    await expect(editor).toHaveText(originalText ?? "");
    await expect(editor).toBeFocused();
    /*
      A canvas undo would have restored the deleted image.
    */
    await expect(getBlock(page, { documentId, blockId: "img_hero" })).toHaveCount(0);
  });

  test("Delete in a property field edits the field and keeps the block", async ({ page }) => {
    const documentId = await openStudio(page);
    const button = await selectBlock(page, { documentId, blockId: "btn_prim" });

    const linkField = page.getByLabel("Link", { exact: true });
    await linkField.click();
    await linkField.press("Home");
    await linkField.press("Delete");
    await linkField.press("Backspace");

    await expect(button).toHaveCount(1);
    await expect(button).toHaveAttribute("data-selected", "true");
    await expect(linkField).toBeFocused();
  });

  test("duplicate and move from the block toolbar undo and redo from the keyboard", async ({
    page,
  }) => {
    const documentId = await openStudio(page);
    await selectBlock(page, { documentId, blockId: "img_hero" });
    const readHeroChildren = () =>
      page.evaluate(() => window.__flockEditorStore?.getState().doc.sec_hero?.childrenIds.join(","));
    const originalOrder = await readHeroChildren();

    await page.getByRole("button", { name: "Duplicate block" }).click();
    await expect.poll(readHeroChildren).not.toBe(originalOrder);
    await expectEditorSettled(page);
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(readHeroChildren).toBe(originalOrder);
    await expect(getRedoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+Shift+z`);
    await expect.poll(readHeroChildren).not.toBe(originalOrder);
    await expect(getUndoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(readHeroChildren).toBe(originalOrder);

    await selectBlock(page, { documentId, blockId: "img_hero" });
    await page.getByRole("button", { name: "Move block up" }).click();
    await expect.poll(readHeroChildren).toBe("img_hero,txt_lead,btn_prim");
    await expectEditorSettled(page);
    await expect(getUndoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(readHeroChildren).toBe(originalOrder);
    await expect(getRedoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+Shift+z`);
    await expect.poll(readHeroChildren).toBe("img_hero,txt_lead,btn_prim");
  });

  test("a block dragged by its handle moves back on undo and again on redo", async ({ page }) => {
    const documentId = await openStudio(page);
    const readHeroChildren = () =>
      page.evaluate(() => window.__flockEditorStore?.getState().doc.sec_hero?.childrenIds.join(","));
    await expect.poll(readHeroChildren).toBe("txt_lead,img_hero,btn_prim");
    await selectBlock(page, { documentId, blockId: "img_hero" });
    /*
      Center the target first: a drop within 56px of the canvas edge
      auto-scrolls the canvas under a still pointer.
    */
    await getBlock(page, { documentId, blockId: "btn_prim" }).evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );

    /*
      A person's drag: press the handle, travel past the 4px activation
      distance, then aim at the lower half of the button below as it looks
      NOW (the lifted block leaves the layout, so everything under it moves
      up once the drag starts), and release.
    */
    const handle = page.getByRole("button", { name: "Drag to move block" });
    const handleBox = await handle.boundingBox();
    if (handleBox === null) {
      throw new Error("The drag handle has no box.");
    }
    const startX = handleBox.x + handleBox.width / 2;
    const startY = handleBox.y + handleBox.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX, startY + 12, { steps: 4 });
    const targetBox = await getBlock(page, { documentId, blockId: "btn_prim" }).boundingBox();
    if (targetBox === null) {
      throw new Error("The drop target has no box.");
    }
    const dropX = targetBox.x + targetBox.width / 2;
    const dropY = targetBox.y + targetBox.height * 0.8;
    await page.mouse.move(dropX, dropY, { steps: 20 });
    await page.mouse.move(dropX, dropY + 1, { steps: 2 });
    await page.mouse.up();

    await expect.poll(readHeroChildren).toBe("txt_lead,btn_prim,img_hero");
    await expectEditorSettled(page);

    await selectBlock(page, { documentId, blockId: "txt_lead" });
    await expect(getUndoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(readHeroChildren).toBe("txt_lead,img_hero,btn_prim");
    await expect(getRedoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+Shift+z`);
    await expect.poll(readHeroChildren).toBe("txt_lead,btn_prim,img_hero");
  });

  test("an applied agent suggestion undoes and redoes from the keyboard", async ({ page }) => {
    const documentId = await openStudio(page);
    const appliedLabel = "Start your free trial";
    await stageButtonLabelFinding({ documentId, label: appliedLabel });
    const readLabel = async () => (await readBlockProperties(page, { blockId: "btn_prim" }))?.label;
    const originalLabel = await readLabel();

    await page.getByRole("button", { name: /^Suggestion from Tone Police/ }).click();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect.poll(readLabel).toBe(appliedLabel);
    await expectEditorSettled(page);

    /*
      Put focus back on the canvas, the way a person clicks the email.
    */
    await selectBlock(page, { documentId, blockId: "img_hero" });
    await expect(getUndoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(readLabel).toBe(originalLabel);
    await expect(getRedoButton(page)).toBeEnabled();
    await page.keyboard.press(`${MOD}+Shift+z`);
    await expect.poll(readLabel).toBe(appliedLabel);
  });
});

function readConvexUrl(): string {
  const envFile = readFileSync(path.resolve("apps/web/.env.local"), "utf8");
  const match = /^NEXT_PUBLIC_CONVEX_URL=(.+)$/m.exec(envFile);
  if (match === null) {
    throw new Error("apps/web/.env.local has no NEXT_PUBLIC_CONVEX_URL.");
  }
  return match[1]!.trim();
}

/*
  Stages a finding with the mutation the persona runner uses, so no model
  is called (the same approach as suggestions-inbox.spec.ts).
*/
async function stageButtonLabelFinding({
  documentId,
  label,
}: {
  documentId: string;
  label: string;
}): Promise<void> {
  const convex = new ConvexHttpClient(readConvexUrl());
  await convex.mutation(anyApi.personaFindings.recordFindings, {
    documentId,
    findings: [
      {
        personaSlug: "builtin/tone-police",
        personaName: "Tone Police",
        personaColor: "#e11d48",
        patternKey: "e2e-keys-tone-btn_prim",
        title: "Make the button say what you get",
        description: "Make the button say what you get, staged by the e2e suite.",
        targetBlockNames: ["a button"],
        targetBlockIds: ["btn_prim"],
        ops: [{ name: "updateBlockProperties", blockId: "btn_prim", properties: { label } }],
        targetSnapshots: {},
      },
    ],
  });
}

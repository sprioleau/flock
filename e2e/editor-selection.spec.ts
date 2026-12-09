import { expect, test } from "@playwright/test";
import { getCanvasRoot, leaveDemoNarration, openDemoDocument, suppressOnboardingTour } from "./support/studio";

/*
  Text selection inside the email editor has to be visible.

  Regression (owner review, 9 Dec 2026): the app-wide ::selection painted
  the highlight in the page background colour, which is the email's own
  white, so selecting a word in a headline showed nothing at all. The
  check below paints the selection over the surface the text sits on and
  requires the result to differ from that surface, and requires the
  selected text to keep its own colour (so a dark or branded email stays
  readable while selected).
*/

test.describe("editor text selection", () => {

  test("highlights a selected headline word over the email background", async ({ page }) => {
    await suppressOnboardingTour(page);
    const documentId = await openDemoDocument(page);
    await leaveDemoNarration(page);
    const canvas = getCanvasRoot(page, documentId);
    const heading = canvas.locator("[data-block-type=text]").filter({ has: page.locator("h1, h2") }).first();
    await heading.scrollIntoViewIfNeeded();
    await heading.click();
    const line = heading.locator("h1, h2").first();
    await line.dblclick();
    await expect(page.locator("[data-inline-text-editor] .ProseMirror")).toBeVisible();
    await line.dblclick();

    const result = await page.evaluate(() => {
      const selection = window.getSelection();
      const anchor = selection?.anchorNode;
      const element = anchor instanceof Element ? anchor : anchor?.parentElement;
      if (!selection || selection.isCollapsed || !element) return null;
      const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      function toRgba(color: string) {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
        return { red, green, blue, alpha: alpha / 255 };
      }
      let surfaceElement: Element | null = element;
      let surface = toRgba("transparent");
      while (surfaceElement && surface.alpha === 0) {
        surface = toRgba(getComputedStyle(surfaceElement).backgroundColor);
        surfaceElement = surfaceElement.parentElement;
      }
      const highlight = getComputedStyle(element, "::selection");
      const painted = toRgba(highlight.backgroundColor);
      const blend = (channel: "red" | "green" | "blue") =>
        painted[channel] * painted.alpha + surface[channel] * (1 - painted.alpha);
      const contrast = Math.max(
        ...(["red", "green", "blue"] as const).map((channel) => Math.abs(blend(channel) - surface[channel])),
      );
      return {
        text: selection.toString(),
        contrast,
        selectedColor: toRgba(highlight.color),
        textColor: toRgba(getComputedStyle(element).color),
      };
    });

    expect(result).not.toBeNull();
    expect(result!.text.trim().length).toBeGreaterThan(0);
    /*
      Fifteen of 255 on the strongest channel is a clearly visible tint;
      the old rule scored 0 (white on white).
    */
    expect(result!.contrast).toBeGreaterThan(15);
    expect(result!.selectedColor).toEqual(result!.textColor);
  });
});

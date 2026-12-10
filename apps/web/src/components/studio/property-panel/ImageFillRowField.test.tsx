import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ImageFillRowField } from "./ImageFillRowField";

function switchFor(markup: string): string {
  return /<[^>]*aria-label="Fill column height"[^>]*>/.exec(markup)?.[0] ?? "";
}

describe("ImageFillRowField", () => {
  it("is a labelled switch that shows whether the image fills its row", () => {
    expect(switchFor(renderToStaticMarkup(<ImageFillRowField isFillingRow onCommit={() => {}} />))).toContain(
      'aria-checked="true"',
    );
    expect(switchFor(renderToStaticMarkup(<ImageFillRowField isFillingRow={false} onCommit={() => {}} />))).toContain(
      'aria-checked="false"',
    );
  });

  it("says what it does, and says so when a shape keeps it from applying", () => {
    expect(renderToStaticMarkup(<ImageFillRowField isFillingRow onCommit={() => {}} />)).toContain(
      "Crops the sides so the image runs the full height of the tallest column.",
    );
    expect(
      renderToStaticMarkup(<ImageFillRowField isFillingRow isOverriddenByShape onCommit={() => {}} />),
    ).toContain("Not applied while the image has a circle or arch shape");
  });
});

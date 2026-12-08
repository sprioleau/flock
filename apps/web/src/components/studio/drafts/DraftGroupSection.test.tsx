import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DraftGroupSection, getDraftGroupTintHue } from "./DraftGroupSection";

function getSectionTag(markup: string): string {
  return markup.match(/<section[^>]*>/)?.[0] ?? "";
}

describe("DraftGroupSection", () => {
  it("lays drafts out as a horizontal list inside a labelled group row", () => {
    const markup = renderToStaticMarkup(
      <DraftGroupSection groupId="group-light" name="Light theme" draftCount={2} onFocusGroup={vi.fn()}>
        <article role="listitem">Draft A</article>
        <article role="listitem">Draft B</article>
      </DraftGroupSection>,
    );

    expect(markup).toContain('aria-labelledby="draft-group-group-light-label"');
    expect(markup).toContain('role="list"');
    expect(markup).toContain("flex-row");
    expect(markup).toContain("Draft A");
    expect(markup).toContain("Draft B");
    expect(markup).not.toContain("No drafts in this group yet.");
  });

  it("paints a group as a soft tinted region with no outline", () => {
    const section = getSectionTag(
      renderToStaticMarkup(
        <DraftGroupSection groupId="group-light" name="Light theme" tintIndex={1} onFocusGroup={vi.fn()} />,
      ),
    );

    expect(section).toContain(`--draft-group-hue:${getDraftGroupTintHue(1)}`);
    expect(section).toContain("var(--draft-group-hue)");
    expect(section).toContain("dark:bg-");
    expect(section).not.toMatch(/\b(?:border|ring|outline)\b|\bborder-|\bring-/);
  });

  it("gives neighbouring groups different tints", () => {
    const hues = [0, 1, 2, 3, 4, 5].map(getDraftGroupTintHue);

    expect(new Set(hues).size).toBe(hues.length);
    expect(getDraftGroupTintHue(6)).toBe(getDraftGroupTintHue(0));
  });

  it("leaves ungrouped drafts on the bare canvas, untitled when asked", () => {
    const markup = renderToStaticMarkup(
      <DraftGroupSection
        groupId="__ungrouped__"
        name="Ungrouped"
        tintIndex={null}
        isTitleVisible={false}
        onFocusGroup={vi.fn()}
      >
        <article role="listitem">Draft A</article>
      </DraftGroupSection>,
    );

    expect(getSectionTag(markup)).not.toContain("--draft-group-hue");
    expect(getSectionTag(markup)).not.toContain("bg-[");
    expect(markup).not.toContain("data-draft-group-header");
    expect(getSectionTag(markup)).toContain('aria-label="Ungrouped"');
  });

  it("provides a useful empty-group state without inventing a draft", () => {
    const markup = renderToStaticMarkup(
      <DraftGroupSection
        groupId="group-empty"
        name="Unsorted"
        draftCount={0}
        onFocusGroup={vi.fn()}
        emptyMessage="Add a draft to start exploring this angle."
      />,
    );

    expect(markup).toContain('role="status"');
    expect(markup).toContain("Add a draft to start exploring this angle.");
  });
});

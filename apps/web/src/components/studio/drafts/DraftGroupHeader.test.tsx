import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  DraftGroupHeader,
  getDraftGroupEditExitAction,
  getShouldCommitDraftGroupEditOnBlur,
  isDraftGroupRenameActivationKey,
  normalizeDraftGroupRenameValue,
} from "./DraftGroupHeader";

function getClassOf(markup: string, pattern: RegExp): string | undefined {
  return markup.match(pattern)?.[1];
}

describe("DraftGroupHeader", () => {
  it("shows the plain group title with its draft count and no create-group button", () => {
    const markup = renderToStaticMarkup(
      <DraftGroupHeader
        groupId="group-dark"
        name="Dark theme"
        description="Blog-post variations"
        draftCount={2}
        onFocusGroup={vi.fn()}
        onRenameGroup={vi.fn()}
        onRenamingChange={vi.fn()}
        onDeleteGroup={vi.fn()}
        onMoveGroup={vi.fn()}
      />,
    );

    expect(markup).toContain(">Dark theme</span>");
    expect(markup).toContain("2 drafts");
    expect(markup).toContain("Blog-post variations");
    expect(markup).toContain('aria-label="Options for Dark theme"');
    expect(markup).not.toContain("Create new group");
  });

  it("never draws a card, border or ring on the group, focused or not", () => {
    const focusedMarkup = renderToStaticMarkup(
      <DraftGroupHeader groupId="group-dark" name="Dark theme" isFocused onFocusGroup={vi.fn()} />,
    );
    const unfocusedMarkup = renderToStaticMarkup(
      <DraftGroupHeader groupId="group-dark" name="Dark theme" onFocusGroup={vi.fn()} />,
    );
    const headerClass = /<header[^>]*class="([^"]*)"/;

    expect(focusedMarkup).toContain('aria-current="true"');
    expect(getClassOf(focusedMarkup, headerClass)).toBe(getClassOf(unfocusedMarkup, headerClass));
    expect(getClassOf(focusedMarkup, headerClass)).not.toMatch(/\b(?:border|ring|shadow|bg-card)/);
  });

  it("renames in place with an input at the title's own type size", () => {
    const labelMarkup = renderToStaticMarkup(
      <DraftGroupHeader
        groupId="group-dark"
        name="Dark theme"
        onFocusGroup={vi.fn()}
        onRenameGroup={vi.fn()}
        onRenamingChange={vi.fn()}
      />,
    );
    const editingMarkup = renderToStaticMarkup(
      <DraftGroupHeader
        groupId="group-dark"
        name="Dark theme"
        isRenaming
        onFocusGroup={vi.fn()}
        onRenameGroup={vi.fn()}
        onRenamingChange={vi.fn()}
      />,
    );
    const labelClass = getClassOf(labelMarkup, /<button[^>]*class="([^"]*)"[^>]*data-action="focus-group"/);
    const inputClass = getClassOf(editingMarkup, /<input[^>]*aria-label="Group name"[^>]*class="([^"]*)"/);

    expect(editingMarkup).toContain('value="Dark theme"');
    for (const typeClass of ["text-sm", "font-semibold"]) {
      expect(labelClass).toContain(typeClass);
      expect(inputClass).toContain(typeClass);
    }
    expect(inputClass).not.toMatch(/\btext-xs\b/);
  });

  it("ignores a rename request for a group that cannot be renamed", () => {
    const markup = renderToStaticMarkup(
      <DraftGroupHeader groupId="ungrouped" name="Ungrouped" isRenaming onFocusGroup={vi.fn()} />,
    );

    expect(markup).not.toContain("Group name");
    expect(markup).toContain(">Ungrouped</span>");
  });

  it("supports F2 to rename and Enter or Escape to leave the editor", () => {
    expect(isDraftGroupRenameActivationKey({ key: "F2" })).toBe(true);
    expect(isDraftGroupRenameActivationKey({ key: "Enter" })).toBe(false);
    expect(getDraftGroupEditExitAction({ key: "Enter" })).toBe("commit");
    expect(getDraftGroupEditExitAction({ key: "Escape" })).toBe("cancel");
    expect(getDraftGroupEditExitAction({ key: "ArrowRight" })).toBeNull();
  });

  it("commits only when focus leaves the complete group editor", () => {
    expect(getShouldCommitDraftGroupEditOnBlur({ isFocusWithinEditor: false })).toBe(true);
    expect(getShouldCommitDraftGroupEditOnBlur({ isFocusWithinEditor: true })).toBe(false);
  });

  it("trims editable values and rejects an empty group name", () => {
    expect(
      normalizeDraftGroupRenameValue({
        name: "  Audience angles  ",
        description: "  High-intent readers  ",
      }),
    ).toEqual({ name: "Audience angles", description: "High-intent readers" });
    expect(normalizeDraftGroupRenameValue({ name: "  ", description: "ignored" })).toBeNull();
    expect(normalizeDraftGroupRenameValue({ name: "Theme", description: "  " })).toEqual({
      name: "Theme",
    });
  });
});

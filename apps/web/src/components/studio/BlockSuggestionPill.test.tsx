import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BlockId } from "@flock/email-sdk";
import type { Id } from "@convex/_generated/dataModel";
import type { BlockSuggestionAnchor } from "@/lib/suggestions/suggestion-surface-store";

/*
  The pill's SHAPE, checked the way this app checks components: there is no
  DOM here (vitest.config.ts pins `environment: "node"`), so the component is
  called as a plain function over stubbed hooks and the element tree it
  returns is walked. Placement is CSS and belongs to the browser pass; what
  this suite can prove is everything that would be a real bug:

  - it renders nothing at all when the live suggestion is about another block;
  - its × is labelled as HIDING, not dismissing (the localStorage write is a
    whole-document, permanent consequence and must stay on the chat card);
  - every click stops propagation, because the shell underneath turns a click
    on an already-selected button into "open the label editor";
  - it offers exactly ONE action, the default rung, in the rules' own words.
*/

const anchorRef: { current: BlockSuggestionAnchor | null } = { current: null };
const hideAnchoredSuggestion = vi.hoisted(() => vi.fn());
const registerMountedPill = vi.hoisted(() => vi.fn(() => vi.fn()));

vi.mock("@/lib/editor-store", () => ({
  useEditorStore: (selector: (state: unknown) => unknown) =>
    selector({ documentId: "doc_aaaa", viewport: "desktop" }),
}));

vi.mock("@/lib/suggestions/suggestion-surface-store", () => ({
  useAnchoredBlockSuggestion: () => anchorRef.current,
  useBlockSuggestionSurfaceStore: (
    selector: (state: Record<string, unknown>) => unknown,
  ): unknown => selector({ hideAnchoredSuggestion, registerMountedPill }),
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  /*
    The mount registration and anchor-element tracking are side effects with
    no bearing on what the card says or does.
  */
  return {
    ...actual,
    useEffect: () => {},
    useState: (initial: unknown) => [initial, () => {}],
    useCallback: (callback: unknown) => callback,
  };
});

const handOffPromptToComposer = vi.hoisted(() => vi.fn());
vi.mock("./chat/composer-handoff", () => ({ handOffPromptToComposer }));

import { BlockSuggestionCardBody, BlockSuggestionPill } from "./BlockSuggestionPill";

interface ElementWithProps extends ReactElement {
  props: Record<string, unknown>;
}

function collectElements(node: ReactNode): ElementWithProps[] {
  const found: ElementWithProps[] = [];
  const visit = (current: ReactNode): void => {
    if (Array.isArray(current)) {
      for (const child of current) {
        visit(child as ReactNode);
      }
      return;
    }
    if (!isValidElement(current)) {
      return;
    }
    const element = current as ElementWithProps;
    found.push(element);
    visit(element.props.children as ReactNode);
  };
  visit(node);
  return found;
}

function findByTestId(node: ReactNode, testId: string): ElementWithProps | undefined {
  return collectElements(node).find((element) => element.props["data-testid"] === testId);
}

function visibleText(node: ReactNode): string {
  const parts: string[] = [];
  const visit = (current: ReactNode): void => {
    if (typeof current === "string") {
      parts.push(current);
      return;
    }
    if (Array.isArray(current)) {
      for (const child of current) {
        visit(child as ReactNode);
      }
      return;
    }
    if (!isValidElement(current)) {
      return;
    }
    visit((current as ElementWithProps).props.children as ReactNode);
  };
  visit(node);
  return parts.join(" ");
}

const applyDefaultRung = vi.fn();
const revertApplied = vi.fn();

function makeAnchor(overrides: Partial<BlockSuggestionAnchor> = {}): BlockSuggestionAnchor {
  return {
    documentId: "doc_aaaa" as Id<"documents">,
    blockId: "btn_two" as BlockId,
    suggestionId: "suggestion-1",
    title: "Style the other buttons to match?",
    defaultRungId: "section",
    defaultRungLabel: "The other 2 buttons in this section",
    defaultRungShortLabel: "Apply to 2 more",
    applyDefaultRung,
    applied: null,
    revertApplied,
    ...overrides,
  };
}

/*
  A click as the shell would see it, so propagation can be asserted.
*/
function makeClickEvent() {
  return { stopPropagation: vi.fn(), preventDefault: vi.fn() };
}

const blockId = "btn_two" as BlockId;

beforeEach(() => {
  anchorRef.current = makeAnchor();
  applyDefaultRung.mockReset();
  revertApplied.mockReset();
  hideAnchoredSuggestion.mockReset();
  handOffPromptToComposer.mockReset();
});

function findHide(node: ReactNode): ElementWithProps | undefined {
  return collectElements(node).find((element) => element.props.testId === "block-suggestion-hide");
}

function renderCard(anchor: BlockSuggestionAnchor = makeAnchor()) {
  return BlockSuggestionCardBody({ anchor, onHide: hideAnchoredSuggestion });
}

describe("when no suggestion is anchored here", () => {
  it("renders nothing — every selected block mounts one of these", () => {
    anchorRef.current = null;
    expect(BlockSuggestionPill({ blockId })).toBeNull();
  });
});

describe("the open offer", () => {
  it("asks the suggestion's own question and names the scope in the detail line", () => {
    const tree = renderCard();
    expect(visibleText(findByTestId(tree, "block-suggestion-title"))).toBe(
      "Style the other buttons to match?",
    );
    expect(visibleText(findByTestId(tree, "block-suggestion-scope"))).toBe(
      "The other 2 buttons in this section",
    );
  });

  it("keeps the primary button short and puts the full scope in its tooltip", () => {
    const apply = findByTestId(renderCard(), "block-suggestion-apply");
    expect(visibleText(apply)).toBe("Apply to 2 more");
    expect(apply!.props.title).toBe("The other 2 buttons in this section");
    expect(apply!.props.isPrimary).toBe(true);
  });

  it("never names a block id or a property key", () => {
    const text = visibleText(renderCard());
    expect(text).not.toContain("btn_two");
    expect(text).not.toMatch(/backgroundColor|blockId|updateBlockProperties/);
  });

  it("applies through the ONE controller, and swallows the click on the way", () => {
    const apply = findByTestId(renderCard(), "block-suggestion-apply");
    const event = makeClickEvent();
    (apply!.props.onClick as (event: unknown) => void)(event);
    expect(applyDefaultRung).toHaveBeenCalledTimes(1);
    /*
      Without this the shell also opens the button's inline label editor.
    */
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("offers Ask in chat as the secondary action, inserting an editable prompt", () => {
    const ask = findByTestId(renderCard(), "block-suggestion-ask-in-chat");
    expect(ask!.props.isPrimary).toBeUndefined();
    (ask!.props.onClick as (event: unknown) => void)(makeClickEvent());
    expect(handOffPromptToComposer).toHaveBeenCalledWith(
      "Apply the change I just made to the other 2 buttons in this section.",
    );
    expect(applyDefaultRung).not.toHaveBeenCalled();
  });
});

describe("the ×", () => {
  it("says HIDE, because that is all it does", () => {
    const hide = findHide(renderCard());
    expect(hide!.props.label).toBe("Hide this suggestion");
    /*
      "Dismiss" is the chat card's word for the permanent, whole-document
      pattern dismissal. These two must not read as the same action.
    */
    expect(String(hide!.props.label)).not.toMatch(/dismiss/i);
  });

  it("hides this instance only — it never reaches the dismissal bookkeeping", () => {
    const hide = findHide(renderCard());
    const event = makeClickEvent();
    (hide!.props.onClick as (event: unknown) => void)(event);
    expect(hideAnchoredSuggestion).toHaveBeenCalledTimes(1);
    expect(applyDefaultRung).not.toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });
});

describe("after Apply", () => {
  const appliedAnchor = () =>
    makeAnchor({
      applied: { rungLabel: "The other 2 buttons in this section", revertErrorMessage: null },
    });

  it("shows Applied with a Revert button instead of the offer", () => {
    const tree = renderCard(appliedAnchor());
    expect(visibleText(tree)).toContain("Applied");
    expect(findByTestId(tree, "block-suggestion-apply")).toBeUndefined();
    const revert = findByTestId(tree, "block-suggestion-revert");
    (revert!.props.onClick as (event: unknown) => void)(makeClickEvent());
    expect(revertApplied).toHaveBeenCalledTimes(1);
  });

  it("says why when the revert failed", () => {
    const tree = renderCard(
      makeAnchor({
        applied: { rungLabel: "x", revertErrorMessage: "Couldn't revert that change." },
      }),
    );
    expect(visibleText(tree)).toContain("Couldn't revert that change.");
  });
});

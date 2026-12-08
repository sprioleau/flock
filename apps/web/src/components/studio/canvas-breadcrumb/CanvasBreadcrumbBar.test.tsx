import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { EmailDocument } from "@flock/email-sdk";

vi.mock("../add-blocks/scroll-block-into-view", () => ({ scrollBlockIntoView: () => {} }));

import {
  CanvasBreadcrumbBarView,
  getCanvasBreadcrumbGroups,
  getCanvasBreadcrumbPath,
  withDraftStep,
  type CanvasBreadcrumbGroupActions,
  type CanvasBreadcrumbStep,
} from "./CanvasBreadcrumbBar";

/*
  No DOM in this suite (environment: node): markup is read from
  renderToStaticMarkup, and clicks are exercised by finding the button in
  the element tree the view returns and calling its handler.
*/

function block([id, type, parentId, childrenIds = []]: [string, string, string | null, string[]?]) {
  return { id, type, parentId, childrenIds, properties: {} };
}

const doc = Object.fromEntries(
  [
    block(["root", "root", null, ["sec_a"]]),
    block(["sec_a", "section", "root", ["row_a"]]),
    block(["row_a", "row", "sec_a", ["col_a", "col_b"]]),
    block(["col_a", "column", "row_a"]),
    block(["col_b", "column", "row_a", ["btn_b"]]),
    block(["btn_b", "button", "col_b"]),
  ].map((entry) => [entry.id, entry]),
) as unknown as EmailDocument;

const buttonPath = getCanvasBreadcrumbPath({ doc, selectedBlockId: "btn_b" });

function findButtonByText(node: ReactNode, text: string): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonByText(child, text);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  if (!isValidElement(node)) {
    return null;
  }
  const props = node.props as { children?: ReactNode; onClick?: () => void };
  if (node.type === "button" && props.children === text) {
    return node;
  }
  if (typeof node.type === "function" && node.type.name === "CanvasBreadcrumbBarView") {
    return null;
  }
  return findButtonByText(props.children, text);
}

function renderView(path: CanvasBreadcrumbStep[]) {
  const onSelectStep = vi.fn();
  const onPreviewStep = vi.fn();
  const element = CanvasBreadcrumbBarView({ path, onSelectStep, onPreviewStep });
  return { element, onSelectStep, onPreviewStep };
}

describe("getCanvasBreadcrumbPath", () => {
  it("runs from the email down to the selected block with human labels", () => {
    expect(buttonPath.map((step) => step.label)).toEqual([
      "Email",
      "Section",
      "Columns",
      "Column 2",
      "Button",
    ]);
    expect(buttonPath[0]?.blockId).toBeNull();
  });

  it("is empty when nothing is selected", () => {
    expect(getCanvasBreadcrumbPath({ doc, selectedBlockId: null })).toEqual([]);
  });
});

describe("CanvasBreadcrumbBarView", () => {
  it("marks the selected block as the current step, not a button", () => {
    const markup = renderToStaticMarkup(
      <CanvasBreadcrumbBarView path={buttonPath} onSelectStep={() => {}} onPreviewStep={() => {}} />,
    );
    expect(markup).toMatch(/aria-current="location"[^>]*><span[^>]*>Button<\/span>/);
    expect(markup).not.toMatch(/<button[^>]*>Button<\/button>/);
    expect(markup).toMatch(/<button[^>]*>Column 2<\/button>/);
  });

  it("selects an ancestor when its step is clicked", () => {
    const { element, onSelectStep } = renderView(buttonPath);
    const columns = findButtonByText(element, "Columns");
    (columns?.props as { onClick: () => void }).onClick();
    expect(onSelectStep).toHaveBeenCalledWith("row_a");
  });

  it("clears the selection when Email is clicked", () => {
    const { element, onSelectStep } = renderView(buttonPath);
    (findButtonByText(element, "Email")?.props as { onClick: () => void }).onClick();
    expect(onSelectStep).toHaveBeenCalledWith(null);
  });

  it("arms the canvas preview outline on hover and focus and clears it on leave", () => {
    const { element, onPreviewStep } = renderView(buttonPath);
    const section = findButtonByText(element, "Section")?.props as {
      onMouseEnter: () => void;
      onFocus: () => void;
      onMouseLeave: () => void;
    };
    section.onMouseEnter();
    expect(onPreviewStep).toHaveBeenLastCalledWith("sec_a");
    section.onMouseLeave();
    expect(onPreviewStep).toHaveBeenLastCalledWith(null);
    section.onFocus();
    expect(onPreviewStep).toHaveBeenLastCalledWith("sec_a");
  });

  it("shows a muted prompt and the keyboard hints with nothing selected", () => {
    const markup = renderToStaticMarkup(
      <CanvasBreadcrumbBarView path={[]} onSelectStep={() => {}} onPreviewStep={() => {}} />,
    );
    expect(markup).toContain("Select a block");
    expect(markup).toContain("Child");
    expect(markup).toContain("Parent");
    expect(markup).toContain("Siblings");
  });
});

const GROUPS = [
  { _id: "group_spring", name: "Spring launch", orderIndex: 0 },
  { _id: "group_holiday", name: "Holiday", orderIndex: 1 },
];
const DRAFTS = [
  { _id: "draft_hero", groupId: "group_spring", orderIndex: 0 },
  { _id: "draft_journal", groupId: "group_spring", orderIndex: 1 },
  { _id: "draft_gift", groupId: "group_holiday", orderIndex: 2 },
  { _id: "draft_loose", orderIndex: 3 },
];

function getGroups(activeDraftId: string) {
  const groups = getCanvasBreadcrumbGroups({ groups: GROUPS, drafts: DRAFTS, activeDraftId });
  if (groups === null) {
    throw new Error("expected groups");
  }
  return groups;
}

function makeGroupActions(): CanvasBreadcrumbGroupActions {
  return {
    onSwitchGroup: vi.fn(),
    onShowGroup: vi.fn(),
    onMoveDraft: vi.fn(),
    onRenameGroup: vi.fn(),
    onNewGroup: vi.fn(),
  };
}

/*
  The group picker is a child component; expanding it (it holds no hooks)
  yields the menu rows, found by their visible text.
*/
function expandGroupSegment(node: ReactNode): ReactNode {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = expandGroupSegment(child);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  if (!isValidElement(node)) {
    return null;
  }
  if (typeof node.type === "function" && node.type.name === "GroupSegment") {
    return (node.type as (props: unknown) => ReactNode)(node.props);
  }
  return expandGroupSegment((node.props as { children?: ReactNode }).children);
}

function findMenuRow(node: ReactNode, text: string): { onClick: () => void } | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findMenuRow(child, text);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  if (!isValidElement(node)) {
    return null;
  }
  const props = node.props as { children?: ReactNode; onClick?: () => void };
  if (typeof node.type === "function" && node.type.name === "MenuRow" && props.children === text) {
    return props as { onClick: () => void };
  }
  return findMenuRow(props.children, text);
}

describe("getCanvasBreadcrumbGroups", () => {
  it("names the active draft's group and offers every other place to move it", () => {
    const groups = getGroups("draft_journal");

    expect(groups.activeGroupKey).toBe("group_spring");
    expect(groups.activeGroupName).toBe("Spring launch");
    expect(groups.options.map((option) => [option.name, option.draftCount])).toEqual([
      ["Spring launch", 2],
      ["Holiday", 1],
      ["Ungrouped", 1],
    ]);
    expect(groups.moveDestinations.map((destination) => destination.name)).toEqual([
      "Ungrouped",
      "Holiday",
    ]);
  });

  it("treats a draft outside every group as Ungrouped, which cannot be renamed", () => {
    const groups = getGroups("draft_loose");

    expect(groups.activeGroupName).toBe("Ungrouped");
    expect(groups.isActiveGroupReal).toBe(false);
  });
});

describe("withDraftStep", () => {
  it("names the email step after the draft, and makes the draft the place with nothing selected", () => {
    expect(withDraftStep({ path: buttonPath, draftName: "Field journal" })[0]?.label).toBe(
      "Field journal",
    );
    expect(withDraftStep({ path: [], draftName: "Field journal" })).toEqual([
      { blockId: null, label: "Field journal" },
    ]);
  });
});

describe("CanvasBreadcrumbBarView group segment", () => {
  it("leads the path with the group, even when no block is selected", () => {
    const markup = renderToStaticMarkup(
      <CanvasBreadcrumbBarView
        path={withDraftStep({ path: [], draftName: "Field journal" })}
        groups={getGroups("draft_journal")}
        groupActions={makeGroupActions()}
        onSelectStep={() => {}}
        onPreviewStep={() => {}}
      />,
    );

    expect(markup).not.toContain("Select a block");
    const groupIndex = markup.indexOf('aria-label="Group: Spring launch"');
    const draftIndex = markup.search(/aria-current="location"[^>]*><span[^>]*>Field journal</);
    expect(groupIndex).toBeGreaterThan(-1);
    expect(draftIndex).toBeGreaterThan(groupIndex);
  });

  it("puts the group before the draft and the block steps", () => {
    const markup = renderToStaticMarkup(
      <CanvasBreadcrumbBarView
        path={withDraftStep({ path: buttonPath, draftName: "Field journal" })}
        groups={getGroups("draft_journal")}
        groupActions={makeGroupActions()}
        onSelectStep={() => {}}
        onPreviewStep={() => {}}
      />,
    );

    const groupIndex = markup.indexOf("Spring launch");
    expect(groupIndex).toBeGreaterThan(-1);
    expect(markup.indexOf(">Field journal</button>")).toBeGreaterThan(groupIndex);
    expect(markup.indexOf(">Section</button>")).toBeGreaterThan(markup.indexOf(">Field journal</button>"));
  });

  it("switches group, shows the whole group, moves the draft, renames and creates from the picker", () => {
    vi.useFakeTimers();
    const actions = makeGroupActions();
    const element = CanvasBreadcrumbBarView({
      path: [],
      groups: getGroups("draft_journal"),
      groupActions: actions,
      onSelectStep: () => {},
      onPreviewStep: () => {},
    });
    const picker = expandGroupSegment(element);

    findMenuRow(picker, "Holiday")?.onClick();
    expect(actions.onSwitchGroup).toHaveBeenCalledWith("group_holiday");
    findMenuRow(picker, "Show all drafts")?.onClick();
    expect(actions.onShowGroup).toHaveBeenCalled();
    findMenuRow(picker, "Ungrouped")?.onClick();
    expect(actions.onSwitchGroup).toHaveBeenLastCalledWith("__ungrouped__");
    findMenuRow(picker, "New group")?.onClick();
    expect(actions.onNewGroup).toHaveBeenCalled();
    findMenuRow(picker, "Rename group")?.onClick();
    vi.runAllTimers();
    expect(actions.onRenameGroup).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("moves the active draft to one of the other groups only", () => {
    const actions = makeGroupActions();
    const picker = expandGroupSegment(
      CanvasBreadcrumbBarView({
        path: [],
        groups: getGroups("draft_journal"),
        groupActions: actions,
        onSelectStep: () => {},
        onPreviewStep: () => {},
      }),
    );
    const moveMenu = findByTypeName(picker, "DropdownMenuSubContent");

    expect(findMenuRow(moveMenu, "Spring launch")).toBeNull();
    findMenuRow(moveMenu, "Holiday")?.onClick();
    expect(actions.onMoveDraft).toHaveBeenCalledWith("group_holiday");
    expect(actions.onSwitchGroup).not.toHaveBeenCalled();
  });
});

function findByTypeName(node: ReactNode, typeName: string): ReactNode {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByTypeName(child, typeName);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  if (!isValidElement(node)) {
    return null;
  }
  if (typeof node.type === "function" && node.type.name === typeName) {
    return node;
  }
  return findByTypeName((node.props as { children?: ReactNode }).children, typeName);
}

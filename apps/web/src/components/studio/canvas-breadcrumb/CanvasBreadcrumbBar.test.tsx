import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { EmailDocument } from "@flock/email-sdk";

vi.mock("../add-blocks/scroll-block-into-view", () => ({ scrollBlockIntoView: () => {} }));

import {
  CanvasBreadcrumbBarView,
  getCanvasBreadcrumbPath,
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

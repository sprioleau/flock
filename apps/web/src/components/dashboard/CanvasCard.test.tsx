import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStarterDocument } from "@flock/email-sdk";
import type { Id } from "@convex/_generated/dataModel";

const useQuery = vi.hoisted(() => vi.fn());

vi.mock("convex/react", () => ({ useQuery }));
vi.mock("../studio/history/ReadOnlyEmailPreview", () => ({
  ReadOnlyEmailPreview: function ReadOnlyEmailPreview() {
    return null;
  },
}));

import { CanvasCard, CanvasThumbnail } from "./CanvasCard";

interface ElementWithProps extends ReactElement {
  props: Record<string, unknown>;
}

function collectElements(node: ReactNode): ElementWithProps[] {
  const found: ElementWithProps[] = [];
  const visit = (current: ReactNode): void => {
    if (Array.isArray(current)) {
      current.forEach((child) => visit(child));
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

const firstDocument = {
  documentId: "doc_first" as Id<"documents">,
  name: "First draft",
  doc: createStarterDocument(),
};
const secondDocument = {
  documentId: "doc_second" as Id<"documents">,
  name: "Second draft",
  doc: createStarterDocument(),
};

beforeEach(() => {
  useQuery.mockReset();
  useQuery.mockReturnValue([firstDocument, secondDocument]);
});

function findDraftTiles(node: ReactNode): ElementWithProps[] {
  return collectElements(node).filter((element) => element.props["data-draft-id"] !== undefined);
}

function readText(node: ReactNode): string {
  return collectElements(node)
    .flatMap((element) => {
      const children = element.props.children;
      const list = Array.isArray(children) ? children : [children];
      return list.filter((child) => typeof child === "string" || typeof child === "number");
    })
    .join("");
}

describe("CanvasThumbnail", () => {
  it("shows the lead draft alone at full width and counts the rest", () => {
    const tree = CanvasThumbnail({
      documents: [firstDocument, secondDocument],
      draftCount: 3,
    });
    const tiles = findDraftTiles(tree);
    expect(tiles.map((element) => element.props["data-draft-id"])).toEqual(["doc_first"]);
    expect(String(tiles[0]?.props.className)).toContain("size-full");
    const badge = collectElements(tree).find(
      (element) => element.props["data-testid"] === "canvas-card-draft-badge",
    );
    expect(readText(badge)).toBe("+2 drafts");
  });

  it("frames the chosen draft crop instead of the lead draft", () => {
    const tree = CanvasThumbnail({
      documents: [firstDocument, secondDocument],
      draftCount: 2,
      thumbnail: { kind: "draftCrop", documentId: "doc_second", offsetY: 0.25 },
    });
    const elements = collectElements(tree);
    expect(findDraftTiles(tree).map((element) => element.props["data-draft-id"])).toEqual([
      "doc_second",
    ]);
    expect(
      elements.some(
        (element) =>
          (element.props.style as { transform?: string } | undefined)?.transform ===
          "translateY(-25%)",
      ),
    ).toBe(true);
  });

  it("shows a chosen image instead of any draft", () => {
    const tree = CanvasThumbnail({
      documents: [firstDocument],
      draftCount: 1,
      thumbnail: { kind: "asset", url: "https://example.com/card.png" },
    });
    expect(findDraftTiles(tree)).toHaveLength(0);
    expect(collectElements(tree).some((element) => element.props.src === "https://example.com/card.png")).toBe(
      true,
    );
  });
});

describe("CanvasCard", () => {
  it("names an untitled email by its date rather than Draft 1", () => {
    useQuery.mockReturnValue([firstDocument]);
    const markup = renderToStaticMarkup(
      <CanvasCard
        entry={{
          canvasId: "canvas_one" as Id<"canvases">,
          title: "Draft 1",
          isTitleDerived: true,
          draftCount: 1,
          entryDocumentId: firstDocument.documentId,
          draftPreviews: [firstDocument],
          createdAtMs: Date.UTC(2026, 11, 7, 12),
          updatedAtMs: 0,
        }}
        nowMs={0}
        onRename={vi.fn()}
        rename={vi.fn()}
        onDelete={vi.fn()}
        sessionId="session-owner"
      />,
    );
    const title = markup.match(/<h2[^>]*title="([^"]*)"[^>]*data-testid="canvas-card-title"/)?.[1];
    expect(title).toMatch(/^Untitled email, /);
    expect(useQuery).toHaveBeenCalledWith(expect.anything(), {
      canvasId: "canvas_one",
      sessionId: "session-owner",
    });
  });
});

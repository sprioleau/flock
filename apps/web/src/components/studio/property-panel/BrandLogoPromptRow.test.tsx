import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BlockId } from "@flock/email-sdk";

/*
  The logo block's brand row, checked the way this app checks components:
  there is no DOM here (vitest.config.ts pins `environment: "node"`), so the
  component is called as a plain function over stubbed hooks and the element
  tree it returns is walked. Layout is CSS and belongs to the browser pass.

  What this suite defends — the confirm step is gone (owner, 2026-12):

  - a scanned logo nobody confirmed is offered straight away, and applying it
    writes the scanned address into the document;
  - once the automatic rehost lands, the durable copy is what gets written;
  - an inline data: SVG that is not rehosted yet is never written (email
    clients strip data URIs) — the row asks for a logo instead;
  - no confirm control is rendered and the confirm route is never called.
*/

/*
  A three-line stand-in for React's hook state: index-keyed cells, reset at
  the top of each render. Enough to press a button, re-render, and see what
  changed — which is the whole point of the in-flight and error assertions.
*/
const reactHooks = vi.hoisted(() => {
  const cells: unknown[] = [];
  let cursor = 0;
  return {
    clear(): void {
      cells.length = 0;
      cursor = 0;
    },
    startRender(): void {
      cursor = 0;
    },
    useState<T>(initialValue: T): [T, (nextValue: T) => void] {
      const index = cursor;
      cursor += 1;
      if (cells.length <= index) {
        cells.push(initialValue);
      }
      /*
        The one assertion in this file: a hook store is index-keyed by nature.
      */
      return [
        cells[index] as T,
        (nextValue: T) => {
          cells[index] = nextValue;
        },
      ];
    },
  };
});

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return { ...actual, useState: reactHooks.useState };
});

/*
  Two logo blocks, so "apply to all" has something to count.
*/
const editorStore = vi.hoisted(() => ({
  authorId: "session_me",
  doc: {
    root: { id: "root", type: "root", parentId: null, childrenIds: ["sec"], properties: {} },
    sec: {
      id: "sec",
      type: "section",
      parentId: "root",
      childrenIds: ["img_head", "img_foot"],
      properties: {},
    },
    img_head: {
      id: "img_head",
      type: "image",
      parentId: "sec",
      childrenIds: [],
      properties: { src: "https://placehold.co/200x60", alt: "", role: "logo" },
    },
    img_foot: {
      id: "img_foot",
      type: "image",
      parentId: "sec",
      childrenIds: [],
      properties: { src: "https://placehold.co/120x40", alt: "", role: "logo" },
    },
  },
  dispatchBatch: vi.fn(),
}));

vi.mock("@/lib/editor-store", () => ({
  useEditorStore: (selector: (state: typeof editorStore) => unknown) => selector(editorStore),
}));

const SUGGESTED_LOGO_URL = "https://acme.com/logo.svg";
const DURABLE_LOGO_URL = "https://storage.convex.cloud/acme-logo.png";

/*
  The kit as the reactive query would hand it over. `logoConfirmedAtMs: 0`
  stands for "still only a suggestion"; flipping it is how a test replays the
  live update that lands after a successful confirm.
*/
const brandKit = vi.hoisted(() => ({
  name: "Acme",
  logoUrl: "https://acme.com/logo.svg",
  logoConfirmedAtMs: 0,
  canvasKitId: "kit_mine",
  sessionKitId: "kit_mine",
}));

vi.mock("../brand-kit/useActiveBrandKit", () => ({
  useActiveBrandKit: () => ({
    brandKit: {
      name: brandKit.name,
      fonts: { heading: "Inter", body: "Inter" },
      variations: [],
      logoUrl: brandKit.logoUrl,
      ...(brandKit.logoConfirmedAtMs === 0
        ? {}
        : { logoConfirmedAtMs: brandKit.logoConfirmedAtMs }),
    },
    hasSavedKit: true,
    isBoundToCanvas: true,
    kitId: brandKit.canvasKitId,
  }),
  useSessionBrandKit: () => ({
    brandKit: { name: brandKit.name, fonts: { heading: "Inter", body: "Inter" }, variations: [] },
    hasSavedKit: true,
    kitId: brandKit.sessionKitId,
  }),
}));

const requestUiSurfaceOpen = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ui-surfaces", () => ({ requestUiSurfaceOpen }));

const confirmBrandAsset = vi.hoisted(() => vi.fn());
vi.mock("@/lib/brand-asset-confirm", () => ({ confirmBrandAsset }));

import { BrandLogoPromptRow } from "./BrandLogoPromptRow";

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

const blockId = "img_head" as BlockId;

function renderRow(): ReactNode {
  reactHooks.startRender();
  return BrandLogoPromptRow({ blockId });
}

function press(node: ReactNode, testId: string): void {
  const element = findByTestId(node, testId);
  expect(element, `no element with testid ${testId}`).toBeDefined();
  (element!.props.onClick as () => void)();
}

beforeEach(() => {
  reactHooks.clear();
  brandKit.logoUrl = SUGGESTED_LOGO_URL;
  brandKit.logoConfirmedAtMs = 0;
  brandKit.canvasKitId = "kit_mine";
  brandKit.sessionKitId = "kit_mine";
  editorStore.dispatchBatch.mockReset();
  requestUiSurfaceOpen.mockReset();
  confirmBrandAsset.mockReset();
  confirmBrandAsset.mockResolvedValue({ isOk: true, url: DURABLE_LOGO_URL });
});

function dispatchedSources(): string[] {
  return editorStore.dispatchBatch.mock.calls.flatMap(([ops]) =>
    (ops as { properties: { src: string } }[]).map((op) => op.properties.src),
  );
}

describe("a scanned logo nobody confirmed", () => {
  it("is offered at once, with no confirm control anywhere", () => {
    const tree = renderRow();
    expect(findByTestId(tree, "brand-logo-prompt-apply-one")).toBeDefined();
    expect(findByTestId(tree, "brand-logo-prompt-apply-all")).toBeDefined();
    expect(findByTestId(tree, "brand-logo-prompt-confirm-logo")).toBeUndefined();
    expect(findByTestId(tree, "brand-logo-prompt-confirm-logo-in-kit")).toBeUndefined();
    expect(visibleText(tree)).not.toMatch(/confirm/i);
    expect(confirmBrandAsset).not.toHaveBeenCalled();
  });

  it("puts the scanned logo into the block when applied", () => {
    press(renderRow(), "brand-logo-prompt-apply-one");
    expect(dispatchedSources()).toEqual([SUGGESTED_LOGO_URL]);
    const [[ops]] = editorStore.dispatchBatch.mock.calls as [[{ blockId: string; properties: { alt: string } }[]]];
    expect(ops[0]!.blockId).toBe("img_head");
    expect(ops[0]!.properties.alt).toBe("Acme logo");
  });

  it("applies to every logo block in one batch", () => {
    press(renderRow(), "brand-logo-prompt-apply-all");
    expect(editorStore.dispatchBatch).toHaveBeenCalledTimes(1);
    expect(dispatchedSources()).toEqual([SUGGESTED_LOGO_URL, SUGGESTED_LOGO_URL]);
  });
});

describe("after the automatic rehost", () => {
  it("writes the durable copy", () => {
    brandKit.logoUrl = DURABLE_LOGO_URL;
    brandKit.logoConfirmedAtMs = 1_700_000_000_000;
    press(renderRow(), "brand-logo-prompt-apply-one");
    expect(dispatchedSources()).toEqual([DURABLE_LOGO_URL]);
  });

  it("works the same on a kit somebody else bound to the canvas", () => {
    brandKit.sessionKitId = "kit_someone_else";
    press(renderRow(), "brand-logo-prompt-apply-one");
    expect(dispatchedSources()).toEqual([SUGGESTED_LOGO_URL]);
  });
});

describe("an inline SVG logo not rehosted yet", () => {
  it("is never written into the document", () => {
    brandKit.logoUrl = "data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E";
    const tree = renderRow();
    expect(findByTestId(tree, "brand-logo-prompt-apply-one")).toBeUndefined();
    expect(findByTestId(tree, "brand-logo-prompt-add-logo")).toBeDefined();
    expect(editorStore.dispatchBatch).not.toHaveBeenCalled();
  });
});

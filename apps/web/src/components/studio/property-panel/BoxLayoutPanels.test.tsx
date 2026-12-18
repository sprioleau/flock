// @vitest-environment happy-dom
import { DEFAULT_GLOBAL_STYLES, type ColumnBlock, type RowBlock } from "@flock/email-sdk";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
  The row and column panels, rendered for real (happy-dom, React 19 act),
  with the panel dispatch stubbed to one spy. Each control is found the way
  a person finds it, by its label, and driven like a person drives it; the
  assertion is the property patch that reaches updateBlockProperties.
*/

const commitSpy = vi.hoisted(() => ({ fn: vi.fn() }));

vi.mock("./usePanelDispatch", () => ({
  useCommitBlockProperties: () => commitSpy.fn,
  useEndCoalescing: () => vi.fn(),
  useResolvedGlobals: () => DEFAULT_GLOBAL_STYLES,
}));

const { RowPanel, ColumnPanel } = await import("./block-panels");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  commitSpy.fn = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(element: ReactElement) {
  act(() => root.render(element));
}

/*
  The form control a <label> with exactly this text points at.
*/
function controlLabelled(text: string): HTMLInputElement {
  const label = [...container.querySelectorAll("label")].find((candidate) => candidate.textContent?.trim() === text);
  expect(label, `label "${text}"`).toBeDefined();
  const control = container.querySelector<HTMLInputElement>(`[id="${label!.htmlFor}"]`);
  expect(control, `control for "${text}"`).not.toBeNull();
  return control!;
}

function hasLabel(text: string): boolean {
  return [...container.querySelectorAll("label")].some((candidate) => candidate.textContent?.trim() === text);
}

function elementByAriaLabel(text: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[aria-label="${text}"]`);
  expect(element, `[aria-label="${text}"]`).not.toBeNull();
  return element!;
}

function typeInto(input: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    input.focus();
    setValue.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function click(element: HTMLElement) {
  act(() => {
    element.click();
  });
}

function rowBlock(properties: RowBlock["properties"] = {}): RowBlock {
  return { id: "row_a1b2", type: "row", parentId: "sec_a1b2", childrenIds: ["col_a1b2"], properties };
}

function columnBlock(properties: ColumnBlock["properties"] = {}): ColumnBlock {
  return { id: "col_a1b2", type: "column", parentId: "row_a1b2", childrenIds: [], properties };
}

describe("RowPanel layout", () => {
  it("sets the space between the row's columns from the Column gap field", () => {
    render(<RowPanel block={rowBlock()} />);
    typeInto(controlLabelled("Column gap"), "24");
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ gap: 24 });
  });

  it("places the columns as a group with the align buttons", () => {
    render(<RowPanel block={rowBlock()} />);
    click(elementByAriaLabel("Align center"));
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ align: "center" });
  });

  it("gives rows the same box controls columns have", () => {
    render(<RowPanel block={rowBlock()} />);
    typeInto(controlLabelled("Min height"), "120");
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ minHeight: 120 });
  });
});

describe("ColumnPanel badge", () => {
  it("adds a badge on the edge when the Badge switch is turned on", () => {
    render(<ColumnPanel block={columnBlock()} />);
    expect(hasLabel("Badge text")).toBe(false);
    click(elementByAriaLabel("Badge"));
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ badge: { text: "Badge", position: "top-left" } });
  });

  it("edits the badge text without dropping its other settings", () => {
    render(
      <ColumnPanel block={columnBlock({ badge: { text: "Best value", position: "top-center", fill: "#0f766e" } })} />,
    );
    typeInto(controlLabelled("Badge text"), "Most popular");
    expect(commitSpy.fn).toHaveBeenLastCalledWith({
      badge: { text: "Most popular", position: "top-center", fill: "#0f766e" },
    });
  });

  it("moves the badge inside the box", () => {
    render(<ColumnPanel block={columnBlock({ badge: { text: "New", position: "top-left" } })} />);
    click([...container.querySelectorAll("button")].find((button) => button.textContent === "Inside")!);
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ badge: { text: "New", position: "top-left", attach: "inside" } });
  });

  it("removes the badge when the switch is turned off", () => {
    render(<ColumnPanel block={columnBlock({ badge: { text: "New", position: "top-left" } })} />);
    click(elementByAriaLabel("Badge"));
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ badge: undefined });
  });
});

describe("ColumnPanel sizing", () => {
  it("shrinks the column to its content with Fit", () => {
    render(<ColumnPanel block={columnBlock({ widthPercent: 40 })} />);
    click([...container.querySelectorAll("button")].find((button) => button.textContent === "Fit")!);
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ width: "fit" });
  });

  it("edits a fixed width in pixels", () => {
    render(<ColumnPanel block={columnBlock({ width: 200 })} />);
    typeInto(controlLabelled("Width"), "240");
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ width: 240 });
  });

  it("sets the vertical space between the column's children", () => {
    render(<ColumnPanel block={columnBlock()} />);
    typeInto(controlLabelled("Gap"), "16");
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ gap: 16 });
  });
});

describe("box style", () => {
  it("adds a gradient that starts from the box's fill", () => {
    render(<ColumnPanel block={columnBlock({ backgroundColor: "#fef3c7" })} />);
    click(elementByAriaLabel("Gradient"));
    expect(commitSpy.fn).toHaveBeenLastCalledWith({
      backgroundGradient: { from: "#fef3c7", to: "#ffffff", angle: 180 },
    });
  });

  it("only commits a gradient color once it is a valid hex", () => {
    render(<ColumnPanel block={columnBlock({ backgroundGradient: { from: "#111111", to: "#222222", angle: 90 } })} />);
    const from = controlLabelled("From");
    typeInto(from, "#ab");
    expect(commitSpy.fn).not.toHaveBeenCalled();
    typeInto(from, "#abcdef");
    expect(commitSpy.fn).toHaveBeenLastCalledWith({
      backgroundGradient: { from: "#abcdef", to: "#222222", angle: 90 },
    });
  });

  it("edits the shadow blur, keeping its offset and color", () => {
    render(<ColumnPanel block={columnBlock({ shadow: { x: 0, y: 4, blur: 12, color: "#00000026" } })} />);
    typeInto(controlLabelled("Blur"), "20");
    expect(commitSpy.fn).toHaveBeenLastCalledWith({ shadow: { x: 0, y: 4, blur: 20, color: "#00000026" } });
  });
});

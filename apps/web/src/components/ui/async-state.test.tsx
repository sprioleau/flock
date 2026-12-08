import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { InlineError } from "./async-state";

/*
  No DOM in this suite (vitest runs in node), so the markup is rendered to a
  string for the role check and the element tree is walked to press Retry.
*/

interface ElementWithProps extends ReactElement {
  props: Record<string, unknown>;
}

function findButtonByText(node: ReactNode, text: string): ElementWithProps | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonByText(child as ReactNode, text);
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  if (!isValidElement(node)) {
    return undefined;
  }
  const element = node as ElementWithProps;
  if (typeof element.props.onClick === "function" && element.props.children === text) {
    return element;
  }
  return findButtonByText(element.props.children as ReactNode, text);
}

describe("InlineError", () => {
  it("announces itself as an alert", () => {
    const markup = renderToStaticMarkup(<InlineError>{"Couldn't save your colors."}</InlineError>);
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Couldn&#x27;t save your colors.");
  });

  it("calls onRetry when Try again is pressed", () => {
    const onRetry = vi.fn();
    const tree = InlineError({ children: "Couldn't load", onRetry });
    const retry = findButtonByText(tree, "Try again");
    expect(retry).toBeDefined();
    (retry?.props.onClick as () => void)();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("offers no retry when there is nothing to retry", () => {
    const markup = renderToStaticMarkup(<InlineError>{"Couldn't load"}</InlineError>);
    expect(markup).not.toContain("<button");
  });
});

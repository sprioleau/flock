// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
  Check now shows that it is running (spinner, "Checking…", aria-busy) and
  hands the agents' names to the sweep so a clean result can say "All clear".
*/

const sweep = vi.hoisted(() => ({ isInFlight: false, request: vi.fn(async () => ({ isOk: true })) }));

vi.mock("@/lib/personas/persona-sweep", () => ({
  requestPersonaSweep: sweep.request,
  useIsPersonaSweepInFlight: () => sweep.isInFlight,
}));

import { PersonaCheckNowButton } from "./PersonaCheckNowButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render(): HTMLButtonElement {
  act(() => {
    root.render(
      <PersonaCheckNowButton
        documentId="doc_1"
        personaSlugs={["builtin/date"]}
        personaNames={["Date Checker"]}
      />,
    );
  });
  return container.querySelector<HTMLButtonElement>('[data-testid="persona-check-now"]')!;
}

beforeEach(() => {
  sweep.isInFlight = false;
  sweep.request.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("PersonaCheckNowButton", () => {
  it("asks for an announced sweep with the agents' names", () => {
    const button = render();
    expect(button.textContent).toBe("Check now");
    expect(button.dataset.state).toBe("idle");
    act(() => button.click());
    expect(sweep.request).toHaveBeenCalledWith({
      documentId: "doc_1",
      personaSlugs: ["builtin/date"],
      announcedNames: ["Date Checker"],
    });
  });

  it("spins, says Checking and disables while the check runs", () => {
    sweep.isInFlight = true;
    const button = render();
    expect(button.textContent).toBe("Checking…");
    expect(button.dataset.state).toBe("checking");
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector("svg.animate-spin")).not.toBeNull();
  });
});

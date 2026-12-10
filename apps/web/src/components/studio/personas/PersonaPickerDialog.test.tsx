// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const personaRows = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock("convex/react", async () => {
  const actual = await vi.importActual<typeof import("convex/react")>("convex/react");
  const { getFunctionName } = await vi.importActual<typeof import("convex/server")>(
    "convex/server",
  );
  return {
    ...actual,
    useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) =>
      args !== "skip" && getFunctionName(reference) === "personas:listPersonas"
        ? personaRows.value
        : undefined,
    useMutation: () => vi.fn(async () => null),
    useAction: () => vi.fn(async () => null),
  };
});

import {
  PersonaPickerDialog,
  type PersonaPickerMode,
  PERSONA_DETAIL_SCROLL_REGION_CLASS_NAME,
  PERSONA_PROSE_CLASS_NAME,
  PersonaDefinitionView,
  PersonaMarkdown,
  PersonaRow,
  getPersonaListMetadata,
  type PersonaPayload,
} from "./PersonaPickerDialog";
import { parsePersonaMarkdownToForm } from "@/lib/personas/parse-persona-markdown";

const PERSONA: PersonaPayload = {
  slug: "accessibility",
  name: "Accessibility checker",
  color: "#0d9488",
  capabilityMode: "advisory",
  personaMarkdown: [
    "---",
    "name: Accessibility checker",
    "description: Finds barriers in every email",
    "---",
    "You look for accessibility issues.",
  ].join("\n"),
  cooldownSeconds: 60,
  isBuiltIn: true,
};

describe("agent picker list", () => {
  it("uses the description as the useful, single-line agent metadata", () => {
    expect(getPersonaListMetadata(PERSONA, "Finds barriers in every email")).toBe(
      "Finds barriers in every email",
    );
  });

  it("falls back to capability and review cadence when an agent has no description", () => {
    expect(getPersonaListMetadata(PERSONA, null)).toBe("advisory · checks about once a minute");
  });

  it("marks the selected list item while keeping selection and enablement controls accessible", () => {
    const markup = renderToStaticMarkup(
      <PersonaRow
        persona={PERSONA}
        isEnabled
        isSelected
        onSelect={vi.fn()}
      />,
    );

    expect(markup).toContain('role="listitem"');
    expect(markup).toContain('aria-current="true"');
    expect(markup).toContain('aria-label="Edit Accessibility checker"');
    expect(markup).toContain('aria-label="Disable Accessibility checker"');
    expect(markup).toContain("Finds barriers in every email");
    expect(markup).not.toContain("View definition");
  });

  it("renders safe inline formatting without interpreting arbitrary HTML", () => {
    const markup = renderToStaticMarkup(
      <PersonaMarkdown text={"**Bold** and [docs](https://example.com)\n\n- one\n- two\n\n<script>alert(1)</script>"} />,
    );

    expect(markup).toContain("<strong>Bold</strong>");
    expect(markup).toContain('href="https://example.com"');
    expect(markup).toContain("<ul");
    expect(markup).toMatch(/<li[^>]*>one<\/li>/);
    expect(markup).not.toContain("<script>");
  });

  it("keeps the detail content scrollable while the right-side summary stays stable", () => {
    expect(PERSONA_DETAIL_SCROLL_REGION_CLASS_NAME).toContain("flex-1");
    expect(PERSONA_DETAIL_SCROLL_REGION_CLASS_NAME).toContain("overflow-y-auto");

    const markup = renderToStaticMarkup(
      <PersonaDefinitionView
        persona={PERSONA}
        model={parsePersonaMarkdownToForm(PERSONA.personaMarkdown)}
      />,
    );

    expect(markup).toContain('aria-label="Accessibility checker definition"');
    expect(markup).toContain("You look for accessibility issues.");
    expect(markup).not.toContain("overflow-y-auto");
  });

  it("reads the instructions at a comfortable size: 14px, 1.6 line height, spaced lists and headings", () => {
    expect(PERSONA_PROSE_CLASS_NAME).toContain("text-sm");
    expect(PERSONA_PROSE_CLASS_NAME).toContain("leading-[1.6]");
    expect(PERSONA_PROSE_CLASS_NAME).toContain("space-y-2");

    const markdown = [
      "You look for accessibility issues.",
      "",
      "What you watch for:",
      "- Missing alt text",
      "- Low contrast",
    ].join("\n");
    const markup = renderToStaticMarkup(
      <PersonaDefinitionView
        persona={{ ...PERSONA, personaMarkdown: markdown }}
        model={parsePersonaMarkdownToForm(markdown)}
      />,
    );

    expect(markup).toContain(PERSONA_PROSE_CLASS_NAME);
    expect(markup).not.toContain('class="text-xs leading-relaxed');
    expect(markup).toMatch(/<h4 class="[^"]*font-semibold[^"]*">What you watch for<\/h4>/);
    expect(markup).toMatch(/<ul class="[^"]*space-y-1\.5[^"]*pl-5/);
  });
});

/*
  The Agents panel opens this dialog on the agent whose row was clicked, or
  on a blank form for "Create agent", and re-seeds that choice every open.
*/
describe("agent settings dialog entry points", () => {
  const SECOND: PersonaPayload = {
    ...PERSONA,
    slug: "tone",
    name: "Tone Police",
    personaMarkdown: "---\nname: Tone Police\ndescription: Keeps it warm\n---\nYou check tone.",
  };

  function mount() {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    personaRows.value = [PERSONA, SECOND];
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const render = (props: {
      isOpen: boolean;
      initialSlug?: string | null;
      initialMode?: PersonaPickerMode;
    }) =>
      act(() => {
        root.render(<PersonaPickerDialog onOpenChange={vi.fn()} {...props} />);
      });
    const unmount = () => {
      act(() => root.unmount());
      container.remove();
      document.body.innerHTML = "";
    };
    return { render, unmount };
  }

  const byTestId = (testId: string) => document.querySelector(`[data-testid="${testId}"]`);

  it("is titled Agent settings and opens on the requested agent", () => {
    const dialog = mount();
    dialog.render({ isOpen: true, initialSlug: "tone", initialMode: "view" });
    expect(byTestId("persona-picker")?.textContent).toContain("Agent settings");
    expect(byTestId("persona-detail-header")?.textContent).toContain("Tone Police");
    expect(byTestId("persona-edit-tone")).not.toBeNull();
    dialog.unmount();
  });

  it("opens straight into the edit form or the create form", () => {
    const dialog = mount();
    dialog.render({ isOpen: true, initialSlug: "tone", initialMode: "edit" });
    expect(byTestId("persona-editor-save-tone")).not.toBeNull();
    dialog.render({ isOpen: false, initialSlug: null, initialMode: "create" });
    dialog.render({ isOpen: true, initialSlug: null, initialMode: "create" });
    expect(byTestId("persona-create-form")).not.toBeNull();
    dialog.unmount();
  });

  it("re-seeds on every open, so a second row click lands on that row", () => {
    const dialog = mount();
    dialog.render({ isOpen: true, initialSlug: "tone", initialMode: "view" });
    dialog.render({ isOpen: false, initialSlug: "tone", initialMode: "view" });
    dialog.render({ isOpen: true, initialSlug: "accessibility", initialMode: "view" });
    expect(byTestId("persona-detail-header")?.textContent).toContain("Accessibility checker");
    dialog.unmount();
  });
});

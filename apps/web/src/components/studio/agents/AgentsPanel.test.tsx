// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
  The Agents side panel, rendered for real (happy-dom, React 19 act) with
  Convex, the editor store and the agent settings stubbed. Every entry
  point lands on the tab and filter it asked for, Check now sweeps what the
  filter shows, the cards' actions go straight to the inbox's actions (and
  leave the panel open), and "Earlier" only ever lists decided findings.
*/

const queryResults = vi.hoisted(() => ({ value: new Map<string, unknown>() }));
const requestPersonaSweep = vi.hoisted(() => vi.fn(async () => {}));
const enabled = vi.hoisted(() => ({ slugs: ["builtin/tone", "builtin/qa"] as string[] }));

vi.mock("convex/react", async () => {
  const actual = await vi.importActual<typeof import("convex/react")>("convex/react");
  const { getFunctionName: nameOf } = await vi.importActual<typeof import("convex/server")>(
    "convex/server",
  );
  return {
    ...actual,
    useQuery: (reference: Parameters<typeof nameOf>[0], args: unknown) =>
      args === "skip" ? undefined : queryResults.value.get(nameOf(reference)),
    useMutation: () => Object.assign(vi.fn(async () => null), { withOptimisticUpdate: () => vi.fn() }),
    useAction: () => vi.fn(async () => null),
    useConvex: () => ({ query: vi.fn(), mutation: vi.fn() }),
  };
});

vi.mock("@/lib/editor-store", () => {
  const state = { documentId: "doc_1", doc: {}, selectBlock: vi.fn() };
  return {
    useEditorStore: (selector: (value: typeof state) => unknown) => selector(state),
    getActiveEditorStore: () => ({ getState: () => state }),
    peekEditorStore: () => null,
  };
});

vi.mock("@/lib/personas/persona-sweep", () => ({
  requestPersonaSweep,
  retryPersonaCheck: vi.fn(),
  useIsPersonaSweepInFlight: () => false,
}));

vi.mock("@/lib/personas/enabled-personas", async () => {
  const actual = await vi.importActual<typeof import("@/lib/personas/enabled-personas")>(
    "@/lib/personas/enabled-personas",
  );
  return {
    ...actual,
    useEnabledPersonaSlugs: () => enabled.slugs,
    useArePersonasPaused: () => false,
  };
});

import { requestUiSurfaceAttention, requestUiSurfaceOpen } from "@/lib/ui-surfaces";
import {
  useSuggestionInboxStore,
  type InboxSuggestion,
} from "@/lib/suggestions/suggestion-inbox-store";
import { api } from "@convex/_generated/api";
import { AgentsPanel } from "./AgentsPanel";
import { openAgentsPanel, useAgentsPanelStore } from "./agents-panel-store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PERSONAS = [
  {
    slug: "builtin/tone",
    name: "Tone Police",
    color: "#e11d48",
    capabilityMode: "advisory",
    personaMarkdown: "---\nname: Tone Police\n---\nTone.",
    cooldownSeconds: 60,
  },
  {
    slug: "builtin/qa",
    name: "QA Reviewer",
    color: "#9333ea",
    capabilityMode: "advisory",
    personaMarkdown: "---\nname: QA Reviewer\n---\nQA.",
    cooldownSeconds: 60,
  },
  {
    slug: "builtin/a11y",
    name: "Accessibility",
    color: "#0d9488",
    capabilityMode: "advisory",
    personaMarkdown: "---\nname: Accessibility\n---\nA11y.",
    cooldownSeconds: 60,
  },
];

function makeItem(overrides: Partial<InboxSuggestion> & { id: string }): InboxSuggestion {
  return {
    personaSlug: "builtin/tone",
    personaName: "Tone Police",
    personaColor: "#e11d48",
    title: `Suggestion ${overrides.id}`,
    description: "Why it matters.",
    targetBlockIds: ["btn_prim"],
    canApply: true,
    createdAtMs: 0,
    ...overrides,
  };
}

const ITEMS = [
  makeItem({ id: "f_tone", title: "Make the button say what you get" }),
  makeItem({
    id: "f_qa",
    personaSlug: "builtin/qa",
    personaName: "QA Reviewer",
    personaColor: "#9333ea",
    title: "Check the second button",
  }),
];

function makeFindingRow(input: {
  findingId: string;
  personaSlug: string;
  status: "open" | "applied" | "dismissed" | "outdated";
  title: string;
}) {
  return {
    ...input,
    personaName: input.personaSlug === "builtin/qa" ? "QA Reviewer" : "Tone Police",
    personaColor: "#e11d48",
    description: "Details.",
    targetBlockNames: ["Button"],
    isActionable: true,
    createdAtMs: Date.now() - 5 * 60_000,
  };
}

const FINDING_ROWS = [
  makeFindingRow({ findingId: "f_tone", personaSlug: "builtin/tone", status: "open", title: "Open one" }),
  makeFindingRow({ findingId: "f_old1", personaSlug: "builtin/tone", status: "applied", title: "Applied one" }),
  makeFindingRow({ findingId: "f_old2", personaSlug: "builtin/qa", status: "dismissed", title: "Dismissed one" }),
];

const actions = { apply: vi.fn(), dismiss: vi.fn() };

function publishInbox(
  items: InboxSuggestion[],
  { waitingSlugs = [], outdatedIds = [] }: { waitingSlugs?: string[]; outdatedIds?: string[] } = {},
): void {
  act(() => {
    useSuggestionInboxStore.getState().publish({
      documentId: "doc_1" as never,
      items,
      waitingSlugs,
      outdatedIds,
      actions,
    });
  });
}

let container: HTMLDivElement;
let root: Root;

function panel(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-testid="agents-panel"]');
  expect(element).not.toBeNull();
  return element!;
}

function byTestId(testId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

function buttonsNamed(name: string | RegExp): HTMLButtonElement[] {
  return [...panel().querySelectorAll<HTMLButtonElement>("button")].filter((button) => {
    const text = button.getAttribute("aria-label") ?? button.textContent ?? "";
    return typeof name === "string" ? text.trim() === name : name.test(text);
  });
}

function click(element: HTMLElement): void {
  act(() => {
    element.click();
  });
}

beforeEach(() => {
  queryResults.value = new Map<string, unknown>([
    [getFunctionName(api.personas.listPersonas), PERSONAS],
    [getFunctionName(api.personaFindings.listFindingsForDocument), FINDING_ROWS],
    [getFunctionName(api.personaRuns.listPersonaRunFailures), []],
    [getFunctionName(api.personas.getPersonasBySlugs), []],
  ]);
  enabled.slugs = ["builtin/tone", "builtin/qa"];
  requestPersonaSweep.mockClear();
  actions.apply.mockClear();
  actions.dismiss.mockClear();
  useAgentsPanelStore.setState({ isOpen: false, tab: "suggestions", filterSlug: null });
  useSuggestionInboxStore.getState().reset();
  publishInbox(ITEMS);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root.render(<AgentsPanel />);
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.body.innerHTML = "";
});

describe("opening the Agents panel", () => {
  it("opens on Suggestions with every pending card and Apply as the primary action", () => {
    act(() => openAgentsPanel());
    expect(panel().dataset.tab).toBe("suggestions");
    expect(byTestId("agents-tab-suggestions")?.getAttribute("aria-selected")).toBe("true");
    expect(byTestId("agents-tab-suggestions-count")?.textContent).toBe("2");
    expect(panel().querySelectorAll('[data-testid="suggestion-inbox-card"]')).toHaveLength(2);
    expect(panel().textContent).toContain("To review");
    expect(panel().textContent).toContain("Make the button say what you get");
    expect(buttonsNamed("Apply")).toHaveLength(2);
  });

  it("answers openPanel(\"agents\") with the Agents tab and its roster", () => {
    act(() => requestUiSurfaceOpen("agents"));
    expect(panel().dataset.tab).toBe("agents");
    expect(byTestId("agents-roster-tab")).not.toBeNull();
    expect(byTestId("agents-roster-row-builtin-tone")).not.toBeNull();
    expect(byTestId("agents-roster-row-builtin-a11y")?.textContent).toContain("Off");
    expect(byTestId("personas-paused-toggle")).not.toBeNull();
    expect(byTestId("agents-create-button")?.textContent).toContain("Create agent");
  });

  it("answers openPanel(\"recommendations\") and the demo's attention cue with Suggestions", () => {
    act(() => requestUiSurfaceOpen("agents"));
    act(() => requestUiSurfaceOpen("recommendations"));
    expect(panel().dataset.tab).toBe("suggestions");

    act(() => useAgentsPanelStore.getState().closeAgentsPanel());
    act(() => requestUiSurfaceAttention("suggestions"));
    expect(useAgentsPanelStore.getState().isOpen).toBe(true);
    expect(panel().dataset.tab).toBe("suggestions");
  });

  it("opens filtered to one agent: only its cards, its avatar pressed", () => {
    act(() => openAgentsPanel({ tab: "suggestions", slug: "builtin/qa" }));
    const cards = panel().querySelectorAll('[data-testid="suggestion-inbox-card"]');
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain("Check the second button");
    expect(byTestId("agents-filter-builtin-qa")?.getAttribute("aria-pressed")).toBe("true");
    expect(byTestId("agents-filter-all")?.getAttribute("aria-pressed")).toBe("false");

    click(byTestId("agents-filter-all")!);
    expect(panel().querySelectorAll('[data-testid="suggestion-inbox-card"]')).toHaveLength(2);
  });

  it("marks agents that are off with a dashed outline in the filter row", () => {
    act(() => openAgentsPanel());
    expect(byTestId("agents-filter-builtin-a11y")?.dataset.status).toBe("off");
    expect(byTestId("agents-filter-builtin-a11y")?.className).toContain("border-dashed");
    expect(byTestId("agents-filter-builtin-tone")?.dataset.status).toBe("on");
  });
});

describe("Check now", () => {
  it("sweeps every enabled agent when unfiltered", () => {
    act(() => openAgentsPanel());
    click(byTestId("persona-check-now")!);
    expect(requestPersonaSweep).toHaveBeenCalledWith({
      documentId: "doc_1",
      personaSlugs: ["builtin/tone", "builtin/qa"],
      announcedNames: ["Tone Police", "QA Reviewer"],
    });
  });

  it("sweeps only the filtered agent", () => {
    act(() => openAgentsPanel({ slug: "builtin/tone" }));
    click(byTestId("persona-check-now")!);
    expect(requestPersonaSweep).toHaveBeenCalledWith({
      documentId: "doc_1",
      personaSlugs: ["builtin/tone"],
      announcedNames: ["Tone Police"],
    });
  });

  it("is disabled when the filtered agent is off", () => {
    act(() => openAgentsPanel({ slug: "builtin/a11y" }));
    const button = byTestId("persona-check-now") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });
});

describe("acting on a card", () => {
  it("Apply and Dismiss go to the inbox actions and the panel stays open", () => {
    act(() => openAgentsPanel({ slug: "builtin/tone" }));
    click(buttonsNamed("Apply")[0]!);
    expect(actions.apply).toHaveBeenCalledWith("f_tone");
    expect(useAgentsPanelStore.getState().isOpen).toBe(true);

    click(buttonsNamed("Dismiss Tone Police suggestion")[0]!);
    expect(actions.dismiss).toHaveBeenCalledWith("f_tone");
    expect(useAgentsPanelStore.getState().isOpen).toBe(true);
  });

  it("offers Ask in chat on advice that has no edit but carries a prompt", () => {
    publishInbox([
      makeItem({ id: "f_advice", canApply: false, suggestedPrompt: "Rewrite the hero line" }),
    ]);
    act(() => openAgentsPanel());
    expect(buttonsNamed("Apply")).toHaveLength(0);
    expect(byTestId("suggestion-inbox-ask-in-chat")).not.toBeNull();
  });
});

describe("Earlier and the backlog", () => {
  it("lists only applied and dismissed findings, collapsed until asked", () => {
    act(() => openAgentsPanel());
    expect(byTestId("agents-earlier-list")).toBeNull();
    expect(byTestId("agents-earlier-toggle")?.textContent).toContain("2");

    click(byTestId("agents-earlier-toggle")!);
    const rows = [...panel().querySelectorAll<HTMLElement>('[data-testid="recommendation-row"]')];
    expect(rows.map((row) => row.dataset.findingStatus)).toEqual(["applied", "dismissed"]);
    expect(panel().textContent).not.toContain("Open one");
    expect(rows.map((row) => row.querySelector('[data-testid="recommendation-status"]')?.textContent)).toEqual([
      "Applied",
      "Dismissed",
    ]);
  });

  it("narrows Earlier to the filtered agent", () => {
    act(() => openAgentsPanel({ slug: "builtin/qa" }));
    click(byTestId("agents-earlier-toggle")!);
    const rows = panel().querySelectorAll<HTMLElement>('[data-testid="recommendation-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.dataset.findingStatus).toBe("dismissed");
  });

  it("counts open findings the card cap is holding back", () => {
    publishInbox(ITEMS, { waitingSlugs: ["builtin/tone", "builtin/tone", "builtin/qa"] });
    act(() => openAgentsPanel());
    expect(byTestId("agents-waiting-count")?.textContent).toContain("+3 more waiting");
    expect(byTestId("agents-tab-suggestions-count")?.textContent).toBe("5");

    act(() => useAgentsPanelStore.getState().setFilterSlug("builtin/qa"));
    expect(byTestId("agents-waiting-count")?.textContent).toContain("+1 more waiting");
  });
});

describe("outdated suggestions", () => {
  /*
    The demo bug: applying Tone Police's rewrite changed the block Date
    Checker's finding was about. The controller marks it outdated and stops
    offering it; the panel must list it under Earlier as Outdated, not lose
    it, and stop counting it as pending.
  */
  beforeEach(() => {
    queryResults.value.set(getFunctionName(api.personaFindings.listFindingsForDocument), [
      makeFindingRow({ findingId: "f_date", personaSlug: "builtin/qa", status: "open", title: "Conflicting sale end dates" }),
      ...FINDING_ROWS,
    ]);
  });

  it("moves an outdated finding to Earlier labelled Outdated and out of the counts", () => {
    publishInbox([ITEMS[0]!], { outdatedIds: ["f_date"] });
    act(() => openAgentsPanel({ slug: "builtin/qa" }));
    expect(panel().textContent).toContain("QA Reviewer has nothing for you right now.");
    expect(byTestId("agents-tab-suggestions-count")?.textContent).toBe("1");
    expect(byTestId("agents-earlier-toggle")?.textContent).toContain("2");

    click(byTestId("agents-earlier-toggle")!);
    const rows = [...panel().querySelectorAll<HTMLElement>('[data-testid="recommendation-row"]')];
    expect(rows.map((row) => row.dataset.findingStatus)).toEqual(["outdated", "dismissed"]);
    const status = rows[0]!.querySelector<HTMLElement>('[data-testid="recommendation-status"]');
    expect(status?.textContent).toBe("Outdated");
    expect(status?.title).toContain("An edit changed this part of the email");
    expect(panel().textContent).toContain("Conflicting sale end dates");
  });

  it("lists a persisted outdated row under Earlier after a reload, with no local verdict", () => {
    queryResults.value.set(getFunctionName(api.personaFindings.listFindingsForDocument), [
      makeFindingRow({ findingId: "f_date", personaSlug: "builtin/qa", status: "outdated", title: "Conflicting sale end dates" }),
      ...FINDING_ROWS,
    ]);
    publishInbox([ITEMS[0]!]);
    act(() => openAgentsPanel({ slug: "builtin/qa" }));
    expect(byTestId("agents-earlier-toggle")?.textContent).toContain("2");

    click(byTestId("agents-earlier-toggle")!);
    const rows = [...panel().querySelectorAll<HTMLElement>('[data-testid="recommendation-row"]')];
    expect(rows.map((row) => row.dataset.findingStatus)).toEqual(["outdated", "dismissed"]);
    expect(rows[0]!.querySelector('[data-testid="recommendation-status"]')?.textContent).toBe("Outdated");
  });

  it("keeps an open finding that is not outdated out of Earlier", () => {
    publishInbox(ITEMS);
    act(() => openAgentsPanel({ slug: "builtin/qa" }));
    click(byTestId("agents-earlier-toggle")!);
    expect(panel().querySelector('[data-testid="agents-earlier-list"]')?.textContent).not.toContain(
      "Conflicting sale end dates",
    );
  });
});

describe("nothing to review", () => {
  it("shows the empty state with Check now", () => {
    publishInbox([]);
    act(() => openAgentsPanel());
    expect(panel().textContent).toContain("Nothing to review");
    expect(panel().querySelectorAll('[data-testid="suggestion-inbox-card"]')).toHaveLength(0);
    expect(byTestId("persona-check-now")).not.toBeNull();
    expect(panel().querySelectorAll('[data-testid="persona-check-now"]')).toHaveLength(2);
  });

  it("names the filtered agent when it has nothing", () => {
    act(() => openAgentsPanel({ slug: "builtin/a11y" }));
    expect(panel().textContent).toContain("Nothing to review");
    expect(panel().textContent).toContain("Accessibility has nothing for you right now.");
  });
});

import { createDemoDocument, type EmailDocument } from "@flock/email-sdk";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stableStringify } from "@/lib/suggestions/serialize-block";
import type { McpCaller } from "./caller";

const generateObjectMock = vi.hoisted(() => vi.fn());

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateObject: generateObjectMock,
}));
vi.mock("@/lib/model-budget", () => ({
  reserveModelBudget: async () => ({ isAllowed: true }),
}));

import { registerReviewTools } from "./tools-review";

/*
  An in-memory Convex for the document, persona and findings functions the
  review tools and the shared runner call. Two drafts: doc_mine on the
  caller's canvas and doc_theirs on someone else's.
*/

const STYLIST_SLUG = "builtin/styling-recommender";
const TONE_SLUG = "builtin/tone-police";

function personaRow(slug: string, name: string) {
  return {
    slug,
    name,
    color: "#0d9488",
    capabilityMode: "advisory" as const,
    personaMarkdown: `---\nname: ${name}\ndescription: ${name} reviews emails.\n---\n\nBe helpful.`,
    cooldownSeconds: 45,
    isBuiltIn: true,
  };
}

const PERSONA_ROWS = [personaRow(STYLIST_SLUG, "Styling Recommender"), personaRow(TONE_SLUG, "Tone Police")];

interface FindingRow {
  findingId: string;
  documentId: string;
  personaSlug: string;
  personaName: string;
  personaColor: string;
  patternKey: string;
  title: string;
  description: string;
  targetBlockNames: string[];
  targetBlockIds: string[];
  ops: unknown[];
  suggestedPrompt?: string;
  targetSnapshots: Record<string, string>;
  status: "open" | "dismissed" | "applied" | "outdated";
  createdAtMs: number;
}

function createFakeConvex({ doc = createDemoDocument(), findings = [] as FindingRow[] } = {}) {
  const documents: Record<string, { canvasId: string; doc: EmailDocument }> = {
    doc_mine: { canvasId: "canvas_mine", doc },
    doc_theirs: { canvasId: "canvas_theirs", doc },
  };
  const state = { findings: [...findings] };
  const calls: { name: string; args: Record<string, unknown> }[] = [];

  async function query(reference: unknown, args: Record<string, unknown>) {
    const name = getFunctionName(reference as never);
    calls.push({ name, args });
    switch (name) {
      case "documents:getDocumentByKey": {
        const row = documents[args.documentKey as string];
        return row === undefined
          ? null
          : { documentId: args.documentKey, canvasId: row.canvasId, name: "Spring sale", doc: row.doc, isDemo: false };
      }
      case "canvases:listMyCanvases":
        return [{ canvasId: "canvas_mine" }];
      case "personas:listPersonas":
        return PERSONA_ROWS;
      case "personas:getPersonasBySlugs":
        return PERSONA_ROWS.filter((row) => (args.slugs as string[]).includes(row.slug));
      case "personaFindings:listOpenFindings":
        return state.findings
          .filter((row) => row.documentId === args.documentId && row.status === "open")
          .map((row) =>
            Object.fromEntries(Object.entries(row).filter(([key]) => key !== "documentId" && key !== "status")),
          );
      case "personaFindings:listFindingsForDocument":
        return state.findings
          .filter((row) => row.documentId === args.documentId)
          .map((row) => ({
            findingId: row.findingId,
            personaSlug: row.personaSlug,
            personaName: row.personaName,
            personaColor: row.personaColor,
            title: row.title,
            description: row.description,
            targetBlockNames: row.targetBlockNames,
            status: row.status,
            isActionable: row.ops.length > 0,
            createdAtMs: row.createdAtMs,
          }));
      default:
        throw new Error(`Unexpected query ${name}`);
    }
  }

  async function mutation(reference: unknown, args: Record<string, unknown>) {
    const name = getFunctionName(reference as never);
    calls.push({ name, args });
    switch (name) {
      case "personas:setPersonaStatus":
      case "personaFindings:pruneStaleFindings":
      case "personaRuns:clearPersonaRunFailures":
      case "personaRuns:recordPersonaRunFailures":
        return null;
      case "authCredits:spend":
        return { isAllowed: true, balance: { remaining: 41 } };
      case "personaFindings:recordFindings": {
        for (const finding of args.findings as Omit<FindingRow, "findingId" | "documentId" | "status" | "createdAtMs">[]) {
          state.findings.push({
            ...finding,
            findingId: `finding_${state.findings.length + 1}`,
            documentId: args.documentId as string,
            status: "open",
            createdAtMs: 2_000,
          });
        }
        return null;
      }
      case "personaFindings:dismissFinding":
      case "personaFindings:markFindingApplied": {
        const row = state.findings.find((candidate) => candidate.findingId === args.findingId);
        if (row !== undefined) {
          row.status = name.endsWith("dismissFinding") ? "dismissed" : "applied";
        }
        return null;
      }
      default:
        throw new Error(`Unexpected mutation ${name}`);
    }
  }

  return { state, calls, convex: { query: vi.fn(query), mutation: vi.fn(mutation) } };
}

interface ToolResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent: Record<string, unknown>;
}

function registerTools(options: Parameters<typeof createFakeConvex>[0] = {}) {
  const fake = createFakeConvex(options);
  const caller: McpCaller = {
    convex: fake.convex as unknown as McpCaller["convex"],
    userId: "user_1",
    email: null,
    name: null,
    isAnonymous: false,
    sessionId: "user_1",
  };
  const handlers = new Map<string, (args: unknown, ctx: unknown) => Promise<ToolResult>>();
  registerReviewTools({
    server: { registerTool: (...args: unknown[]) => handlers.set(args[0] as string, args[2] as never) } as never,
    caller,
    origin: "https://x.test",
  });
  function call(name: string, args: Record<string, unknown>) {
    return handlers.get(name)!(args, { mcpReq: { _meta: {}, notify: vi.fn() } });
  }
  function callNames(): string[] {
    return fake.calls.map((entry) => entry.name);
  }
  return { call, fake, callNames };
}

function openFinding(overrides: Partial<FindingRow>): FindingRow {
  return {
    findingId: "finding_x",
    documentId: "doc_mine",
    personaSlug: STYLIST_SLUG,
    personaName: "Styling Recommender",
    personaColor: "#0d9488",
    patternKey: `persona:${STYLIST_SLUG}|btn_scnd`,
    title: "Center the second button",
    description: "It sits left of the first one.",
    targetBlockNames: ['the button labeled "Shop"'],
    targetBlockIds: ["btn_scnd"],
    ops: [{ name: "updateBlockProperties", blockId: "btn_scnd", properties: { align: "center" } }],
    targetSnapshots: {},
    status: "open",
    createdAtMs: 1_000,
    ...overrides,
  };
}

beforeEach(() => {
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";
  generateObjectMock.mockReset();
  generateObjectMock.mockResolvedValue({
    object: {
      findings: [
        {
          personaSlug: STYLIST_SLUG,
          title: "Center the second button",
          description: "It sits left of the first one.",
          targetBlockNames: ['the button labeled "Shop"'],
          targetBlockIds: ["btn_scnd"],
          proposedEdits: [{ blockId: "btn_scnd", property: "align", value: "center" }],
          suggestedPrompt: "Center the second button.",
        },
      ],
    },
    usage: { inputTokens: 10, outputTokens: 10 },
  });
});

afterEach(() => {
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
});

describe("ownership", () => {
  it("treats another person's draft as not found and never reviews or reads its findings", async () => {
    const { call, callNames } = registerTools();

    const review = await call("review_email", { documentId: "doc_theirs" });
    const findings = await call("list_findings", { documentId: "doc_theirs" });

    for (const result of [review, findings]) {
      expect(result.isError).toBe(true);
      expect(result.structuredContent.error).toMatchObject({ code: "NOT_FOUND" });
    }
    expect(generateObjectMock).not.toHaveBeenCalled();
    expect(callNames()).not.toContain("authCredits:spend");
    expect(callNames().some((name) => name.startsWith("personaFindings:"))).toBe(false);
  });

  it("refuses to resolve a finding that belongs to another person's draft", async () => {
    const { call, callNames } = registerTools({
      findings: [openFinding({ findingId: "finding_theirs", documentId: "doc_theirs" })],
    });

    const viaTheirDraft = await call("resolve_finding", { documentId: "doc_theirs", findingId: "finding_theirs", action: "dismiss" });
    const viaMyDraft = await call("resolve_finding", { documentId: "doc_mine", findingId: "finding_theirs", action: "dismiss" });

    expect(viaTheirDraft.structuredContent.error).toMatchObject({ code: "NOT_FOUND" });
    expect(viaMyDraft.structuredContent.error).toMatchObject({ code: "NOT_FOUND" });
    expect(callNames()).not.toContain("personaFindings:dismissFinding");
  });
});

describe("review_email", () => {
  it("quotes one credit and spends nothing until the person confirms, then runs the shared review once for every persona and records its findings", async () => {
    const { call, fake, callNames } = registerTools();

    const preview = await call("review_email", { documentId: "doc_mine" });
    expect(preview.isError).toBeUndefined();
    expect(preview.structuredContent).toMatchObject({
      status: "confirmation_required",
      preview: { totalCredits: 1, personaSlugs: [STYLIST_SLUG, TONE_SLUG] },
    });
    expect(generateObjectMock).not.toHaveBeenCalled();
    expect(callNames()).not.toContain("authCredits:spend");
    expect(callNames()).not.toContain("personaFindings:recordFindings");

    const done = await call("review_email", {
      documentId: "doc_mine",
      confirmationId: preview.structuredContent.confirmationId,
    });

    expect(done.isError).toBeUndefined();
    expect(generateObjectMock).toHaveBeenCalledTimes(1);
    const { system } = generateObjectMock.mock.calls[0]![0] as { system: string };
    expect(system).toContain(`slug: ${STYLIST_SLUG}`);
    expect(system).toContain(`slug: ${TONE_SLUG}`);
    expect(fake.calls.filter((entry) => entry.name === "authCredits:spend").map((entry) => entry.args.amount)).toEqual([1]);
    expect(callNames()).toContain("personaFindings:recordFindings");

    expect(done.structuredContent).toMatchObject({ creditsCharged: 1, remainingCredits: 41, newFindingCount: 1 });
    expect(done.structuredContent.personas).toEqual([
      {
        slug: STYLIST_SLUG,
        name: "Styling Recommender",
        findings: [
          expect.objectContaining({
            findingId: "finding_1",
            targetBlockIds: ["btn_scnd"],
            isNew: true,
            suggestedEdits: [{ name: "updateBlockProperties", blockId: "btn_scnd", properties: { align: "center" } }],
          }),
        ],
      },
      { slug: TONE_SLUG, name: "Tone Police", findings: [] },
    ]);
  }, 10_000);

  it("rejects a persona the caller cannot use before quoting or spending anything", async () => {
    const { call, callNames } = registerTools();

    const result = await call("review_email", { documentId: "doc_mine", personaSlugs: ["user/someone-elses"] });

    expect(result.structuredContent.error).toMatchObject({ code: "INVALID_INPUT" });
    expect(result.structuredContent.status).toBeUndefined();
    expect(callNames()).not.toContain("authCredits:spend");
  });

  it("starts at once without a confirmation when the review costs nothing", async () => {
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    const { call, callNames } = registerTools();

    const result = await call("review_email", { documentId: "doc_mine", personaSlugs: [TONE_SLUG] });

    expect(result.structuredContent.status).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ creditsCharged: 0 });
    expect(callNames()).not.toContain("authCredits:spend");
  }, 10_000);
});

describe("list_findings and resolve_finding", () => {
  it("withholds the suggested edits of a finding whose blocks changed since the review", async () => {
    const doc = createDemoDocument();
    const { call } = registerTools({
      doc,
      findings: [
        openFinding({
          findingId: "finding_fresh",
          targetSnapshots: { btn_scnd: stableStringify(doc.btn_scnd) },
        }),
        openFinding({
          findingId: "finding_stale",
          patternKey: "stale",
          targetSnapshots: { btn_scnd: "an older version of the block" },
        }),
      ],
    });

    const result = await call("list_findings", { documentId: "doc_mine" });
    const findings = result.structuredContent.findings as Array<{ findingId: string; isStale: boolean; suggestedEdits: unknown }>;

    expect(findings.find((finding) => finding.findingId === "finding_fresh")).toMatchObject({
      isStale: false,
      suggestedEdits: [{ name: "updateBlockProperties", blockId: "btn_scnd", properties: { align: "center" } }],
    });
    expect(findings.find((finding) => finding.findingId === "finding_stale")).toMatchObject({
      isStale: true,
      suggestedEdits: null,
    });
  });

  it("marks the caller's own finding applied, then leaves it alone on a repeat", async () => {
    const { call, fake } = registerTools({ findings: [openFinding({ findingId: "finding_mine" })] });

    const first = await call("resolve_finding", { documentId: "doc_mine", findingId: "finding_mine", action: "applied" });
    const again = await call("resolve_finding", { documentId: "doc_mine", findingId: "finding_mine", action: "dismiss" });

    expect(first.structuredContent).toMatchObject({ status: "applied", hasChanged: true });
    expect(again.structuredContent).toMatchObject({ status: "applied", hasChanged: false });
    expect(fake.state.findings[0]!.status).toBe("applied");
    expect(fake.calls.filter((entry) => entry.name.startsWith("personaFindings:") && entry.name !== "personaFindings:listFindingsForDocument")).toHaveLength(1);
  });

  it("lists outdated findings on request as closed and stale, and leaves them alone on resolve", async () => {
    const { call, fake } = registerTools({
      findings: [
        openFinding({ findingId: "finding_open" }),
        { ...openFinding({ findingId: "finding_outdated", patternKey: "outdated" }), status: "outdated" },
      ],
    });

    const open = await call("list_findings", { documentId: "doc_mine" });
    const outdated = await call("list_findings", { documentId: "doc_mine", status: "outdated" });
    const resolved = await call("resolve_finding", {
      documentId: "doc_mine",
      findingId: "finding_outdated",
      action: "dismiss",
    });

    expect((open.structuredContent.findings as Array<{ findingId: string }>).map((finding) => finding.findingId)).toEqual([
      "finding_open",
    ]);
    expect(outdated.structuredContent.findings).toEqual([
      expect.objectContaining({ findingId: "finding_outdated", status: "outdated", isStale: true, suggestedEdits: null }),
    ]);
    expect(resolved.structuredContent).toMatchObject({ status: "outdated", hasChanged: false });
    expect(fake.state.findings[1]!.status).toBe("outdated");
  });
});

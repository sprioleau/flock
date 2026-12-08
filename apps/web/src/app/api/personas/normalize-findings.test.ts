import { createDemoDocument } from "@flock/email-sdk";
import { describe, expect, it, vi } from "vitest";
import type { RunnerOutputFinding } from "./finding-schema";
import { logFindingOutcomes, normalizeRunnerFindings } from "./normalize-findings";

const STYLIST = { slug: "builtin/styling-recommender", name: "Styling Recommender", color: "#0d9488" };
const TONE = { slug: "builtin/tone-police", name: "Tone Police", color: "#e11d48" };

function buildFinding(overrides: Partial<RunnerOutputFinding> = {}): RunnerOutputFinding {
  return {
    personaSlug: STYLIST.slug,
    title: "The two buttons have drifted apart",
    description: "The second button uses a different color.",
    targetBlockNames: ['the button labeled "Shop the spring lineup"'],
    targetBlockIds: ["btn_scnd"],
    suggestedPrompt: "Make the second button match the first one.",
    ...overrides,
  };
}

describe("normalizeRunnerFindings", () => {
  it("keeps a finding whose edits apply, with Apply and without the chat handoff", () => {
    const { findings, outcomes } = normalizeRunnerFindings({
      doc: createDemoDocument(),
      personas: [STYLIST],
      findings: [
        buildFinding({ proposedEdits: [{ blockId: "btn_scnd", property: "align", value: "center" }] }),
      ],
    });
    expect(outcomes).toEqual([]);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.ops).toHaveLength(1);
    expect(findings[0]!.suggestedPrompt).toBeUndefined();
  });

  it("downgrades a finding whose edit does not fit the block, keeps its chat handoff and reports why", () => {
    const { findings, outcomes } = normalizeRunnerFindings({
      doc: createDemoDocument(),
      personas: [STYLIST],
      findings: [
        buildFinding({ proposedEdits: [{ blockId: "btn_scnd", property: "thickness", value: "2" }] }),
      ],
    });
    expect(findings[0]!.ops).toEqual([]);
    expect(findings[0]!.suggestedPrompt).toBe("Make the second button match the first one.");
    expect(outcomes).toEqual([
      expect.objectContaining({
        kind: "downgraded",
        reason: "edits-did-not-apply",
        proposedProperties: ["thickness"],
      }),
    ]);
  });

  it("drops findings for unknown agents and missing blocks, reporting each reason", () => {
    const { findings, outcomes } = normalizeRunnerFindings({
      doc: createDemoDocument(),
      personas: [STYLIST],
      findings: [
        buildFinding({ personaSlug: "builtin/made-up" }),
        buildFinding({ targetBlockIds: ["btn_gone"] }),
      ],
    });
    expect(findings).toEqual([]);
    expect(outcomes.map((outcome) => outcome.reason)).toEqual(["unknown-persona", "no-known-targets"]);
  });

  it("keeps the first two findings per agent and drops the rest without touching other agents", () => {
    const { findings, outcomes } = normalizeRunnerFindings({
      doc: createDemoDocument(),
      personas: [STYLIST, TONE],
      findings: [
        buildFinding({ title: "one" }),
        buildFinding({ title: "two" }),
        buildFinding({ title: "three" }),
        buildFinding({ title: "tone one", personaSlug: TONE.slug, targetBlockIds: ["txt_push"] }),
      ],
    });
    expect(findings.map((finding) => finding.title)).toEqual(["one", "two", "tone one"]);
    expect(outcomes).toEqual([expect.objectContaining({ kind: "dropped", reason: "over-persona-limit", title: "three" })]);
  });
});

describe("logFindingOutcomes", () => {
  it("writes one structured warning per dropped or downgraded finding", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    logFindingOutcomes({
      traceId: "trace-1",
      outcomes: [
        { kind: "dropped", reason: "no-known-targets", personaSlug: STYLIST.slug, title: "t", targetBlockIds: [] },
      ],
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0]![0] as string)).toMatchObject({
      tag: "flock.personas.findingDropped",
      traceId: "trace-1",
      reason: "no-known-targets",
    });
    warn.mockRestore();
  });
});

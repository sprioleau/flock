import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  FINDING_TEXT_CAPS,
  runnerOutputSchema,
  truncateFindingProse,
  truncateFindingText,
} from "./finding-schema";

/*
  Regression: a long visible label (a wordy button) used to fail the WHOLE
  persona run — the structured-output schema hard-capped targetBlockNames at
  60 chars and generateObject rejects any schema violation. Prose fields now
  validate as plain strings and the route truncates on receipt instead.
*/

const LONG_LABEL =
  'the button labeled "Join thousands of happy customers who transformed their ' +
  'email marketing with our revolutionary AI-powered platform today"';

function buildFinding(overrides: Record<string, unknown> = {}) {
  return {
    personaSlug: "builtin/tone-police",
    title: "Button label clashes with the friendly tone",
    description: "The long hard-sell label clashes with the email's warm voice.",
    targetBlockNames: [LONG_LABEL],
    targetBlockIds: ["btn_t9u0"],
    suggestedPrompt: "Make the button label match the friendly tone of the rest of the email.",
    ...overrides,
  };
}

describe("runnerOutputSchema (long-label reliability)", () => {
  it("accepts a targetBlockName far beyond the old 60-char cap", () => {
    expect(LONG_LABEL.length).toBeGreaterThan(60);
    const result = runnerOutputSchema.safeParse({ findings: [buildFinding()] });
    expect(result.success).toBe(true);
  });

  it("accepts over-long title and description prose too (same failure family)", () => {
    const result = runnerOutputSchema.safeParse({
      findings: [
        buildFinding({
          title: "t".repeat(400),
          description: "d".repeat(2000),
        }),
      ],
    });
    expect(result.success).toBe(true);
  });

  it("accepts more findings than one run used to allow, so an obedient model never fails the run", () => {
    /*
      Regression: findings.max(4) beside "two per agent" across eight agents
      turned a valid answer into a 502. Counts are capped after parsing now.
    */
    const findings = Array.from({ length: 16 }, (_, index) =>
      buildFinding({ title: `Finding ${index}`, targetBlockIds: ["a", "b", "c", "d", "e", "f", "g"] }),
    );
    expect(runnerOutputSchema.safeParse({ findings }).success).toBe(true);
  });

  it("only lets an edit name a real editable property", () => {
    const withInventedProperty = runnerOutputSchema.safeParse({
      findings: [
        buildFinding({ proposedEdits: [{ blockId: "btn_t9u0", property: "fontWeight", value: "700" }] }),
      ],
    });
    expect(withInventedProperty.success).toBe(false);
  });
});

describe("runnerOutputSchema (suggestedPrompt — main-agent handoff)", () => {
  it("accepts an op-less finding carrying a suggestedPrompt", () => {
    const result = runnerOutputSchema.safeParse({
      findings: [
        buildFinding({
          suggestedPrompt:
            "Help me replace the hero image's placeholder URL with a real image from my website.",
        }),
      ],
    });
    expect(result.success).toBe(true);
  });

  it("requires the handoff prompt even on findings that carry edits", () => {
    /*
      An edit can still fail its dry-run; the prompt is what keeps the
      downgraded finding actionable.
    */
    const result = runnerOutputSchema.safeParse({
      findings: [
        buildFinding({
          suggestedPrompt: undefined,
          proposedEdits: [{ blockId: "btn_t9u0", property: "align", value: "center" }],
        }),
      ],
    });
    expect(result.success).toBe(false);
  });

  it("accepts an over-long suggestedPrompt (same no-hard-cap reliability rule)", () => {
    const result = runnerOutputSchema.safeParse({
      findings: [buildFinding({ suggestedPrompt: "p".repeat(2000) })],
    });
    expect(result.success).toBe(true);
  });
});

describe("runnerOutputSchema (copy rewrites)", () => {
  it("accepts a finding whose fix is a plain-text rewrite", () => {
    const result = runnerOutputSchema.safeParse({
      findings: [
        buildFinding({
          proposedCopyEdits: [
            { blockId: "txt_a1b2", text: "A calmer opening line.\nAnd the paragraph under it." },
          ],
        }),
      ],
    });
    expect(result.success).toBe(true);
  });

  it("accepts a finding carrying both a property edit and a copy rewrite", () => {
    const result = runnerOutputSchema.safeParse({
      findings: [
        buildFinding({
          proposedEdits: [{ blockId: "btn_t9u0", property: "align", value: "center" }],
          proposedCopyEdits: [{ blockId: "txt_a1b2", text: "A calmer opening line." }],
        }),
      ],
    });
    expect(result.success).toBe(true);
  });

  it("stays emittable by Gemini: no anyOf, no const, no numeric enum anywhere", () => {
    /*
      THE REASON THE CONTRACT IS TWO FLAT ARRAYS rather than one array of a
      discriminated union. This schema goes to generateObject as a provider
      response schema, and this project has already had to hand-rewrite
      numeric literals at the glue layer (api/chat/model-schema.ts) after
      Gemini rejected them live. A union or a nested rich-text document would
      reintroduce exactly that failure — so assert the shape stays flat.
    */
    const jsonSchema = z.toJSONSchema(runnerOutputSchema, {
      io: "input",
      unrepresentable: "any",
    });
    const offenders: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) {
        node.forEach((child, index) => walk(child, `${path}[${index}]`));
        return;
      }
      if (typeof node !== "object" || node === null) {
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        if (key === "anyOf" || key === "oneOf" || key === "allOf" || key === "const") {
          offenders.push(`${path}.${key}`);
        }
        if (key === "enum" && Array.isArray(value) && value.some((v) => typeof v === "number")) {
          offenders.push(`${path}.enum (numeric)`);
        }
        walk(value, `${path}.${key}`);
      }
    };
    walk(jsonSchema, "$");
    expect(offenders).toEqual([]);
  });
});

describe("truncateFindingText", () => {
  it("returns short text unchanged (byte-stable under the cap)", () => {
    expect(truncateFindingText({ text: "short", cap: 60 })).toBe("short");
  });

  it("truncates to the cap with a trailing ellipsis", () => {
    const truncated = truncateFindingText({ text: "x".repeat(200), cap: 60 });
    expect(truncated.length).toBeLessThanOrEqual(60);
    expect(truncated.endsWith("…")).toBe(true);
  });
});

describe("truncateFindingProse", () => {
  it("caps every prose field and leaves ids/edits untouched", () => {
    const parsed = runnerOutputSchema.parse({
      findings: [
        buildFinding({
          title: "t".repeat(400),
          description: "d".repeat(2000),
          proposedEdits: [{ blockId: "btn_t9u0", property: "label", value: "Join us" }],
        }),
      ],
    });
    const truncated = truncateFindingProse(parsed.findings[0]!);
    expect(truncated.title.length).toBeLessThanOrEqual(FINDING_TEXT_CAPS.title);
    expect(truncated.description.length).toBeLessThanOrEqual(FINDING_TEXT_CAPS.description);
    for (const name of truncated.targetBlockNames) {
      expect(name.length).toBeLessThanOrEqual(FINDING_TEXT_CAPS.targetBlockName);
    }
    expect(truncated.targetBlockIds).toEqual(["btn_t9u0"]);
    expect(truncated.proposedEdits).toEqual([
      { blockId: "btn_t9u0", property: "label", value: "Join us" },
    ]);
  });

  it("caps suggestedPrompt with the same ellipsis backstop", () => {
    const parsed = runnerOutputSchema.parse({
      findings: [buildFinding({ suggestedPrompt: "p".repeat(2000) })],
    });
    const truncated = truncateFindingProse(parsed.findings[0]!);
    expect(truncated.suggestedPrompt!.length).toBeLessThanOrEqual(
      FINDING_TEXT_CAPS.suggestedPrompt,
    );
    expect(truncated.suggestedPrompt!.endsWith("…")).toBe(true);
  });

  it("never truncates a copy rewrite — that text is the email, not prose about it", () => {
    /*
      The backstop exists to keep CARDS card-sized. A rewrite is content on
      its way into the user's email; ellipsizing it would ship a
      half-sentence. Over-long rewrites are refused in finding-ops.ts instead.
    */
    const longRewrite = "Every bag is roasted the morning it ships. ".repeat(30);
    const parsed = runnerOutputSchema.parse({
      findings: [
        buildFinding({ proposedCopyEdits: [{ blockId: "txt_a1b2", text: longRewrite }] }),
      ],
    });
    const truncated = truncateFindingProse(parsed.findings[0]!);
    expect(truncated.proposedCopyEdits).toEqual([{ blockId: "txt_a1b2", text: longRewrite }]);
  });
});

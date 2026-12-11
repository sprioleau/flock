import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { google } from "@ai-sdk/google";
import { generateDocumentOutline } from "@flock/agent";
import {
  createDemoDocument,
  createSampleDocument,
  createStarterDocument,
  renderToHTML,
  type EmailDocument,
} from "@flock/email-sdk";
import { BUILT_IN_PERSONAS } from "@convex/personas";
import { generateObject, type ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { routeMarkupSkills } from "@/app/api/chat/markup-variant";
import { designJudgeModelOutputSchema, normalizeDesignReview } from "@/app/api/design-judge/contract";
import { DESIGN_JUDGE_FIXTURES } from "@/app/api/design-judge/fixtures";
import { buildDesignJudgeUserPrompt, DESIGN_JUDGE_SYSTEM_PROMPT } from "@/app/api/design-judge/prompt";
import { DESIGN_JUDGE_MODEL_ID, MODEL_TIMEOUT_MS, OUTLINE_MAX_TEXT_CHARS } from "@/app/api/design-judge/route";
import { runnerOutputSchema } from "@/app/api/personas/finding-schema";
import {
  PERSONA_CONDUCT_STATIC,
  PERSONA_MODEL_ID,
  PERSONA_OUTLINE_MAX_TEXT_CHARS,
} from "@/app/api/personas/run-review";
import { captureEmailScreenshot } from "@/lib/mcp/email-screenshot";
import { CLEF_MODELS, readClefConfig, type ClefModel } from "../clef-client";
import { runDesignJudgeGate, tileScreenshotForClef } from "../design-judge-gate";
import { runPersonaReviewGate, type GatedPersona } from "../persona-review-gate";
import { routeSkillsWithClef } from "../skill-routing";
import { SKILL_ROUTING_CASES, type SkillRoutingCase } from "./skill-routing-cases";

/*
  LIVE EVAL — opt-in, real Cloudflare Clef and real Gemini, never in CI:

    CLEF_LIVE_EVAL=1 CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… \
      GOOGLE_GENERATIVE_AI_API_KEY=… \
      pnpm vitest run src/lib/clef/eval/clef-live-eval.test.ts

  Compares each Clef candidate with today's path on the same inputs and
  writes results.json, summary.md and the judged screenshots to
  CLEF_EVAL_OUT_DIR (default /tmp/clef-eval). Optional extras, kept out of
  git: CLEF_EXTRA_ROUTING_CASES (JSON array of SkillRoutingCase) and
  CLEF_EXTRA_EMAIL_DOCS (a folder of EmailDocument .json files).

  Each part runs alone with -t "skill routing", -t "design judge" or
  -t "persona review". CLEF_EVAL_REPEATS (default 3) repeats each Clef call
  so latency is a distribution, not one sample.
*/

const clefConfig = readClefConfig(process.env);
const hasGemini = Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY);
const isLive = process.env.CLEF_LIVE_EVAL === "1" && clefConfig !== null;
const outDir = process.env.CLEF_EVAL_OUT_DIR ?? "/tmp/clef-eval";
const repeats = Math.max(1, Number(process.env.CLEF_EVAL_REPEATS ?? "3"));
const threshold = Number(process.env.CLEF_THRESHOLD ?? "0.5");
const models: ClefModel[] = (process.env.CLEF_MODELS?.split(",") as ClefModel[] | undefined) ?? [...CLEF_MODELS];

function percentile(values: number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[index]!);
}

async function writeResult({ name, data, summary }: { name: string; data: unknown; summary: string }): Promise<void> {
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, `${name}.json`), JSON.stringify(data, null, 2));
  await writeFile(path.join(outDir, `${name}.md`), summary);
  console.info(`\n${summary}\n`);
}

async function loadExtraRoutingCases(): Promise<SkillRoutingCase[]> {
  const file = process.env.CLEF_EXTRA_ROUTING_CASES;
  if (file === undefined || file.length === 0) return [];
  return JSON.parse(await readFile(file, "utf8")) as SkillRoutingCase[];
}

interface EmailCase {
  name: string;
  doc: EmailDocument;
  expectedVerdict?: "pass" | "fix";
}

async function loadEmailCases(): Promise<EmailCase[]> {
  const cases: EmailCase[] = DESIGN_JUDGE_FIXTURES.map((fixture) => ({
    name: `fixture:${fixture.name}`,
    doc: fixture.doc,
    expectedVerdict: fixture.expectedVerdict,
  }));
  cases.push({ name: "sdk:starter", doc: createStarterDocument() });
  cases.push({ name: "sdk:sample", doc: createSampleDocument() });
  cases.push({ name: "sdk:demo", doc: createDemoDocument() });
  const folder = process.env.CLEF_EXTRA_EMAIL_DOCS;
  if (folder !== undefined && folder.length > 0) {
    for (const file of (await readdir(folder)).filter((entry) => entry.endsWith(".json")).sort()) {
      const doc = JSON.parse(await readFile(path.join(folder, file), "utf8")) as EmailDocument;
      cases.push({ name: `real:${file.replace(/\.json$/, "")}`, doc });
    }
  }
  return cases;
}

describe.skipIf(!isLive)("Clef live eval", () => {
  it(
    "skill routing: regex vs Clef on labelled requests",
    async () => {
      const cases = [...SKILL_ROUTING_CASES, ...(await loadExtraRoutingCases())];
      type Variant = "regex" | ClefModel | `regex+${ClefModel}`;
      const rows: {
        request: string;
        expected: string[];
        routes: Record<string, string[]>;
        clefLatencyMs: Record<string, number[]>;
        probabilities: Record<string, Record<string, number>>;
      }[] = [];
      for (const testCase of cases) {
        const messages: ModelMessage[] = [
          ...(testCase.previousAssistantText === undefined
            ? []
            : [{ role: "assistant" as const, content: testCase.previousAssistantText }]),
          { role: "user", content: testCase.request },
        ];
        const regex = routeMarkupSkills(messages);
        const routes: Record<string, string[]> = { regex };
        const clefLatencyMs: Record<string, number[]> = {};
        const probabilities: Record<string, Record<string, number>> = {};
        for (const model of models) {
          clefLatencyMs[model] = [];
          for (let attempt = 0; attempt < repeats; attempt += 1) {
            const route = await routeSkillsWithClef({
              config: clefConfig!,
              model,
              request: testCase.request,
              ...(testCase.previousAssistantText === undefined
                ? {}
                : { previousAssistantText: testCase.previousAssistantText }),
              threshold,
            });
            clefLatencyMs[model]!.push(route.latencyMs);
            if (attempt === 0) {
              routes[model] = route.skillNames;
              routes[`regex+${model}`] = [...new Set([...regex, ...route.skillNames])];
              probabilities[model] = route.probabilities;
            }
          }
        }
        rows.push({ request: testCase.request, expected: testCase.skills, routes, clefLatencyMs, probabilities });
      }

      const variants: Variant[] = ["regex", ...models, ...models.map((model) => `regex+${model}` as const)];
      const lines = [
        `## Skill routing (${rows.length} requests, threshold ${threshold})`,
        "",
        "| Router | Exact match | Turns needing an extra loadSkill step | Unneeded skills loaded | Clef p50 / p95 ms |",
        "|---|---|---|---|---|",
      ];
      const scores: Record<string, unknown> = {};
      for (const variant of variants) {
        let exact = 0;
        let missTurns = 0;
        let extras = 0;
        for (const row of rows) {
          const routed = new Set(row.routes[variant] ?? []);
          const missing = row.expected.filter((skill) => !routed.has(skill));
          const extra = [...routed].filter((skill) => !row.expected.includes(skill));
          if (missing.length === 0 && extra.length === 0) exact += 1;
          if (missing.length > 0) missTurns += 1;
          extras += extra.length;
        }
        const model = variant.replace(/^regex\+/, "") as ClefModel;
        const latencies = variant === "regex" ? [] : rows.flatMap((row) => row.clefLatencyMs[model] ?? []);
        const latency = latencies.length === 0 ? "0 (local)" : `${percentile(latencies, 50)} / ${percentile(latencies, 95)}`;
        scores[variant] = { exact, missTurns, extras };
        lines.push(`| ${variant} | ${exact}/${rows.length} | ${missTurns} | ${extras} | ${latency} |`);
      }
      lines.push("", "### Misses per router", "");
      for (const row of rows) {
        const misses = variants
          .map((variant) => {
            const routed = new Set(row.routes[variant] ?? []);
            const missing = row.expected.filter((skill) => !routed.has(skill));
            return missing.length === 0 ? null : `${variant} missed ${missing.join("+")}`;
          })
          .filter((entry): entry is string => entry !== null);
        if (misses.length > 0) lines.push(`- "${row.request}": ${misses.join("; ")}`);
      }
      await writeResult({ name: "skill-routing", data: { threshold, scores, rows }, summary: lines.join("\n") });
      expect(rows.length).toBeGreaterThan(0);
    },
    30 * 60_000,
  );

  it.skipIf(!hasGemini)(
    "design judge: Gemini judge vs Clef gate on the same screenshots",
    async () => {
      const cases = await loadEmailCases();
      const rows: Record<string, unknown>[] = [];
      await mkdir(path.join(outDir, "screens"), { recursive: true });
      for (const emailCase of cases) {
        const renderStartedAt = performance.now();
        const html = await renderToHTML(emailCase.doc);
        const screenshot = await captureEmailScreenshot({ html, width: "desktop" });
        const renderMs = performance.now() - renderStartedAt;
        await writeFile(
          path.join(outDir, "screens", `${emailCase.name.replace(/[^a-z0-9-]+/gi, "_")}.jpg`),
          Buffer.from(screenshot.base64, "base64"),
        );
        const outline = generateDocumentOutline({
          doc: emailCase.doc,
          options: { depth: "full", maxTextChars: OUTLINE_MAX_TEXT_CHARS },
        });

        const geminiStartedAt = performance.now();
        const generated = await generateObject({
          model: google(DESIGN_JUDGE_MODEL_ID),
          schema: designJudgeModelOutputSchema,
          system: DESIGN_JUDGE_SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: buildDesignJudgeUserPrompt({ outline, isScreenshotTruncated: screenshot.isTruncated }),
                },
                { type: "file", mediaType: screenshot.mimeType, data: screenshot.base64 },
              ],
            },
          ],
          abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS * 2),
          maxRetries: 0,
          providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
        });
        const geminiMs = performance.now() - geminiStartedAt;
        const review = normalizeDesignReview({ output: generated.object, doc: emailCase.doc });

        const tileStartedAt = performance.now();
        const tiles = await tileScreenshotForClef(screenshot.base64);
        const tileMs = performance.now() - tileStartedAt;
        const gates: Record<string, unknown> = {};
        for (const model of models) {
          const runs = [];
          for (let attempt = 0; attempt < repeats; attempt += 1) {
            runs.push(
              await runDesignJudgeGate({ config: clefConfig!, model, outline, screenshotTiles: tiles, threshold }),
            );
          }
          gates[model] = {
            needsJudge: runs[0]!.needsJudge,
            maxProbability: runs[0]!.maxProbability,
            probabilities: runs[0]!.probabilities,
            latencyMs: runs.map((run) => Math.round(run.latencyMs)),
            inputTokens: runs[0]!.inputTokens,
          };
        }
        rows.push({
          name: emailCase.name,
          expectedVerdict: emailCase.expectedVerdict ?? null,
          geminiVerdict: review.verdict,
          geminiFindings: review.findings.map((finding) => `${finding.severity}: ${finding.issue}`),
          renderMs: Math.round(renderMs),
          geminiMs: Math.round(geminiMs),
          tileMs: Math.round(tileMs),
          tileCount: tiles.length,
          gates,
        });
      }

      const lines = [
        `## Design judge gate (${rows.length} emails, threshold ${threshold})`,
        "",
        "Today: render, then Gemini judges every email. With the gate: render, then Clef; Gemini only when Clef flags something.",
        "",
        "| Email | Expected | Gemini verdict | Gemini ms | " +
          models.map((model) => `${model} (p max, needs judge, ms)`).join(" | ") +
          " |",
        "|---|---|---|---|" + models.map(() => "---").join("|") + "|",
      ];
      for (const row of rows) {
        const gateCells = models.map((model) => {
          const gate = (row.gates as Record<string, { maxProbability: number; needsJudge: boolean; latencyMs: number[] }>)[model]!;
          return `${gate.maxProbability.toFixed(2)}, ${gate.needsJudge ? "yes" : "no"}, ${percentile(gate.latencyMs, 50)}`;
        });
        lines.push(
          `| ${String(row.name)} | ${String(row.expectedVerdict ?? "—")} | ${String(row.geminiVerdict)} | ${String(row.geminiMs)} | ${gateCells.join(" | ")} |`,
        );
      }
      lines.push("", "False pass = the gate skipped Gemini on an email Gemini (or the fixture) says needs a fix.", "");
      for (const model of models) {
        let falsePass = 0;
        let skipped = 0;
        let savedMs = 0;
        let addedMs = 0;
        for (const row of rows) {
          const gate = (row.gates as Record<string, { needsJudge: boolean; latencyMs: number[] }>)[model]!;
          const clefMs = percentile(gate.latencyMs, 50) + Number(row.tileMs);
          const needsFix = row.geminiVerdict === "fix" || row.expectedVerdict === "fix";
          if (!gate.needsJudge) {
            skipped += 1;
            savedMs += Number(row.geminiMs) - clefMs;
            if (needsFix) falsePass += 1;
          } else {
            addedMs += clefMs;
          }
        }
        lines.push(
          `- ${model}: skipped Gemini on ${skipped}/${rows.length}, false passes ${falsePass}, time saved on skipped ${Math.round(savedMs)} ms total, time added on judged ${Math.round(addedMs)} ms total`,
        );
      }
      await writeResult({ name: "design-judge-gate", data: { threshold, rows }, summary: lines.join("\n") });
      expect(rows.length).toBeGreaterThan(0);
    },
    30 * 60_000,
  );

  it.skipIf(!hasGemini)(
    "persona review: Gemini findings vs Clef gate on the same outlines",
    async () => {
      const cases = await loadEmailCases();
      const personaSets: { name: string; personas: GatedPersona[] }[] = [
        {
          name: "default",
          personas: BUILT_IN_PERSONAS.filter((persona) =>
            ["builtin/styling-recommender", "builtin/tone-police"].includes(persona.slug),
          ),
        },
        { name: "all-built-in", personas: [...BUILT_IN_PERSONAS] },
      ];
      const rows: Record<string, unknown>[] = [];
      for (const emailCase of cases) {
        const outline = generateDocumentOutline({
          doc: emailCase.doc,
          options: { depth: "full", maxTextChars: PERSONA_OUTLINE_MAX_TEXT_CHARS },
        });
        for (const set of personaSets) {
          const personaLayer = set.personas
            .map((persona) => `## Persona: ${persona.name} (slug: ${persona.slug})\n\n${persona.personaMarkdown}`)
            .join("\n\n");
          const geminiStartedAt = performance.now();
          let findingSlugs: string[] = [];
          let geminiError: string | null = null;
          try {
            const generated = await generateObject({
              model: google(PERSONA_MODEL_ID),
              schema: runnerOutputSchema,
              system: [PERSONA_CONDUCT_STATIC, personaLayer].join("\n\n"),
              prompt: [
                "Current document outline:",
                "```",
                outline,
                "```",
                "Review the document as each persona and return your findings.",
              ].join("\n\n"),
              abortSignal: AbortSignal.timeout(45_000),
              maxRetries: 0,
            });
            findingSlugs = generated.object.findings.map((finding) => finding.personaSlug);
          } catch (error) {
            geminiError = error instanceof Error ? error.message.slice(0, 200) : String(error);
          }
          const geminiMs = performance.now() - geminiStartedAt;
          const gates: Record<string, unknown> = {};
          for (const model of models) {
            const runs = [];
            for (let attempt = 0; attempt < repeats; attempt += 1) {
              runs.push(
                await runPersonaReviewGate({ config: clefConfig!, model, personas: set.personas, outline, threshold }),
              );
            }
            gates[model] = {
              slugsToReview: runs[0]!.slugsToReview,
              probabilities: runs[0]!.probabilities,
              latencyMs: runs.map((run) => Math.round(run.latencyMs)),
              inputTokens: runs[0]!.inputTokens,
            };
          }
          rows.push({
            name: emailCase.name,
            personaSet: set.name,
            personas: set.personas.map((persona) => persona.slug),
            geminiFindingSlugs: [...new Set(findingSlugs)],
            geminiFindingCount: findingSlugs.length,
            geminiError,
            geminiMs: Math.round(geminiMs),
            gates,
          });
        }
      }

      const lines = [
        `## Persona review gate (${rows.length} runs, threshold ${threshold})`,
        "",
        "Per persona: Gemini found something (yes or no) vs Clef said review (yes or no).",
        "",
      ];
      for (const model of models) {
        let personaChecks = 0;
        let missedFindings = 0;
        let skippedPersonas = 0;
        let skippedRuns = 0;
        let savedMs = 0;
        const clefLatencies: number[] = [];
        for (const row of rows) {
          if (row.geminiError !== null) continue;
          const gate = (row.gates as Record<string, { slugsToReview: string[]; latencyMs: number[] }>)[model]!;
          clefLatencies.push(...gate.latencyMs);
          const found = new Set(row.geminiFindingSlugs as string[]);
          for (const slug of row.personas as string[]) {
            personaChecks += 1;
            if (!gate.slugsToReview.includes(slug)) {
              skippedPersonas += 1;
              if (found.has(slug)) missedFindings += 1;
            }
          }
          if (gate.slugsToReview.length === 0) {
            skippedRuns += 1;
            savedMs += Number(row.geminiMs) - percentile(gate.latencyMs, 50);
          }
        }
        lines.push(
          `- ${model}: whole run skipped ${skippedRuns}/${rows.length}, personas skipped ${skippedPersonas}/${personaChecks}, findings lost ${missedFindings}, Clef p50 / p95 ${percentile(clefLatencies, 50)} / ${percentile(clefLatencies, 95)} ms, Gemini time saved ${Math.round(savedMs)} ms total`,
        );
      }
      lines.push("", "| Email | Personas | Gemini found (slugs) | Gemini ms | " + models.join(" review | ") + " review |");
      lines.push("|---|---|---|---|" + models.map(() => "---").join("|") + "|");
      for (const row of rows) {
        const cells = models.map((model) => {
          const gate = (row.gates as Record<string, { slugsToReview: string[] }>)[model]!;
          return gate.slugsToReview.map((slug) => slug.replace("builtin/", "")).join(", ") || "none";
        });
        const found = (row.geminiFindingSlugs as string[]).map((slug) => slug.replace("builtin/", "")).join(", ");
        lines.push(
          `| ${String(row.name)} | ${String(row.personaSet)} | ${row.geminiError === null ? found || "none" : "error"} | ${String(row.geminiMs)} | ${cells.join(" | ")} |`,
        );
      }
      await writeResult({ name: "persona-review-gate", data: { threshold, rows }, summary: lines.join("\n") });
      expect(rows.length).toBeGreaterThan(0);
    },
    60 * 60_000,
  );
});

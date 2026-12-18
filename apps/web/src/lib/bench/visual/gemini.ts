import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseVerdict } from "./parse";
import {
  assembleVisualParts,
  promptInstructions,
  verdictResponseSchema,
} from "./prompt";
import { EMAIL_TILE_OPTIONS, REFERENCE_TILE_OPTIONS } from "./tiling";
import { loadTiles } from "./images";
import type { VisualVerdict } from "./types";

/*
  The one network part of the visual judge: a Gemini generateContent call over
  REST, sequential, with a delay between calls and backoff on 429 and 5xx so it
  stays inside free-tier limits. Answers are cached on disk by (prompt version,
  prompt text, model, tile options, image hashes), so reruns cost nothing.
  The API key is read from the environment or an env file and never logged.
*/

/*
  Gemma 4 on the Gemini API: same key, vision and structured output, and a
  free-tier daily quota large enough for calibration. The Gemini flash models
  allow only 20 free requests per model per day, less than one calibration run
  in both orders; pass --model gemini-3.5-flash on a paid key. The 31B dense
  model is slower than the 26B A4B one (about a minute a call) but the smaller
  one fell into repetition loops on most calls and never closed its JSON.
*/
export const DEFAULT_VISUAL_MODEL = "gemma-4-31b-it";

export class DailyQuotaError extends Error {}
export class CacheMissError extends Error {}

export type JudgeContext = {
  apiKey: string;
  model: string;
  version: string;
  cacheDirectory: string;
  referencePaths: string[];
  delayMs: number;
  log: (line: string) => void;
  /* Report from the cache only, never calling the model (--cache-only). */
  isCacheOnly?: boolean;
};

export type JudgeStats = {
  calls: number;
  cacheHits: number;
  retries: number;
  inputTokens: number;
  outputTokens: number;
};

export function createStats(): JudgeStats {
  return { calls: 0, cacheHits: 0, retries: 0, inputTokens: 0, outputTokens: 0 };
}

export function readApiKey(envFile: string | undefined): string {
  const fromEnvironment = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (fromEnvironment !== undefined && fromEnvironment.trim() !== "") {
    return fromEnvironment.trim();
  }
  if (envFile !== undefined && envFile !== "" && existsSync(envFile)) {
    const match = readFileSync(envFile, "utf8").match(
      /^\s*(?:export\s+)?GOOGLE_GENERATIVE_AI_API_KEY\s*=\s*(.*)$/m,
    );
    const value = match?.[1]?.trim().replace(/^["']|["']$/g, "");
    if (value !== undefined && value !== "") return value;
  }
  throw new Error(
    "No Gemini key: set GOOGLE_GENERATIVE_AI_API_KEY or pass --env-file <path to .env.local>.",
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type CachedAnswer = {
  verdict: VisualVerdict;
  usage: { inputTokens: number; outputTokens: number };
  /* 0 normally; higher when a greedy answer looped and had to be resampled. */
  temperature: number;
};

type RequestBody = {
  contents: unknown;
  generationConfig: { temperature: number } & Record<string, unknown>;
};

/*
  Greedy decoding sometimes loops ("Both are bad. Both are bad. ...") until the
  token limit and the JSON never closes. Resampling at these temperatures, in
  order, breaks the loop; the temperature used is cached with the answer.
*/
const RESAMPLE_TEMPERATURES = [0.4, 0.7, 1, 1];

let lastCallAt = 0;
const REQUEST_TIMEOUT_MS = 150_000;

async function requestVerdict(
  context: JudgeContext & { stats: JudgeStats },
  body: RequestBody,
): Promise<CachedAnswer> {
  const { stats } = context;
  let resamples = 0;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${context.model}:generateContent`;
  let attempt = 0;
  for (;;) {
    const wait = lastCallAt + context.delayMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    stats.calls += 1;
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": context.apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      /* A hung or runaway generation: retry like an overloaded server. */
      attempt += 1;
      if (attempt > 6) throw error;
      stats.retries += 1;
      context.log(`  request failed (${(error as Error).name}), retrying`);
      continue;
    }
    if (response.status === 429 || response.status >= 500) {
      const errorText = await response.text();
      /*
        A per-day free-tier quota will not recover by waiting minutes. Stop at
        once; every answer so far is cached, so a later rerun resumes.
      */
      if (response.status === 429 && /PerDay|per day/i.test(errorText)) {
        throw new DailyQuotaError(
          `Daily free-tier quota for ${context.model} is used up. Answers so far are cached; rerun later or pass --model.`,
        );
      }
      attempt += 1;
      if (attempt > 15) {
        throw new Error(`Gemini kept failing with ${response.status}.`);
      }
      stats.retries += 1;
      const retryAfter = Number(response.headers.get("retry-after"));
      const backoff = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : Math.min(120_000, 10_000 * 2 ** (attempt - 1));
      context.log(`  ${response.status}, retrying in ${Math.round(backoff / 1000)}s`);
      await sleep(backoff);
      continue;
    }
    const json = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
      error?: { message?: string };
    };
    if (!response.ok) {
      throw new Error(`Gemini error ${response.status}: ${json.error?.message ?? "unknown"}`);
    }
    const text = (json.candidates?.[0]?.content?.parts ?? [])
      .filter((part) => part.thought !== true)
      .map((part) => part.text ?? "")
      .join("");
    const usage = {
      inputTokens: json.usageMetadata?.promptTokenCount ?? 0,
      outputTokens:
        (json.usageMetadata?.candidatesTokenCount ?? 0) +
        (json.usageMetadata?.thoughtsTokenCount ?? 0),
    };
    stats.inputTokens += usage.inputTokens;
    stats.outputTokens += usage.outputTokens;
    try {
      return {
        verdict: parseVerdict(text),
        usage,
        temperature: body.generationConfig.temperature,
      };
    } catch (error) {
      const temperature = RESAMPLE_TEMPERATURES[resamples];
      if (temperature === undefined) throw error;
      resamples += 1;
      stats.retries += 1;
      body.generationConfig.temperature = temperature;
      context.log(
        `  unparseable answer (${text.length} chars, ends ${JSON.stringify(text.slice(-60))}), resampling at ${temperature}`,
      );
    }
  }
}

/* Judges LEFT against RIGHT, from the cache when this exact request ran before. */
export async function judgePair(
  context: JudgeContext & { stats: JudgeStats },
  { leftPath, rightPath }: { leftPath: string; rightPath: string },
): Promise<VisualVerdict> {
  const { stats } = context;
  const [left, right, ...references] = await Promise.all([
    loadTiles(leftPath, EMAIL_TILE_OPTIONS),
    loadTiles(rightPath, EMAIL_TILE_OPTIONS),
    ...context.referencePaths.map((path) => loadTiles(path, REFERENCE_TILE_OPTIONS)),
  ]);
  const instructions = promptInstructions(context.version);
  const key = createHash("sha256")
    .update(
      JSON.stringify({
        version: context.version,
        instructions,
        model: context.model,
        tiles: [EMAIL_TILE_OPTIONS, REFERENCE_TILE_OPTIONS],
        left: left.hash,
        right: right.hash,
        references: references.map((reference) => reference.hash),
      }),
    )
    .digest("hex");
  const cachePath = join(context.cacheDirectory, `${key}.json`);
  if (existsSync(cachePath)) {
    stats.cacheHits += 1;
    return (JSON.parse(readFileSync(cachePath, "utf8")) as CachedAnswer).verdict;
  }
  if (context.isCacheOnly === true) {
    throw new CacheMissError("Not judged yet (cache-only run).");
  }
  const parts = assembleVisualParts({
    version: context.version,
    references: references.flatMap((reference) => reference.tiles),
    left: left.tiles,
    right: right.tiles,
  });
  const answer = await requestVerdict(context, {
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
        responseSchema: verdictResponseSchema(context.version),
        maxOutputTokens: 2048,
      },
  });
  mkdirSync(context.cacheDirectory, { recursive: true });
  writeFileSync(cachePath, `${JSON.stringify(answer, null, 2)}\n`);
  return answer.verdict;
}

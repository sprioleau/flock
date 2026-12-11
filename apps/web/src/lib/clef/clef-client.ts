/*
  Cloudflare Clef decision models on Workers AI.

  A decision model does not write text. It reads a STATE (text or JSON, plus
  up to four images) and a set of typed QUESTIONS, and returns a probability
  for every allowed answer. That makes it the right tool for routing and
  gating calls, where the generative model only ever picked from a fixed set:

  - noul   — yes/no. Answer: { type: "noul", noul: 0..1 } (probability of yes).
  - choice — one of several named options. Answer: { type: "choice", choice,
             probabilities: { [option]: p }, confidence }.
  - score  — an ordered scale. Answer: { type: "score", score (fractional
             level index), probabilities, confidence }.

  Models (Workers AI, Dec 2026 pricing):
  - @cf/cloudflare/clef-flash — 9B, 24K context, $0.038 per M input tokens.
  - @cf/cloudflare/clef       — 27B, 64K context, $0.24 per M input tokens.
  No output tokens are billed. Both run on the free 10,000 Neurons a day.

  Uses the same CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN as image
  generation (lib/flows/cloudflare-image.ts). Without them there is no client
  and every caller keeps its current path.
*/

export const CLEF_MODELS = ["clef-flash", "clef"] as const;

export type ClefModel = (typeof CLEF_MODELS)[number];

export type ClefQuestion =
  | { type: "noul"; instructions: string }
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "score"; instructions: string; criteria: string[] };

export type ClefAnswer =
  | { type: "noul"; noul: number }
  | { type: "choice"; choice: string; probabilities: Record<string, number>; confidence?: number }
  | { type: "score"; score: number; probabilities: Record<string, number>; confidence?: number };

export interface ClefRequest {
  model: ClefModel;
  state: string | Record<string, unknown> | unknown[];
  questions: Record<string, ClefQuestion>;
  /*
    data: URLs (PNG, JPEG or WebP), at most four. Remote URLs are refused by
    the API. Keep each small: the base64 counts toward the context window.
  */
  images?: string[];
  abortSignal?: AbortSignal;
}

export interface ClefResult {
  answers: Record<string, ClefAnswer>;
  usage: { inputTokens: number | null };
  /*
    Wall time of the HTTP round trip, as the caller would wait for it.
  */
  latencyMs: number;
}

export interface ClefConfig {
  accountId: string;
  apiToken: string;
}

export function readClefConfig(env: Record<string, string | undefined>): ClefConfig | null {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  const apiToken = env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
  if (accountId.length === 0 || apiToken.length === 0) return null;
  return { accountId, apiToken };
}

export class ClefError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "ClefError";
  }
}

type ClefEnvelope = {
  success?: boolean;
  errors?: { code?: number; message?: string }[];
  result?: { answers?: Record<string, ClefAnswer>; usage?: { input_tokens?: number } };
};

export async function runClef({
  config,
  request,
  fetchImpl = fetch,
  now = () => performance.now(),
}: {
  config: ClefConfig;
  request: ClefRequest;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): Promise<ClefResult> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/ai/run/@cf/cloudflare/${request.model}`;
  const body = {
    model: request.model,
    ...(request.images === undefined || request.images.length === 0 ? {} : { images: request.images }),
    state: request.state,
    questions: request.questions,
  };
  const startedAt = now();
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.apiToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...(request.abortSignal === undefined ? {} : { signal: request.abortSignal }),
  });
  const payload = (await response.json().catch(() => ({}))) as ClefEnvelope;
  const latencyMs = now() - startedAt;
  if (!response.ok || payload.success === false || payload.result?.answers === undefined) {
    const message = payload.errors?.map((error) => `${error.code ?? "?"}: ${error.message ?? ""}`).join("; ");
    throw new ClefError(`Clef ${request.model} failed (HTTP ${response.status}) ${message ?? ""}`.trim(), response.status);
  }
  return {
    answers: payload.result.answers,
    usage: { inputTokens: payload.result.usage?.input_tokens ?? null },
    latencyMs,
  };
}

/*
  Probability of "yes" for a noul answer, or null when the answer is missing
  or of another type (a caller then falls back to its current path).
*/
export function readNoul(answer: ClefAnswer | undefined): number | null {
  if (answer === undefined || answer.type !== "noul" || typeof answer.noul !== "number") return null;
  return answer.noul;
}

export function readChoice(answer: ClefAnswer | undefined): string | null {
  if (answer === undefined || answer.type !== "choice" || typeof answer.choice !== "string") return null;
  return answer.choice;
}

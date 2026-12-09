import "server-only";
import { createHash } from "node:crypto";
import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import { getCache } from "@vercel/functions";
import { z } from "zod";
import type { McpCaller } from "./caller";
import { createToolProgress, type ToolProgress } from "./progress";
import { McpToolError } from "./errors";
import type { DraftPreview } from "./tools";
import {
  PREVIEW_LINK_LINE_PREFIX,
  previewLinkStorage,
  recordPreviewLink,
  type PreviewLinkCollector,
} from "./preview-link";

/*
  Shared pieces for registering MCP tools. Each area of tools lives in its
  own module under ./tools-*.ts and exports a register function with the
  RegisterTools signature; server.ts calls them all.
*/

export interface RegisterToolsInput {
  server: McpServer;
  caller: McpCaller;
  origin: string;
}

export type RegisterTools = (input: RegisterToolsInput) => void;

/*
  The blocks for a draft shown to the person: a text line and the screenshot.
  Inside a tool call it also adds a signed view-only link to the text, for
  clients (a terminal) that cannot show the image. withPreviewLinks copies
  the links into structuredContent.
*/
export function screenshotBlocks(preview: DraftPreview): CallToolResult["content"] {
  const previewUrl = recordPreviewLink(preview.documentId);
  return [
    {
      type: "text",
      text: `Draft "${preview.name}" (id ${preview.documentId}). Open it in Flock: ${preview.editorUrl}${
        preview.screenshot.isTruncated ? "\nThe screenshot shows the top of a long email." : ""
      }${previewUrl === null ? "" : `\n${PREVIEW_LINK_LINE_PREFIX}${previewUrl}`}`,
    },
    {
      type: "image",
      data: preview.screenshot.base64,
      mimeType: preview.screenshot.mimeType,
    },
  ];
}

/*
  Add the collected preview links to a result: previewUrl (the first) and
  previewUrls (every draft shown) in structuredContent. A result with no
  links is returned as it is.
*/
export function attachPreviewLinks(result: CallToolResult, links: PreviewLinkCollector["links"]): CallToolResult {
  const first = links[0];
  if (first === undefined || result.isError === true) {
    return result;
  }
  const structured = (result.structuredContent ?? {}) as Record<string, unknown>;
  const firstText = result.content.find((block) => block.type === "text");
  const summary =
    typeof structured.summary === "string"
      ? structured.summary
      : firstText !== undefined && firstText.type === "text"
        ? (firstText.text.split("\n")[0] ?? "")
        : "";
  return {
    ...result,
    structuredContent: {
      ...structured,
      summary,
      previewUrl: first.previewUrl,
      ...(links.length > 1 ? { previewUrls: links } : {}),
    },
  };
}

/*
  Wrap server.registerTool once so every handler runs with a link collector.
  Any tool that shows a screenshot through screenshotBlocks then returns a
  previewUrl, with no change in the tool's own code.
*/
export function withPreviewLinks(server: McpServer, { origin, userId }: { origin: string; userId: string }): void {
  type Handler = (...args: unknown[]) => Promise<CallToolResult>;
  type Registration = [name: string, config: unknown, handler: Handler];
  const register = server.registerTool.bind(server) as unknown as (...registration: Registration) => unknown;
  (server as unknown as { registerTool: typeof register }).registerTool = (...registration) => {
    const [name, config, handler] = registration;
    return register(name, config, async (...args) => {
      const collector: PreviewLinkCollector = { origin, userId, links: [] };
      const result = await previewLinkStorage.run(collector, () => handler(...args));
      return attachPreviewLinks(result, collector.links);
    });
  };
}

/*
  Errors that say what to do next. A McpToolError carries a code and an
  optional next step; anything else is INTERNAL. structuredContent repeats
  the text because some clients show it instead of the content blocks.
*/
const INTERNAL_NEXT_STEP = "Try the call again, or open Flock to continue by hand.";

export function errorResult(error: unknown): CallToolResult {
  const isKnown = error instanceof McpToolError;
  const code = isKnown ? error.code : "INTERNAL";
  const message = isKnown
    ? error.message
    : "Flock hit an unexpected error running that tool.";
  const next = isKnown ? error.next : INTERNAL_NEXT_STEP;
  if (!isKnown) {
    console.error("[mcp] tool failed", error);
  }
  const text = `Error ${code}: ${message}${next === null ? "" : `\nNext: ${next}`}`;
  return {
    isError: true,
    content: [{ type: "text", text }],
    structuredContent: { summary: text, error: { code, message, next } },
  };
}

/*
  ---------------------------------------------------------------------------
  Runtime Cache plumbing shared by confirmations and idempotency
  ---------------------------------------------------------------------------
*/

/*
  The slice of RuntimeCache these helpers use, so tests can pass a plain map.
*/
export interface RuntimeValueCache {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options: { ttl: number; name?: string }): Promise<void>;
  delete(key: string): Promise<void>;
}

const confirmationCache = getCache({ namespace: "flock-mcp-confirmations" });
const idempotencyCache = getCache({ namespace: "flock-mcp-idempotency" });

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/*
  JSON with object keys sorted at every depth and undefined dropped, so the
  same arguments always hash the same however the client ordered them.
*/
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
  return `{${entries.join(",")}}`;
}

/*
  ---------------------------------------------------------------------------
  Confirm with a preview
  ---------------------------------------------------------------------------
*/

export const CONFIRMATION_TTL_MINUTES = 15;

export interface ConfirmationPreview {
  description: string;
  /*
    Extra blocks shown with the description, e.g. a thumbnail.
  */
  content?: CallToolResult["content"];
  details?: Record<string, unknown>;
}

interface PendingConfirmation {
  userId: string;
  tool: string;
  argsHash: string;
  expiresAtMs: number;
}

function isPendingConfirmation(value: unknown): value is PendingConfirmation {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as PendingConfirmation).userId === "string" &&
    typeof (value as PendingConfirmation).tool === "string" &&
    typeof (value as PendingConfirmation).argsHash === "string" &&
    typeof (value as PendingConfirmation).expiresAtMs === "number"
  );
}

function hashToolArgs(args: Record<string, unknown>): string {
  const rest = Object.fromEntries(Object.entries(args).filter(([name]) => name !== "confirmationId"));
  return sha256Hex(canonicalJson(rest));
}

/*
  Gate a destructive call behind a preview the person has seen.

  Without confirmationId nothing happens: this returns a
  confirmation_required result (not an error) that describes exactly what
  will happen and carries a confirmationId. The agent shows it, then calls
  the tool again with the same arguments plus that id. With an id, this
  returns null and the caller goes ahead. An id works once, for 15 minutes,
  for the same caller, tool and identical arguments; anything else is
  CONFIRMATION_EXPIRED.

  Pending ids live in Runtime Cache, which is per region and best effort: a
  lost id just means asking again.
*/
export async function requireConfirmation({
  caller,
  tool,
  args,
  confirmationId,
  describe,
  cache = confirmationCache,
  now = Date.now,
}: {
  caller: Pick<McpCaller, "userId">;
  tool: string;
  args: Record<string, unknown>;
  confirmationId: string | undefined;
  describe: () => Promise<ConfirmationPreview>;
  cache?: RuntimeValueCache;
  now?: () => number;
}): Promise<CallToolResult | null> {
  const argsHash = hashToolArgs(args);

  if (confirmationId === undefined) {
    const preview = await describe();
    const newId = `cnf_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const pending: PendingConfirmation = {
      userId: caller.userId,
      tool,
      argsHash,
      expiresAtMs: now() + CONFIRMATION_TTL_MINUTES * 60_000,
    };
    await cache.set(newId, pending, { ttl: CONFIRMATION_TTL_MINUTES * 60, name: "mcp-confirmation" });
    const instruction = `Show this to the person. Nothing has been done yet. If they agree, call ${tool} again with the same arguments and confirmationId "${newId}" (valid once, for ${CONFIRMATION_TTL_MINUTES} minutes).`;
    const summary = `Confirmation required: ${preview.description}`;
    return {
      content: [{ type: "text", text: `${summary}\n${instruction}` }, ...(preview.content ?? [])],
      structuredContent: {
        summary,
        status: "confirmation_required",
        confirmationId: newId,
        description: preview.description,
        expiresInMinutes: CONFIRMATION_TTL_MINUTES,
        ...(preview.details === undefined ? {} : { preview: preview.details }),
      },
    };
  }

  const stored = await cache.get(confirmationId);
  const isValid =
    isPendingConfirmation(stored) &&
    stored.userId === caller.userId &&
    stored.tool === tool &&
    stored.argsHash === argsHash &&
    stored.expiresAtMs > now();
  if (!isValid) {
    throw new McpToolError(
      "That confirmationId is not valid for this call. An id works once, for 15 minutes, with the same arguments.",
      {
        code: "CONFIRMATION_EXPIRED",
        next: `Call ${tool} again without confirmationId to get a fresh preview, and show it to the person.`,
      },
    );
  }
  /*
    Spend the id before the work runs, so a retry cannot repeat it.
  */
  await cache.delete(confirmationId);
  return null;
}

/*
  ---------------------------------------------------------------------------
  Safe retries
  ---------------------------------------------------------------------------
*/

export const IDEMPOTENCY_TTL_MINUTES = 30;
/*
  Runtime Cache items top out at 2 MB; stay well under.
*/
export const MAX_IDEMPOTENT_RESULT_CHARS = 500_000;
export const REPLAY_NOTICE = "Replayed the earlier result for this idempotencyKey";

export const idempotencyKeySchema = z.string().min(1).max(100);

export const IDEMPOTENCY_KEY_DESCRIPTION =
  "Optional. A unique string (up to 100 characters) for this action. If the call is retried with the same key within 30 minutes, the first result is returned and nothing runs twice.";

interface SettledCall {
  result: CallToolResult;
}

const inFlightCalls = new Map<string, Promise<SettledCall>>();

function markReplay(result: CallToolResult): CallToolResult {
  const content: CallToolResult["content"] = result.content.map((block, index) =>
    index === 0 && block.type === "text" ? { ...block, text: `${REPLAY_NOTICE}. ${block.text}` } : block,
  );
  const structured = (result.structuredContent ?? {}) as Record<string, unknown>;
  const originalSummary = typeof structured.summary === "string" ? structured.summary : "";
  return {
    ...result,
    content,
    structuredContent: {
      ...structured,
      summary: `${REPLAY_NOTICE}. ${originalSummary}`.trim(),
      isReplay: true,
    },
  };
}

function withoutImages(result: CallToolResult): CallToolResult {
  return { ...result, content: result.content.filter((block) => block.type !== "image") };
}

/*
  Run a tool at most once per caller, tool and idempotencyKey. A repeat
  within 30 minutes replays the first result (without its image blocks) and
  a repeat while the first is still running waits for it. Errors are not
  remembered, so a failed call can be retried with the same key. The
  in-flight map covers one instance; the cache covers the rest, best effort.
*/
export async function withIdempotency({
  caller,
  tool,
  key,
  run,
  cache = idempotencyCache,
}: {
  caller: Pick<McpCaller, "userId">;
  tool: string;
  key: string | undefined;
  run: () => Promise<CallToolResult>;
  cache?: RuntimeValueCache;
}): Promise<CallToolResult> {
  if (key === undefined) {
    return run();
  }
  const cacheKey = `${caller.userId}:${tool}:${sha256Hex(key)}`;

  /*
    Register the call before any await, so a second call arriving while the
    first reads the cache or runs finds it here.
  */
  const running = inFlightCalls.get(cacheKey);
  if (running !== undefined) {
    const first = await running;
    return first.result.isError === true ? first.result : markReplay(withoutImages(first.result));
  }
  async function settle(): Promise<SettledCall> {
    const stored = await cache.get(cacheKey);
    if (typeof stored === "object" && stored !== null && "content" in stored) {
      return { result: markReplay(stored as CallToolResult) };
    }
    const result = await run();
    if (result.isError !== true) {
      const storable = withoutImages(result);
      if (JSON.stringify(storable).length <= MAX_IDEMPOTENT_RESULT_CHARS) {
        await cache.set(cacheKey, storable, { ttl: IDEMPOTENCY_TTL_MINUTES * 60, name: "mcp-idempotency" });
      }
    }
    return { result };
  }
  const started = settle();
  inFlightCalls.set(cacheKey, started);
  try {
    const settled = await started;
    return settled.result;
  } finally {
    inFlightCalls.delete(cacheKey);
  }
}

/*
  ---------------------------------------------------------------------------
  Paging
  ---------------------------------------------------------------------------
*/

const CURSOR_PREFIX = "cur_";

interface CursorPayload {
  v: 1;
  offset: number;
  filters: Record<string, unknown>;
}

/*
  An opaque cursor: base64url of a small JSON with the next offset and the
  filters it was made for. The prefix keeps an agent from mistaking it for an
  id.
*/
export function encodeCursor({ offset, filters }: { offset: number; filters: Record<string, unknown> }): string {
  const payload: CursorPayload = { v: 1, offset, filters };
  return `${CURSOR_PREFIX}${Buffer.from(canonicalJson(payload), "utf8").toString("base64url")}`;
}

function invalidCursor(tool: string, reason: string): McpToolError {
  return new McpToolError(`That cursor is not valid: ${reason}.`, {
    code: "INVALID_INPUT",
    next: `Call ${tool} again without a cursor to start from the first page.`,
  });
}

/*
  The offset a cursor points at, or INVALID_INPUT when it is malformed or
  was made for different filters.
*/
export function decodeCursor({
  tool,
  cursor,
  filters,
}: {
  tool: string;
  cursor: string | undefined;
  filters: Record<string, unknown>;
}): number {
  if (cursor === undefined) {
    return 0;
  }
  if (!cursor.startsWith(CURSOR_PREFIX)) {
    throw invalidCursor(tool, "pass the nextCursor value exactly as it was returned");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(cursor.slice(CURSOR_PREFIX.length), "base64url").toString("utf8"));
  } catch {
    throw invalidCursor(tool, "it could not be read");
  }
  const candidate = payload as Partial<CursorPayload> | null;
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    candidate.v !== 1 ||
    typeof candidate.offset !== "number" ||
    !Number.isInteger(candidate.offset) ||
    candidate.offset < 0 ||
    typeof candidate.filters !== "object" ||
    candidate.filters === null
  ) {
    throw invalidCursor(tool, "it is malformed");
  }
  if (canonicalJson(candidate.filters) !== canonicalJson(filters)) {
    throw invalidCursor(tool, "it was made for a different search or filter");
  }
  return candidate.offset;
}

/*
  The page of rows at offset, with the cursor for the next page or null at
  the end.
*/
export function pageRows<T>({
  rows,
  offset,
  limit,
  filters,
}: {
  rows: T[];
  offset: number;
  limit: number;
  filters: Record<string, unknown>;
}): { page: T[]; nextCursor: string | null } {
  const end = offset + limit;
  return {
    page: rows.slice(offset, end),
    nextCursor: end < rows.length ? encodeCursor({ offset: end, filters }) : null,
  };
}

/*
  Progress for one tool call, sent only when the client asked for it.
  total is a best guess at the step count; tools that learn it later
  (one step per draft or edit) correct it with setTotal.
*/
export function createProgress(ctx: ServerContext, total?: number): ToolProgress {
  const progressToken = ctx.mcpReq._meta?.progressToken;
  return createToolProgress({
    ...(total === undefined ? {} : { total }),
    send:
      progressToken === undefined
        ? null
        : (notification) =>
            ctx.mcpReq.notify({ method: "notifications/progress", params: { progressToken, ...notification } }),
  });
}

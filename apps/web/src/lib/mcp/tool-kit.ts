import "server-only";
import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { McpCaller } from "./caller";
import { createToolProgress, type ToolProgress } from "./progress";
import { McpToolError, type DraftPreview } from "./tools";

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

export function screenshotBlocks(preview: DraftPreview): CallToolResult["content"] {
  return [
    {
      type: "text",
      text: `Draft "${preview.name}" (id ${preview.documentId}). Open it in Flock: ${preview.editorUrl}${
        preview.screenshot.isTruncated ? "\nThe screenshot shows the top of a long email." : ""
      }`,
    },
    {
      type: "image",
      data: preview.screenshot.base64,
      mimeType: preview.screenshot.mimeType,
    },
  ];
}

export function errorResult(error: unknown): CallToolResult {
  const message =
    error instanceof McpToolError
      ? error.message
      : "Flock hit an unexpected error running that tool. Try again, or open Flock to continue by hand.";
  if (!(error instanceof McpToolError)) {
    console.error("[mcp] tool failed", error);
  }
  return { isError: true, content: [{ type: "text", text: message }] };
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

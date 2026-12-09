/*
  The one error type tools throw for failures an agent can act on. The
  message is a plain sentence for the person. code is a stable
  SCREAMING_SNAKE label the agent can branch on, and next is one sentence
  naming the tool or step to try. Anything else thrown becomes INTERNAL.
*/

export type McpErrorCode =
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "INSUFFICIENT_CREDITS"
  | "CONFIRMATION_EXPIRED"
  | "CANDIDATE_EXPIRED"
  | "RATE_LIMITED"
  | "UPSTREAM_FAILED"
  | "CONFLICT"
  | "UNAUTHORIZED"
  | "INTERNAL";

export interface McpToolErrorOptions {
  code?: McpErrorCode;
  next?: string;
}

export class McpToolError extends Error {
  readonly code: McpErrorCode;
  readonly next: string | null;

  constructor(message: string, options: McpToolErrorOptions = {}) {
    super(message);
    this.name = "McpToolError";
    this.code = options.code ?? "INTERNAL";
    this.next = options.next ?? null;
  }
}

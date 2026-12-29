import type { ActionDispatchError, ActionFailureKind, EmailDocument, Operation } from "@flock/email-sdk";
import { compileEditScript, EDIT_TOOL_NAME, formatEditScriptError } from "@flock/markup";
import type { UIMessage } from "ai";

/*
  The browser half of the "markup" pipeline variant's `edit` tool.

  The model sends a short script; the browser compiles it against the
  document it is actually showing (all-or-nothing: the compiler applies each
  operation to a scratch copy first and stops at the first failing line),
  then dispatches the resulting SDK operations as one batch through the
  same store a JSON content tool call uses. Provenance, history and Convex
  persistence therefore behave exactly as they do for the JSON tools.
*/

interface DispatchBatchResultLike {
  isOk: boolean;
  failedOperationIndex?: number;
  errors?: ActionDispatchError[];
  failureKind?: ActionFailureKind;
}

export interface EditScriptStoreLike {
  getState: () => {
    /*
      The document as stored (component instances unexpanded): what the
      agent read and what the script compiles against.
    */
    storedDoc: EmailDocument;
    /*
      The whole script is one save (editor-store dispatchBatch), all or nothing.
    */
    dispatchBatch: (operations: Operation[], meta: never) => DispatchBatchResultLike;
  };
}

export type ApplyEditScriptResult =
  | { isOk: true; operations: Operation[] }
  | { isOk: false; failure: { failureKind: ActionFailureKind; errors: ActionDispatchError[] } };

export function readEditScript(input: unknown): string | null {
  if (typeof input !== "object" || input === null) return null;
  const script = (input as { script?: unknown }).script;
  return typeof script === "string" ? script : null;
}

export function applyEditScript({
  store,
  input,
  dispatchMeta,
}: {
  store: EditScriptStoreLike;
  input: unknown;
  dispatchMeta: unknown;
}): ApplyEditScriptResult {
  const script = readEditScript(input);
  if (script === null) {
    return {
      isOk: false,
      failure: {
        failureKind: "retryable",
        errors: [{ code: "op_validation_failed", message: "edit needs a script string." }],
      },
    };
  }
  /*
    The script is written against the document as stored (the agent reads
    component instances as <component> and <use>), so it compiles there.
  */
  const compiled = compileEditScript({ doc: store.getState().storedDoc, script });
  if (!compiled.isOk) {
    return {
      isOk: false,
      failure: {
        failureKind: "retryable",
        errors: [{ code: "op_validation_failed", message: formatEditScriptError(compiled.error) }],
      },
    };
  }
  const result = store.getState().dispatchBatch(compiled.operations, dispatchMeta as never);
  if (!result.isOk) {
    /*
      Unreachable unless the document changed between compile and dispatch
      (both run synchronously here). The batch is all or nothing, so the
      model is told nothing landed and never claims a change that did not.
    */
    const failedIndex = result.failedOperationIndex ?? 0;
    return {
      isOk: false,
      failure: {
        failureKind: result.failureKind ?? "terminal",
        errors: [
          {
            code: "op_validation_failed",
            message: `Applied 0 of ${compiled.operations.length} changes; change ${failedIndex + 1} failed: ${(result.errors ?? [])
              .map((error) => error.message)
              .join("; ")}`,
          },
        ],
      },
    };
  }
  return { isOk: true, operations: compiled.operations };
}

/*
  What an edit really changed, one line per operation, for the model to read
  before it tells the person what it did. Without it the model only knew
  "applied" and could report a change it had left out of the script.
*/
export function describeAppliedOperations(operations: readonly Operation[]): string[] {
  return operations.map((operation) => {
    const fields = operation as unknown as { blockId?: string; properties?: Record<string, unknown>; text?: unknown };
    if (fields.properties !== undefined) {
      const values = Object.entries(fields.properties)
        .map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`)
        .join(" ");
      return `${operation.name} ${fields.blockId ?? ""}: ${values}`.slice(0, 300);
    }
    if (fields.text !== undefined) {
      return `${operation.name} ${fields.blockId ?? ""}: ${JSON.stringify(fields.text)}`.slice(0, 300);
    }
    return [operation.name, fields.blockId].filter(Boolean).join(" ");
  });
}

/*
  THE CALL AFTER "DONE." THAT ISN'T NEEDED.

  A content tool's result goes back to the model, and the model's only use
  for a successful edit's result is to say "Done." — a whole second model
  call. The markup prompt asks the model to write its reply BEFORE the edit
  call, so when the last step is only successful edit calls AND already
  carries reply text, the turn is complete and the continuation is skipped.

  Anything else continues as before: a failed edit (the model must repair
  it), a step with other tools (their results matter), or no reply text
  yet (the model still owes the user a sentence).
*/
export function getIsTurnCompleteAfterEdits(message: UIMessage | undefined): boolean {
  if (message === undefined || message.role !== "assistant") return false;
  const lastStepStart = message.parts.findLastIndex((part) => part.type === "step-start");
  const lastStepParts = message.parts.slice(lastStepStart + 1);
  const toolParts = lastStepParts.filter((part) => part.type.startsWith("tool-") || part.type === "dynamic-tool");
  if (toolParts.length === 0) return false;
  const isEveryToolASuccessfulEdit = toolParts.every(
    (part) => part.type === `tool-${EDIT_TOOL_NAME}` && (part as { state?: string }).state === "output-available",
  );
  const hasReplyText = lastStepParts.some(
    (part) => part.type === "text" && (part as { text: string }).text.trim().length > 0,
  );
  return isEveryToolASuccessfulEdit && hasReplyText;
}

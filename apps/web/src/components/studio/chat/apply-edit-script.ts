import type { ActionDispatchError, ActionFailureKind, EmailDocument, Operation } from "@flock/email-sdk";
import { compileEditScript, EDIT_TOOL_NAME, formatEditScriptError } from "@flock/markup";
import type { UIMessage } from "ai";

/*
  The browser half of the "markup" pipeline variant's `edit` tool.

  The model sends a short script; the browser compiles it against the
  document it is actually showing (all-or-nothing: the compiler applies each
  operation to a scratch copy first and stops at the first failing line),
  then dispatches the resulting SDK operations through the same store
  dispatch a JSON content tool call uses. Provenance, history and Convex
  persistence therefore behave exactly as they do for the JSON tools.
*/

interface DispatchResultLike {
  isOk: boolean;
  op?: unknown;
  errors?: ActionDispatchError[];
  failureKind?: ActionFailureKind;
}

export interface EditScriptStoreLike {
  getState: () => {
    doc: EmailDocument;
    dispatch: (operation: Operation, meta: never) => DispatchResultLike;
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
  const compiled = compileEditScript({ doc: store.getState().doc, script });
  if (!compiled.isOk) {
    return {
      isOk: false,
      failure: {
        failureKind: "retryable",
        errors: [{ code: "op_validation_failed", message: formatEditScriptError(compiled.error) }],
      },
    };
  }
  for (const [index, operation] of compiled.operations.entries()) {
    const result = store.getState().dispatch(operation, dispatchMeta as never);
    if (!result.isOk) {
      /*
        Unreachable unless the document changed between compile and
        dispatch (both run synchronously here). Reported with how far it got
        so the model never claims a change that did not land.
      */
      return {
        isOk: false,
        failure: {
          failureKind: result.failureKind ?? "terminal",
          errors: [
            {
              code: "op_validation_failed",
              message: `Applied ${index} of ${compiled.operations.length} changes, then: ${(result.errors ?? [])
                .map((error) => error.message)
                .join("; ")}`,
            },
          ],
        },
      };
    }
  }
  return { isOk: true, operations: compiled.operations };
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

import posthog from "posthog-js";
import { toast } from "@/components/ui/toast";

/*
  What the person sees when the server refuses an edit (or never answers)
  and the editor puts the document back: one plain toast, never the
  server's validation text. That text ("Block … would not conform to its
  schema …") stays in the console and in PostHog error tracking, where it
  is what a developer needs to see.
*/

export const ROLLED_BACK_TOAST = {
  title: "That edit wasn't applied",
  groupTitle: "Those edits weren't applied",
  description: "We couldn't save it, so we put things back. Try again.",
  groupDescription: "We couldn't save them, so we put things back. Try again.",
} as const;

export interface RolledBackSave {
  /*
    "rejected": the server answered and refused the edit. "connection": the
    call itself failed.
  */
  reason: "rejected" | "connection";
  /*
    Names of the ops that were dropped, e.g. ["updateBlockProperties"].
  */
  opNames: readonly string[];
  /*
    The server's structured errors, when it answered.
  */
  errors?: readonly { code: string; message: string }[];
  failedOperationIndex?: number;
  /*
    The thrown value, for a connection failure.
  */
  cause?: unknown;
}

export function reportRolledBackSave(rollback: RolledBackSave): void {
  const isGroup = rollback.opNames.length > 1;
  toast.error(isGroup ? ROLLED_BACK_TOAST.groupTitle : ROLLED_BACK_TOAST.title, {
    description: isGroup ? ROLLED_BACK_TOAST.groupDescription : ROLLED_BACK_TOAST.description,
  });

  const firstError = rollback.errors?.[0];
  const message =
    rollback.reason === "rejected"
      ? `Save rolled back: ${firstError?.message ?? "the server rejected it"}`
      : "Save rolled back: connection error";
  console.error(message, rollback);
  try {
    posthog.captureException(rollback.cause instanceof Error ? rollback.cause : new Error(message), {
      source: "editor_save_rolled_back",
      reason: rollback.reason,
      op_names: rollback.opNames,
      op_count: rollback.opNames.length,
      error_code: firstError?.code,
      error_message: firstError?.message,
      failed_operation_index: rollback.failedOperationIndex,
    });
  } catch {
    /*
      Telemetry never gets in the way of the rollback itself.
    */
  }
}

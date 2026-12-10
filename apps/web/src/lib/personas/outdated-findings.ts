import type { EmailDocument } from "@flock/email-sdk";
import { serializeBlock } from "@/lib/suggestions/serialize-block";

/*
  OUTDATED findings: the controller's local staleness verdict, made visible.

  A finding records a snapshot of every block it depends on. When one of
  those blocks changes after the agent looked (another agent's rewrite was
  applied, the person edited it), the finding's ops no longer apply to the
  email as it is. It used to "die quietly": it left To review and its pin,
  but nothing said why, and surfaces that read the raw Convex row (the
  facepile hover card) still called it Pending until the runner's next pass
  deleted the row.

  Now the controller keeps the verdict as a set and publishes it
  (suggestion-inbox-store `outdatedIds`), so every surface agrees: not
  pending (no card, pin or count), listed under Earlier as Outdated, and
  labelled Outdated in the hover card. That local set is the optimistic
  state; the controller also writes the verdict to Convex
  (personaFindings.markFindingOutdated, open → outdated only), so the row
  stays Outdated after a reload and after the runner's next pass instead of
  dropping out of Earlier.
*/

interface SnapshotRow {
  findingId: string;
  targetSnapshots: Record<string, string>;
}

/*
  Rows whose snapshotted blocks no longer match `doc`, skipping `excludedIds`
  (already decided, or applied by this tab: an apply changes its own blocks).
*/
export function findStaleFindingIds({
  rows,
  doc,
  excludedIds,
}: {
  rows: readonly SnapshotRow[];
  doc: EmailDocument;
  excludedIds: (findingId: string) => boolean;
}): string[] {
  return rows
    .filter(
      (row) =>
        !excludedIds(row.findingId) &&
        Object.entries(row.targetSnapshots).some(
          ([blockId, snapshot]) => serializeBlock(doc[blockId as keyof EmailDocument]) !== snapshot,
        ),
    )
    .map((row) => row.findingId);
}

/*
  The outdated findings to publish: still open in Convex, found stale here,
  and not applied or dismissed in this tab (those have their own outcome).
*/
export function selectOutdatedFindingIds({
  rows,
  staleIds,
  appliedIds,
  dismissedPatternKeys,
}: {
  rows: readonly { findingId: string; patternKey: string }[];
  staleIds: ReadonlySet<string>;
  appliedIds: ReadonlySet<string>;
  dismissedPatternKeys: ReadonlySet<string>;
}): string[] {
  return rows
    .filter(
      (row) =>
        staleIds.has(row.findingId) &&
        !appliedIds.has(row.findingId) &&
        !dismissedPatternKeys.has(row.patternKey),
    )
    .map((row) => row.findingId);
}

/*
  Write a local outdated verdict to Convex, one call per finding. The
  mutation only moves open rows (applied and dismissed win) and is
  idempotent, so every tab may report the same finding. Fire and forget:
  the local set already shows it as Outdated, and the runner's stale sweep
  catches anything a failed call missed.
*/
export function persistOutdatedFindings({
  findingIds,
  markFindingOutdated,
}: {
  findingIds: readonly string[];
  markFindingOutdated: (findingId: string) => Promise<unknown>;
}): void {
  for (const findingId of findingIds) {
    markFindingOutdated(findingId).catch((error: unknown) => {
      console.warn("[personas] markFindingOutdated failed", error);
    });
  }
}

/*
  What happened to a recommendation, in user language (shared by the Agents
  panel's Earlier rows, the facepile hover card and the /demo card):
  actionable ones are Pending / Applied / Dismissed; advice that carries no
  ops is Informational (there was never anything to apply).

  OUTDATED: a finding whose blocks changed after the agent looked (another
  suggestion's rewrite, the person's own edit). Its ops no longer apply, so
  it leaves To review and every surface shows it as Outdated instead of
  Pending. The row's status says so once Convex has it ("outdated", written
  by the controller's markFindingOutdated or the runner's stale sweep);
  until that lands the controller's local verdict (`isOutdated`) shows it
  straight away on a row that is still "open".
*/
export type FindingStatus = "open" | "dismissed" | "applied" | "outdated";

const OUTDATED_OUTCOME = {
  label: "Outdated",
  className: "border-border bg-muted text-muted-foreground",
  description: "An edit changed this part of the email after the agent checked it.",
};

export function getRecommendationOutcome({
  status,
  isActionable,
  isOutdated = false,
}: {
  status: FindingStatus;
  isActionable: boolean;
  isOutdated?: boolean;
}): { label: string; className: string; description?: string } {
  if (status === "applied") {
    return {
      label: "Applied",
      className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600",
    };
  }
  if (status === "dismissed") {
    return { label: "Dismissed", className: "border-border bg-muted text-muted-foreground" };
  }
  if (status === "outdated" || isOutdated) {
    return OUTDATED_OUTCOME;
  }
  if (!isActionable) {
    return { label: "Informational", className: "border-sky-500/40 bg-sky-500/10 text-sky-600" };
  }
  return { label: "Pending", className: "border-amber-500/40 bg-amber-500/10 text-amber-600" };
}

/*
  The Earlier list: every finding that is no longer waiting for a decision,
  newest first. Applied, dismissed and outdated rows, plus open rows the
  controller found outdated before Convex caught up. Pure so the panel and
  its tests agree.
*/
export function selectEarlierFindingRows<
  Row extends { findingId: string; status: FindingStatus },
>({ rows, outdatedIds }: { rows: readonly Row[]; outdatedIds: ReadonlySet<string> }): Row[] {
  return rows.filter((row) => row.status !== "open" || outdatedIds.has(row.findingId));
}

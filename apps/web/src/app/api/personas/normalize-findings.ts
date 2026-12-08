import type { EmailDocument, Operation } from "@flock/email-sdk";
import { composeFindingOps } from "./finding-ops";
import {
  MAX_FINDINGS_PER_PERSONA,
  truncateFindingProse,
  type RunnerOutputFinding,
} from "./finding-schema";

/*
  The model's raw findings → the findings the route records, with every
  finding that does not make it through ACCOUNTED FOR.

  Before this module the route dropped or downgraded findings inline with a
  bare `continue`, so "the agent said something and nothing showed up" left
  no trace. Every drop and every downgrade now comes back as a structured
  record with a reason, and the route writes each one to the log
  (logFindingOutcomes).

  Pure: no network and no logging here, so the rules are unit-testable.
*/

export interface PersonaIdentity {
  slug: string;
  name: string;
  color: string;
}

export interface NormalizedFinding {
  personaSlug: string;
  personaName: string;
  personaColor: string;
  title: string;
  description: string;
  targetBlockNames: string[];
  targetBlockIds: string[];
  /*
    Dry-run-validated ops; empty means informational.
  */
  ops: Operation[];
  /*
    Present only when ops is empty: the "Ask in chat" handoff. A finding
    with live ops is served by Apply, and the two actions never coexist.
  */
  suggestedPrompt?: string;
}

export type FindingDropReason =
  /*
    The model tagged a slug that was not in this run.
  */
  | "unknown-persona"
  /*
    None of the finding's target ids exist in the document.
  */
  | "no-known-targets"
  /*
    The agent already has MAX_FINDINGS_PER_PERSONA findings in this run.
  */
  | "over-persona-limit";

export type FindingDowngradeReason =
  /*
    The proposed edits did not compose or did not dry-run against the doc.
    The finding is kept, without Apply, with its chat handoff.
  */
  "edits-did-not-apply";

export type FindingOutcome =
  | {
      kind: "dropped";
      reason: FindingDropReason;
      personaSlug: string;
      title: string;
      targetBlockIds: string[];
    }
  | {
      kind: "downgraded";
      reason: FindingDowngradeReason;
      personaSlug: string;
      title: string;
      targetBlockIds: string[];
      proposedProperties: string[];
      proposedCopyEditCount: number;
    };

function toDropOutcome({
  finding,
  reason,
}: {
  finding: RunnerOutputFinding;
  reason: FindingDropReason;
}): FindingOutcome {
  return {
    kind: "dropped",
    reason,
    personaSlug: finding.personaSlug,
    title: finding.title,
    targetBlockIds: finding.targetBlockIds,
  };
}

export function normalizeRunnerFindings({
  findings,
  doc,
  personas,
}: {
  findings: readonly RunnerOutputFinding[];
  doc: EmailDocument;
  personas: readonly PersonaIdentity[];
}): { findings: NormalizedFinding[]; outcomes: FindingOutcome[] } {
  const personasBySlug = new Map(personas.map((persona) => [persona.slug, persona]));
  const keptCountBySlug = new Map<string, number>();
  const normalized: NormalizedFinding[] = [];
  const outcomes: FindingOutcome[] = [];

  /*
    Truncation backstop (finding-schema.ts): one wordy label must never cost
    the run, and stored findings must stay card-sized.
  */
  for (const finding of findings.map(truncateFindingProse)) {
    const persona = personasBySlug.get(finding.personaSlug);
    if (persona === undefined) {
      outcomes.push(toDropOutcome({ finding, reason: "unknown-persona" }));
      continue;
    }
    const knownTargetBlockIds = finding.targetBlockIds.filter(
      (blockId) => doc[blockId as keyof EmailDocument] !== undefined,
    );
    if (knownTargetBlockIds.length === 0) {
      outcomes.push(toDropOutcome({ finding, reason: "no-known-targets" }));
      continue;
    }
    const keptCount = keptCountBySlug.get(persona.slug) ?? 0;
    if (keptCount >= MAX_FINDINGS_PER_PERSONA) {
      outcomes.push(toDropOutcome({ finding, reason: "over-persona-limit" }));
      continue;
    }
    keptCountBySlug.set(persona.slug, keptCount + 1);

    /*
      The fix in whichever shape the agent expressed it: property values,
      plain-text rewrites or both. finding-ops.ts turns them into real ops
      and dry-runs the batch; null means it would not apply.
    */
    const ops = composeFindingOps({
      doc,
      proposedEdits: finding.proposedEdits,
      proposedCopyEdits: finding.proposedCopyEdits,
    });
    const proposedEditCount =
      (finding.proposedEdits?.length ?? 0) + (finding.proposedCopyEdits?.length ?? 0);
    if (ops === null && proposedEditCount > 0) {
      outcomes.push({
        kind: "downgraded",
        reason: "edits-did-not-apply",
        personaSlug: persona.slug,
        title: finding.title,
        targetBlockIds: knownTargetBlockIds,
        proposedProperties: (finding.proposedEdits ?? []).map((edit) => edit.property),
        proposedCopyEditCount: finding.proposedCopyEdits?.length ?? 0,
      });
    }
    const validatedOps = ops ?? [];
    const suggestedPrompt = finding.suggestedPrompt.trim();
    normalized.push({
      personaSlug: persona.slug,
      personaName: persona.name,
      personaColor: persona.color,
      title: finding.title,
      description: finding.description,
      targetBlockNames: finding.targetBlockNames,
      targetBlockIds: knownTargetBlockIds,
      ops: validatedOps,
      ...(validatedOps.length === 0 && suggestedPrompt.length > 0 ? { suggestedPrompt } : {}),
    });
  }

  return { findings: normalized, outcomes };
}

/*
  One console.warn per dropped or downgraded finding: a single JSON line with
  a stable tag, so "the agent's finding vanished" is searchable in the logs.
*/
export function logFindingOutcomes({
  outcomes,
  traceId,
}: {
  outcomes: readonly FindingOutcome[];
  traceId: string;
}): void {
  for (const outcome of outcomes) {
    console.warn(
      JSON.stringify({
        tag: outcome.kind === "dropped" ? "flock.personas.findingDropped" : "flock.personas.findingDowngraded",
        traceId,
        ...outcome,
      }),
    );
  }
}

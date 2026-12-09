import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { BrandKit } from "@/lib/brand-kit";
import { BrandKitChatArtifact } from "./widgets/BrandKitChatArtifact";

/*
  Cards a chat turn produced, drawn from what the turn stored.

  Chat turns are saved as text plus, when the turn produced something worth
  showing again, a reference (convex/chat.ts, `artifacts`). listTurns hands
  each reference back resolved, live, so the card looks the same on every
  device and after a reload. Step chips and Revert are not part of this.
*/

type PersistedTurn = FunctionReturnType<typeof api.chat.listTurns>[number];

export type PersistedTurnArtifactView = NonNullable<PersistedTurn["artifacts"]>[number];

export interface TurnWithArtifacts {
  turnId: string;
  artifacts?: readonly PersistedTurnArtifactView[];
}

export const DELETED_BRAND_KIT_MESSAGE = "Brand kit deleted";

export function PersistedTurnArtifact({ artifact }: { artifact: PersistedTurnArtifactView }) {
  const { job, brandKit } = artifact;
  /*
    A finished scan whose kit is gone (or a scan that is gone altogether)
    leaves one quiet line, not an empty card.
  */
  if (job === null || (job.status === "succeeded" && brandKit === null)) {
    return (
      <p className="self-start text-xs text-muted-foreground" data-testid="brand-kit-deleted">
        {DELETED_BRAND_KIT_MESSAGE}
      </p>
    );
  }
  return (
    <BrandKitChatArtifact
      job={job}
      brandKit={brandKit === null ? undefined : (brandKit as unknown as BrandKit)}
    />
  );
}

/*
  The card nodes keyed by the turn they follow, for ChatMessageList.
*/
export function buildTurnArtifactNodes(
  turns: readonly TurnWithArtifacts[],
): ReadonlyMap<string, ReactNode> {
  const nodes = new Map<string, ReactNode>();
  for (const turn of turns) {
    if (turn.artifacts === undefined || turn.artifacts.length === 0) {
      continue;
    }
    nodes.set(
      turn.turnId,
      turn.artifacts.map((artifact) => (
        <PersistedTurnArtifact key={artifact.jobId} artifact={artifact} />
      )),
    );
  }
  return nodes;
}

/*
  Scans the stored turns already show, so the live card for the same scan
  is not drawn a second time.
*/
export function getPersistedBrandKitJobIds(
  turns: readonly TurnWithArtifacts[],
): ReadonlySet<Id<"brandKitGenerationJobs">> {
  return new Set(
    turns.flatMap((turn) =>
      (turn.artifacts ?? [])
        .filter((artifact) => artifact.kind === "brandKit")
        .map((artifact) => artifact.jobId),
    ),
  );
}

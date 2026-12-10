import {
  buildEmailRebuild,
  type BrandCompositionTreatment,
  type EmailDocument,
  type Operation,
  type RebuildEmailCommand,
} from "@flock/email-sdk";
import type { RebuildEmailReport } from "@/lib/chat-contract";
import { buildAgentImagePool, fillOperationImages, type AgentImageSources } from "./agent-image-fill";

/*
  The browser half of rebuildEmail (see the SDK's actions/rebuild-email):
  compose against the turn's document, put the user's own images in the
  photo and logo slots, and apply everything as ONE all-or-nothing batch so
  the redesign lands whole and undoes in one step. The report it returns is
  the only answer the model gets, so it says what actually landed.
*/

export interface RebuildEmailStoreLike {
  getState(): {
    doc: EmailDocument;
    dispatchBatch: (
      ops: Operation[],
      options?: never,
    ) => { isOk: boolean; errors?: { message: string }[] };
  };
}

export function runRebuildEmail({
  store,
  command,
  sources,
  brandTreatment,
  dispatchMeta,
  random,
}: {
  store: RebuildEmailStoreLike;
  command: RebuildEmailCommand;
  sources: AgentImageSources;
  brandTreatment: BrandCompositionTreatment | null;
  dispatchMeta: unknown;
  random?: () => number;
}): RebuildEmailReport {
  const doc = store.getState().doc;
  const rebuild = buildEmailRebuild({
    doc,
    command,
    ...(brandTreatment === null ? {} : { brandTreatment }),
    ...(random === undefined ? {} : { random }),
  });
  if (rebuild.addedSectionCount === 0) {
    return {
      isApplied: false,
      sectionCount: 0,
      filledImageCount: 0,
      note: "Nothing was changed: none of the planned sections had enough copy to build. Write the copy for each section and call rebuildEmail again.",
    };
  }
  const pool = buildAgentImagePool({ draftDoc: doc, sources });
  const filled = fillOperationImages({ ops: rebuild.ops, pool });
  const result = store.getState().dispatchBatch(filled.ops, dispatchMeta as never);
  if (!result.isOk) {
    return {
      isApplied: false,
      sectionCount: 0,
      filledImageCount: 0,
      note: `Nothing was changed: the redesign could not be applied (${(result.errors ?? [])
        .map((error) => error.message)
        .join("; ")}).`,
    };
  }
  const { droppedSectionCount, substitutedSectionCount } = rebuild.composition;
  const sentences = [
    `Redesigned the email: it now has ${rebuild.addedSectionCount} sections, including a header and a footer.`,
    filled.filledImageCount > 0
      ? `${filled.filledImageCount} image slot${filled.filledImageCount === 1 ? " was" : "s were"} filled with the user's own images.`
      : "No images of the user's were available, so image slots show placeholders; offer to generate or upload images.",
    substitutedSectionCount > 0
      ? `${substitutedSectionCount} planned section${substitutedSectionCount === 1 ? " was" : "s were"} built with a different layout that fit the copy.`
      : "",
    droppedSectionCount > 0
      ? `${droppedSectionCount} planned section${droppedSectionCount === 1 ? " was" : "s were"} left out for want of copy.`
      : "",
    "The whole change undoes in one step.",
  ];
  return {
    isApplied: true,
    sectionCount: rebuild.addedSectionCount,
    filledImageCount: filled.filledImageCount,
    note: sentences.filter((sentence) => sentence.length > 0).join(" "),
  };
}

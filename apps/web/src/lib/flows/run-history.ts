import type { FlowRunImages } from "@convex/model/flowRunHistory";

/*
  One earlier picture from a Generate image node's history, flattened out of
  its run so the card and the panel can lay them out in one grid.
*/
export type EarlierImage = { key: string; url: string; label?: string; createdAtMs: number };

/*
  Every image in the history except the ones the node shows right now,
  newest first. Matching on the link rather than dropping the first run
  matters: a failed run keeps the previous output on the card, and a node's
  output can come from somewhere other than its latest run, so "the newest
  run" and "what is on the card" are not always the same thing.
*/
export function listEarlierImages({ runs, currentUrls }: { runs: FlowRunImages[]; currentUrls: string[] }): EarlierImage[] {
  const shown = new Set(currentUrls);
  return runs.flatMap((run) =>
    run.images
      .map((image, index) => ({ image, index }))
      .filter(({ image }) => !shown.has(image.url))
      .map(({ image, index }) => ({
        key: `${run.runId}:${index}`,
        url: image.url,
        ...(image.label === undefined ? {} : { label: image.label }),
        createdAtMs: run.createdAtMs,
      })),
  );
}

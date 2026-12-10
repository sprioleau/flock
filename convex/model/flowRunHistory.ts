/*
  A Generate image node's run history, as pictures. Pure, so the query in
  convex/flows.ts (listNodeRunImages) stays a thin read and the rules below
  are pinned by tests in apps/web/src/lib/flows/run-history.test.ts.

  Only succeeded runs count: a failed run made nothing to look at. A run
  stores its images as outputItems; rows written before items existed carry
  a single outputImageUrl instead, so that is the fallback. Items that are
  not links (copy from a text run on the same node id) are left out.
*/

export type FlowRunHistoryRow = {
  id: string;
  status: "succeeded" | "failed";
  createdAtMs: number;
  isMockRun: boolean;
  outputImageUrl?: string;
  outputItems?: Array<{ value: string; label?: string }>;
};

export type FlowRunImage = { url: string; label?: string };

export type FlowRunImages = {
  runId: string;
  createdAtMs: number;
  isMockRun: boolean;
  images: FlowRunImage[];
};

/*
  Stored asset links are https in production and http on a local Convex
  backend; never base64 (see the flowRuns schema).
*/
function isImageLink(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim());
}

function imagesOfRun(row: FlowRunHistoryRow): FlowRunImage[] {
  const fromItems = (row.outputItems ?? [])
    .filter((item) => isImageLink(item.value))
    .map((item) => (item.label === undefined ? { url: item.value } : { url: item.value, label: item.label }));
  if (fromItems.length > 0) {
    return fromItems;
  }
  if (row.outputImageUrl !== undefined && isImageLink(row.outputImageUrl)) {
    return [{ url: row.outputImageUrl }];
  }
  return [];
}

/*
  Rows in any order in, runs with at least one image out, newest first.
*/
export function toRunImageHistory(rows: FlowRunHistoryRow[]): FlowRunImages[] {
  return rows
    .filter((row) => row.status === "succeeded")
    .map((row) => ({ runId: row.id, createdAtMs: row.createdAtMs, isMockRun: row.isMockRun, images: imagesOfRun(row) }))
    .filter((run) => run.images.length > 0)
    .sort((left, right) => right.createdAtMs - left.createdAtMs);
}

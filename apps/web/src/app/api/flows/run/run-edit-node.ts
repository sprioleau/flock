import type { ConvexHttpClient } from "convex/browser";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { ComposeNodeData, FlowItem, FlowRunInput, ResizeNodeData } from "@flock/flows";
import { resolveBrandContext } from "@/app/api/chat/brand-context";
import { storeImageInConvex } from "@/app/api/generate-image/generation";
import { renderComposeTextOverlay } from "@/lib/flows/compose-text-overlay";
import {
  composeImage,
  fetchSourceImage,
  ImageEditError,
  resizeImage,
  resolveTextColor,
} from "@/lib/flows/image-edits";
import { joinRunLabels, mapSettledWithLimit } from "@/lib/flows/run-batch";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";

/*
  One press of Run on Resize and crop or Compose. No model and no credits:
  each run reads its image, edits it with sharp, stores the result in the
  person's library and adds its URL to the node's output.
*/

type EditRunContext = {
  convex: ConvexHttpClient;
  flowId: Id<"flows">;
  nodeId: string;
  runs: FlowRunInput[];
} & ({ kind: "resize"; data: ResizeNodeData } | { kind: "compose"; data: ComposeNodeData });

const EDIT_RUN_CONCURRENCY = 3;

function errorResponse({ status, error, message }: { status: number; error: string; message: string }): Response {
  return Response.json({ error, message }, { status });
}

export async function runEditNode({ request, context }: { request: Request; context: EditRunContext }) {
  const { convex, flowId, nodeId, runs } = context;
  const sessionId = getSessionIdFromCookieHeader(request.headers.get("cookie"));

  let logo: Buffer | null = null;
  let brandColors: { hex: string; category: string }[] = [];
  if (context.kind === "compose" && runs.some((run) => run.hasBrand)) {
    const brand = await resolveBrandContext({ sessionId });
    brandColors = brand?.generation.colors ?? [];
    const logoUrl = brand?.generation.assets.find((asset) => asset.kind === "logo")?.url;
    if (logoUrl !== undefined && (context.data.logoCorner ?? "top-left") !== "none") {
      logo = await fetchSourceImage({ url: logoUrl }).catch(() => null);
    }
  }

  const runRecord = {
    flowId,
    nodeId,
    resolvedPrompt:
      context.kind === "resize"
        ? `Resize and crop to ${context.data.preset ?? "hero"}, keeping the ${context.data.focus ?? "center"}.`
        : `Compose: logo ${context.data.logoCorner ?? "top-left"}, text ${context.data.textPosition ?? "bottom"} in ${context.data.textColor ?? "white"}.`,
    modelId: context.kind,
    isMockRun: false,
    creditCost: 0,
  };

  const results = await mapSettledWithLimit({
    items: runs,
    limit: EDIT_RUN_CONCURRENCY,
    work: async (run): Promise<FlowItem> => {
      const url = run.imageUrls[0];
      if (url === undefined) {
        throw new ImageEditError("Wire an image into this node first.");
      }
      const source = await fetchSourceImage({ url });
      const edited =
        context.kind === "resize"
          ? await resizeImage({ image: source, preset: context.data.preset, focus: context.data.focus })
          : await composeImage({
              image: source,
              logo: run.hasBrand ? logo : null,
              text: run.texts.join(" ").trim() || null,
              data: context.data,
              textColor: resolveTextColor({ textColor: context.data.textColor, brandColors }),
              renderTextOverlay: renderComposeTextOverlay,
            });
      const stored = await storeImageInConvex({
        base64: edited.toString("base64"),
        mimeType: "image/png",
        ...(sessionId === null
          ? {}
          : { registration: { sessionId, alt: context.kind === "resize" ? "Cropped image" : "Composed image" } }),
      });
      if (!stored.isStored) {
        throw new ImageEditError("The image was made but couldn't be saved. Try again.");
      }
      const label = joinRunLabels(run.labels);
      return label === undefined ? { value: stored.src } : { value: stored.src, label };
    },
  });

  const items = results.flatMap((result) => (result.isOk ? [result.value] : []));
  const failedCount = results.length - items.length;
  if (items.length === 0) {
    const firstFailure = results.find((result) => !result.isOk);
    const message =
      firstFailure !== undefined && !firstFailure.isOk && firstFailure.error instanceof ImageEditError
        ? firstFailure.error.message
        : "The image didn't finish. Try again.";
    await convex
      .mutation(api.flows.recordRun, { ...runRecord, status: "failed", errorMessage: message.slice(0, 500) })
      .catch(() => undefined);
    return errorResponse({ status: 502, error: "generation_failed", message });
  }
  await convex.mutation(api.flows.recordRun, {
    ...runRecord,
    status: "succeeded",
    outputItems: items,
    ...(failedCount === 0 ? {} : { errorMessage: `${failedCount} of ${results.length} images didn't finish.` }),
  });
  return Response.json({ items, failedCount, isMockRun: false, remaining: null });
}

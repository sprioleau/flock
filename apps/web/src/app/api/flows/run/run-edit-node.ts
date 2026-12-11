import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { ComposeNodeData, FlowItem, FlowRunInput, ResizeNodeData } from "@flock/flows";
import { renderComposeTextOverlay } from "@/lib/flows/compose-text-overlay";
import {
  composeImage,
  fetchSourceImage,
  ImageEditError,
  resizeImage,
  resolveTextColor,
} from "@/lib/flows/image-edits";
import { joinRunLabels, mapSettledWithLimit } from "@/lib/flows/run-batch";
import { refuseRun, type FlowNodeRunResult, type FlowRunServices } from "./run-node";

/*
  One press of Run on Resize and crop or Compose. No model and no credits:
  each run reads its image, edits it with sharp, stores the result in the
  person's library and adds its URL to the node's output.
*/

type EditRunContext = {
  flowId: Id<"flows">;
  nodeId: string;
  runs: FlowRunInput[];
} & ({ kind: "resize"; data: ResizeNodeData } | { kind: "compose"; data: ComposeNodeData });

const EDIT_RUN_CONCURRENCY = 3;

export async function runEditNode({
  services,
  context,
}: {
  services: FlowRunServices;
  context: EditRunContext;
}): Promise<FlowNodeRunResult> {
  const { flowId, nodeId, runs } = context;
  const { convex } = services;

  /*
    The logo is the image wired into Compose's Logo input when there is
    one, otherwise the wired Brand's logo. Each distinct logo is read once.
  */
  const wantsLogo = context.kind === "compose" && (context.data.logoCorner ?? "top-left") !== "none";
  let brandLogo: Buffer | null = null;
  let brandColors: { hex: string; category: string }[] = [];
  if (context.kind === "compose" && runs.some((run) => run.hasBrand)) {
    const brand = await services.readBrand();
    brandColors = brand?.generation.colors ?? [];
    const logoUrl = brand?.generation.assets.find((asset) => asset.kind === "logo")?.url;
    if (logoUrl !== undefined && wantsLogo) {
      brandLogo = await fetchSourceImage({ url: logoUrl }).catch(() => null);
    }
  }
  const wiredLogos = new Map<string, Promise<Buffer | null>>();
  function readWiredLogo(url: string): Promise<Buffer | null> {
    const cached = wiredLogos.get(url);
    if (cached !== undefined) {
      return cached;
    }
    const read = fetchSourceImage({ url }).catch(() => null);
    wiredLogos.set(url, read);
    return read;
  }

  const runRecord = {
    flowId,
    nodeId,
    resolvedPrompt:
      context.kind === "resize"
        ? `Resize and crop to ${context.data.preset ?? "hero"}, keeping the ${context.data.focus ?? "center"}.`
        : `Compose: logo ${context.data.logoCorner ?? "top-left"} at ${context.data.logoSize ?? "auto"}% wide, text ${context.data.textPosition ?? "bottom"} in ${context.data.textColor ?? "white"}.`,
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
              logo: !wantsLogo
                ? null
                : run.logoUrls?.[0] !== undefined
                  ? await readWiredLogo(run.logoUrls[0])
                  : run.hasBrand
                    ? brandLogo
                    : null,
              text: run.texts.join(" ").trim() || null,
              data: context.data,
              textColor: resolveTextColor({ textColor: context.data.textColor, brandColors }),
              renderTextOverlay: renderComposeTextOverlay,
            });
      const label = joinRunLabels(run.labels);
      const headline = context.kind === "compose" ? run.texts.join(" ").replace(/\s+/g, " ").trim().slice(0, 60) : "";
      const baseName = context.kind === "resize" ? "Cropped image" : "Composed image";
      const detail = label ?? (headline.length > 0 ? headline : undefined);
      const stored = await services.storeImage({
        base64: edited.toString("base64"),
        mimeType: "image/png",
        alt: context.kind === "resize" ? "Cropped image" : headline.length > 0 ? headline : "Composed image",
        name: detail === undefined ? baseName : `${baseName} · ${detail}`,
      });
      if (!stored.isStored) {
        throw new ImageEditError("The image was made but couldn't be saved. Try again.");
      }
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
    return refuseRun({ status: 502, error: "generation_failed", message });
  }
  await convex.mutation(api.flows.recordRun, {
    ...runRecord,
    status: "succeeded",
    outputItems: items,
    ...(failedCount === 0 ? {} : { errorMessage: `${failedCount} of ${results.length} images didn't finish.` }),
  });
  return { isOk: true, items, failedCount, isMockRun: false, remaining: null, creditsCharged: 0 };
}

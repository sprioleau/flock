import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { FLOW_RUN_CREDIT_COST, type FlowItem, type FlowRunInput } from "@flock/flows";
import { MOCK_IMAGE_MODEL_ID } from "@/app/api/generate-image/constants";
import { deriveImageAltFromPrompt } from "@/app/api/generate-image/generation";
import { createMockImagePng } from "@/app/api/generate-image/mock-image";
import { buildBrandedImagePrompt } from "@/lib/brand-image-prompt";
import {
  buildCloudflareImageForm,
  CLOUDFLARE_IMAGE_MODEL_ID,
  generateCloudflareImage,
  MAX_REFERENCE_IMAGES,
  prepareReferenceImage,
  readCloudflareImageConfig,
} from "@/lib/flows/cloudflare-image";
import { withNoTextInImage, withoutBrandName } from "@/lib/flows/image-prompt";
import { joinRunLabels, mapSettledWithLimit } from "@/lib/flows/run-batch";
import { refuseRun, type FlowNodeRunResult, type FlowRunServices } from "./run-node";

/*
  One press of Run on a Generate image node. Each run's prompt (plus brand
  style when a Brand node is wired in) and up to four reference images go to
  the image model, once per variation; every result is stored in the
  person's library and its URL becomes one item of the node's output,
  labelled with what made it.

  Runs as the mock image when Cloudflare isn't configured or the caller
  forces it (the mock header). Mock runs cost nothing.
*/

type ImageRunContext = {
  flowId: Id<"flows">;
  nodeId: string;
  runs: FlowRunInput[];
  variations: number;
};

/*
  Image calls are slow and the free tier is shared, so fewer at once than
  for copy.
*/
const IMAGE_RUN_CONCURRENCY = 3;

class ImageRunError extends Error {}

export async function runImageNode({
  services,
  context,
}: {
  services: FlowRunServices;
  context: ImageRunContext;
}): Promise<FlowNodeRunResult> {
  const { flowId, nodeId, runs, variations } = context;
  const { convex } = services;
  if (runs.some((run) => run.texts.join("\n\n").trim().length === 0)) {
    return refuseRun({ status: 409, error: "refused", message: "The prompt wired into this image is empty." });
  }

  const brandContext = runs.some((run) => run.hasBrand) ? await services.readBrand() : null;
  function buildPrompt(run: FlowRunInput): string {
    const basePrompt = run.texts.join("\n\n").trim();
    const generation = run.hasBrand ? (brandContext?.generation ?? null) : null;
    return withNoTextInImage(
      withoutBrandName({
        prompt: buildBrandedImagePrompt({ prompt: basePrompt, context: generation }),
        brandName: generation?.brandName ?? null,
      }),
    );
  }

  /*
    Every run once per variation, variations of one prompt side by side.
  */
  const jobs = runs.flatMap((run) =>
    Array.from({ length: variations }, (_unused, variation) => ({
      run,
      prompt: buildPrompt(run),
      label: joinRunLabels(variations > 1 ? [...run.labels, `#${variation + 1}`] : run.labels),
    })),
  );

  const config = readCloudflareImageConfig(process.env);
  const isMockRun = services.isImageMockForced || config === null;
  const totalCost = jobs.length * FLOW_RUN_CREDIT_COST.generate;
  const charge = await services.chargeCredits({ amount: totalCost, isMockRun });
  if (!charge.isAllowed) {
    return refuseRun({ status: 429, error: "out_of_credits", message: charge.message });
  }
  const creditsCharged = isMockRun || charge.isUnlimited ? 0 : totalCost;

  const firstPrompt = jobs[0]?.prompt ?? "";
  const runRecord = {
    flowId,
    nodeId,
    resolvedPrompt: jobs.length > 1 ? `${firstPrompt}\n\n(First of ${jobs.length} images.)` : firstPrompt,
    modelId: isMockRun ? MOCK_IMAGE_MODEL_ID : CLOUDFLARE_IMAGE_MODEL_ID,
    isMockRun,
    creditCost: creditsCharged,
  };

  const results = await mapSettledWithLimit({
    items: jobs,
    limit: IMAGE_RUN_CONCURRENCY,
    work: async (job): Promise<FlowItem> => {
      let base64: string;
      let mimeType: string;
      if (isMockRun || config === null) {
        const mock = createMockImagePng({ prompt: `${job.prompt} ${job.label ?? ""}`, aspectRatio: "16:9" });
        base64 = mock.base64;
        mimeType = mock.mimeType;
      } else {
        let referenceImages: Blob[];
        try {
          referenceImages = await Promise.all(
            job.run.imageUrls.slice(0, MAX_REFERENCE_IMAGES).map((url) => prepareReferenceImage({ url })),
          );
        } catch {
          throw new ImageRunError("One of the wired images couldn't be read. Check its link and try again.");
        }
        const outcome = await generateCloudflareImage({
          config,
          form: buildCloudflareImageForm({ prompt: job.prompt, referenceImages }),
        }).catch(() => ({ isGenerated: false as const, message: "The image service couldn't be reached." }));
        if (!outcome.isGenerated) {
          throw new ImageRunError(outcome.message);
        }
        base64 = outcome.base64;
        mimeType = outcome.mimeType;
      }
      const basePrompt = job.run.texts.join("\n\n").trim();
      const alt = deriveImageAltFromPrompt(basePrompt);
      const stored = await services.storeImage({ base64, mimeType, prompt: basePrompt, alt });
      if (!stored.isStored) {
        throw new ImageRunError("The image was made but couldn't be saved. Try again.");
      }
      return job.label === undefined ? { value: stored.src } : { value: stored.src, label: job.label };
    },
  });

  const items = results.flatMap((result) => (result.isOk ? [result.value] : []));
  const failedCount = results.length - items.length;
  if (items.length === 0) {
    const firstFailure = results.find((result) => !result.isOk);
    const message =
      firstFailure !== undefined && !firstFailure.isOk && firstFailure.error instanceof ImageRunError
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
  return { isOk: true, items, failedCount, isMockRun, remaining: charge.remaining, creditsCharged };
}

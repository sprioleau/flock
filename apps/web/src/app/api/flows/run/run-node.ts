import { generateText, type LanguageModel } from "ai";
import type { ConvexHttpClient } from "convex/browser";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  dispatchFlowAction,
  findNode,
  FLOW_RUN_CREDIT_COST,
  resolveNodeRuns,
  type FlowCaller,
  type FlowGraph,
  type FlowItem,
} from "@flock/flows";
import { toBrandGenerationContext, type BrandKitContextInput } from "@/app/api/chat/brand-context";
import type { StoreImageOutcome } from "@/app/api/generate-image/generation";
import type { CreditCharge } from "@/lib/auth/credits";
import type { BrandGenerationContext } from "@/lib/brand-generation-context";
import { formatBrandNotesContextLine } from "@/lib/brand-notes";
import { formatBrandVoiceContextLine } from "@/lib/brand-voice";
import { joinRunLabels, mapSettledWithLimit } from "@/lib/flows/run-batch";
import { buildMockTextOutput, buildTextRunPrompt, parseListOutput } from "@/lib/flows/text-run-prompt";
import { runEditNode } from "./run-edit-node";
import { runImageNode } from "./run-image-node";

/*
  One press of Run on one node, apart from how the caller signed in.

  /api/flows/run (a person at the canvas, known by cookie) and the MCP
  run_flow tool (an agent, known by bearer token) both call runFlowNode.
  What differs between them is only WHO pays, whose brand applies and
  whose library keeps the images, so those arrive as FlowRunServices and
  everything else (the gate, the cost, the prompts, recordRun) is shared.
*/

export interface FlowBrand {
  voiceLine: string | null;
  generation: BrandGenerationContext;
}

export interface FlowTextModel {
  modelId: string;
  isMockRun: boolean;
  /*
    Null for a mock run, which writes deterministic copy instead.
  */
  model: LanguageModel | null;
}

export interface FlowRunServices {
  /*
    Writes run records. recordRun takes no identity, so any client works.
  */
  convex: ConvexHttpClient;
  chargeCredits(args: { amount: number; isMockRun: boolean }): Promise<CreditCharge>;
  readBrand(): Promise<FlowBrand | null>;
  storeImage(args: { base64: string; mimeType: string; prompt?: string; alt: string; name?: string }): Promise<StoreImageOutcome>;
  selectTextModel(): FlowTextModel;
  isImageMockForced: boolean;
}

export type FlowNodeRunResult =
  | {
      isOk: true;
      items: FlowItem[];
      failedCount: number;
      isMockRun: boolean;
      remaining: number | null;
      creditsCharged: number;
    }
  | { isOk: false; status: number; error: string; message: string };

export function toFlowBrand(kit: BrandKitContextInput & { toneOfVoice?: unknown }): FlowBrand {
  const generation = toBrandGenerationContext(kit);
  const voiceLine = formatBrandVoiceContextLine({
    brandName: kit.name,
    toneOfVoice: kit.toneOfVoice as Parameters<typeof formatBrandVoiceContextLine>[0]["toneOfVoice"],
  });
  const notesLine = formatBrandNotesContextLine({ brandName: generation.brandName, notes: generation.notes });
  const combined = [voiceLine, notesLine].filter((line): line is string => line !== null);
  return {
    voiceLine: combined.length === 0 ? null : combined.join("\n\n"),
    generation,
  };
}

export function refuseRun({ status, error, message }: { status: number; error: string; message: string }): FlowNodeRunResult {
  return { isOk: false, status, error, message };
}

const RUN_CONCURRENCY = 4;

export async function runFlowNode({
  flowId,
  graph,
  nodeId,
  caller,
  services,
}: {
  flowId: Id<"flows">;
  graph: FlowGraph;
  nodeId: string;
  caller: FlowCaller;
  services: FlowRunServices;
}): Promise<FlowNodeRunResult> {
  /*
    The same gate for everyone: runnable node, upstream output present, the
    16-run cap and approval for agents.
  */
  const gate = dispatchFlowAction({ graph, name: "runNode", input: { nodeId }, caller });
  if (!gate.isOk) {
    return refuseRun({ status: 409, error: gate.code, message: gate.message });
  }
  const node = findNode({ graph, nodeId });
  const plan = resolveNodeRuns({ graph, nodeId });
  if (node === undefined || !plan.isReady) {
    return refuseRun({ status: 409, error: "refused", message: "This node has nothing to run." });
  }
  if (node.kind === "generate") {
    return runImageNode({ services, context: { flowId, nodeId, runs: plan.runs, variations: node.data.variations ?? 1 } });
  }
  if (node.kind === "resize" || node.kind === "compose") {
    const base = { flowId, nodeId, runs: plan.runs };
    return runEditNode({
      services,
      context: node.kind === "resize" ? { ...base, kind: "resize", data: node.data } : { ...base, kind: "compose", data: node.data },
    });
  }
  if (node.kind !== "prompt") {
    return refuseRun({ status: 409, error: "refused", message: "This node has nothing to run." });
  }

  const brand = plan.runs.some((run) => run.hasBrand) ? await services.readBrand() : null;
  const brandVoiceLine = brand?.voiceLine ?? null;
  const listCount = node.data.listCount ?? 1;
  const prompts = plan.runs.map((run) =>
    buildTextRunPrompt({
      instruction: run.instruction,
      inputTexts: run.texts,
      brandVoiceLine: run.hasBrand ? brandVoiceLine : null,
      listCount,
    }),
  );

  const selection = services.selectTextModel();
  const totalCost = plan.runs.length * FLOW_RUN_CREDIT_COST.prompt;
  /*
    Charged BEFORE any model call (see convex/authCredits.ts for why there
    is no refund path). Mock runs are free.
  */
  const charge = await services.chargeCredits({ amount: totalCost, isMockRun: selection.isMockRun });
  if (!charge.isAllowed) {
    return refuseRun({ status: 429, error: "out_of_credits", message: charge.message });
  }
  const creditsCharged = selection.isMockRun || charge.isUnlimited ? 0 : totalCost;

  const firstPrompt = prompts[0] as { system: string; prompt: string };
  const runRecord = {
    flowId,
    nodeId,
    resolvedPrompt:
      `${firstPrompt.system}\n\n${firstPrompt.prompt}` +
      (prompts.length > 1 ? `\n\n(First of ${prompts.length} runs, one per combination.)` : ""),
    modelId: selection.modelId,
    isMockRun: selection.isMockRun,
    creditCost: creditsCharged,
  };

  const model = selection.model;
  const results = await mapSettledWithLimit({
    items: plan.runs,
    limit: RUN_CONCURRENCY,
    work: async (run, index): Promise<FlowItem[]> => {
      const { system, prompt } = prompts[index] as { system: string; prompt: string };
      const text =
        model === null
          ? buildMockTextOutput({ inputTexts: run.texts, instruction: run.instruction, listCount })
          : (await generateText({ model, system, prompt, maxOutputTokens: listCount > 1 ? 1200 : 800 })).text.trim();
      const values = listCount > 1 ? parseListOutput({ text, listCount }) : [text];
      /*
        List items keep only the label of the run that made them; the copy
        itself names each one further down the flow.
      */
      const label = joinRunLabels(run.labels);
      return values.map((value) => (label === undefined ? { value } : { value, label }));
    },
  });

  const items = results.flatMap((result) => (result.isOk ? result.value : []));
  const failedCount = results.filter((result) => !result.isOk).length;
  if (items.length === 0) {
    const firstError = results.find((result) => !result.isOk);
    const message =
      firstError !== undefined && !firstError.isOk && firstError.error instanceof Error
        ? firstError.error.message
        : "The model didn't answer.";
    await services.convex
      .mutation(api.flows.recordRun, { ...runRecord, status: "failed", errorMessage: message.slice(0, 500) })
      .catch(() => undefined);
    return refuseRun({ status: 502, error: "generation_failed", message: "The run didn't finish. Try again." });
  }
  await services.convex.mutation(api.flows.recordRun, {
    ...runRecord,
    status: "succeeded",
    outputItems: items,
    ...(failedCount === 0 ? {} : { errorMessage: `${failedCount} of ${plan.runs.length} runs didn't finish.` }),
  });
  return {
    isOk: true,
    items,
    failedCount,
    isMockRun: selection.isMockRun,
    remaining: charge.remaining,
    creditsCharged,
  };
}

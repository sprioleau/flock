"use client";

import { ArrowRightIcon, LoaderCircleIcon } from "lucide-react";
import { useMemo } from "react";
import {
  estimatePlanCost,
  FLOW_NODE_SPECS,
  FLOW_RECIPES,
  planRunAll,
  topologicalOrder,
  type FlowGraph,
  type FlowNodeKind,
} from "@flock/flows";
import { Button } from "@/components/ui/button";
import { NODE_ICONS, PORT_COLOR_VARIABLE } from "./FlowNodeCard";

/*
  Starter recipes on /flows: what each one makes, the steps it chains and
  what one full run costs, with Try to open a copy of it.
*/

type RecipeSummary = {
  id: string;
  title: string;
  description: string;
  howTo: string;
  steps: FlowNodeKind[];
  credits: number;
};

function summarizeRecipe({ graph }: { graph: FlowGraph }): Pick<RecipeSummary, "steps" | "credits"> {
  const order = topologicalOrder(graph);
  const kinds: FlowNodeKind[] = [];
  for (const nodeId of order) {
    const node = graph.nodes.find((candidate) => candidate.id === nodeId);
    if (node !== undefined && node.kind !== "note" && node.kind !== "group" && !kinds.includes(node.kind)) {
      kinds.push(node.kind);
    }
  }
  return { steps: kinds, credits: estimatePlanCost({ graph, plan: planRunAll(graph) }).totalCredits };
}

export function FlowRecipeGallery({
  onTry,
  pendingRecipeId,
  isDisabled,
}: {
  onTry: (recipeId: string) => void;
  pendingRecipeId: string | null;
  isDisabled: boolean;
}) {
  const recipes: RecipeSummary[] = useMemo(
    () =>
      FLOW_RECIPES.map((recipe) => ({
        id: recipe.id,
        title: recipe.title,
        description: recipe.description,
        howTo: recipe.howTo,
        ...summarizeRecipe({ graph: recipe.createGraph() }),
      })),
    [],
  );
  return (
    <section className="flow-recipes flex flex-col gap-3" aria-labelledby="flow-recipes-heading">
      <div className="flex flex-col gap-1">
        <h2 id="flow-recipes-heading" className="text-base font-semibold tracking-tight">
          Start from a recipe
        </h2>
        <p className="text-sm text-muted-foreground">Open a copy, swap in your brief or product and press Run flow.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {recipes.map((recipe) => (
          <li
            key={recipe.id}
            className="flex flex-col gap-3 rounded-xl border bg-card p-4"
            data-testid={`flow-recipe-${recipe.id}`}
          >
            <div className="flex items-center gap-1" aria-label={`Steps: ${recipe.steps.map((kind) => FLOW_NODE_SPECS[kind].label).join(", ")}`}>
              {recipe.steps.map((kind, index) => {
                const Icon = NODE_ICONS[kind];
                const type = FLOW_NODE_SPECS[kind].outputs[0]?.type ?? FLOW_NODE_SPECS[kind].inputs[0]?.type ?? "text";
                return (
                  <span key={kind} className="flex items-center gap-1">
                    {index > 0 && <span className="h-px w-2 bg-border" aria-hidden="true" />}
                    <span
                      className="flex size-7 items-center justify-center rounded-md border"
                      style={{ background: `color-mix(in oklch, ${PORT_COLOR_VARIABLE[type]} 12%, var(--card))` }}
                      title={FLOW_NODE_SPECS[kind].label}
                    >
                      <Icon
                        className="size-3.5"
                        style={{ color: PORT_COLOR_VARIABLE[type] }}
                        aria-hidden="true"
                      />
                    </span>
                  </span>
                );
              })}
            </div>
            <div className="flex flex-1 flex-col gap-1">
              <h3 className="text-sm font-medium">{recipe.title}</h3>
              <p className="text-sm text-muted-foreground">{recipe.description}</p>
              <p className="text-xs text-muted-foreground">{recipe.howTo}</p>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground tabular-nums">
                {recipe.credits === 0 ? "Free to run" : `About ${recipe.credits} credits a run`}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onTry(recipe.id)}
                disabled={isDisabled}
                aria-label={`Try ${recipe.title}`}
              >
                {pendingRecipeId === recipe.id ? <LoaderCircleIcon className="animate-spin" /> : null}
                Try
                {pendingRecipeId === recipe.id ? null : <ArrowRightIcon />}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

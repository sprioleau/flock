"use client";

import { PlayIcon } from "lucide-react";
import { findNode, FLOW_NODE_SPECS, type FlowGraph, type RunCostEstimate } from "@flock/flows";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/*
  The check before a run that fans out: every step that runs more than
  once, with its multiplication and credits, then the total. Nothing is
  spent until Run is pressed here.
*/
export function RunConfirmDialog({
  pending,
  graph,
  onCancel,
  onConfirm,
}: {
  pending: { plan: string[]; estimate: RunCostEstimate } | null;
  graph: FlowGraph;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const estimate = pending?.estimate;
  return (
    <Dialog
      open={pending !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onCancel();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Run {estimate?.totalRuns ?? 0} times for {estimate?.totalCredits ?? 0} credit
            {estimate?.totalCredits === 1 ? "" : "s"}?
          </DialogTitle>
          <DialogDescription>Lists and variables multiply. Here&rsquo;s what each step will do.</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col divide-y rounded-lg border text-sm" data-testid="flow-run-confirm-lines">
          {estimate?.lines.map((line) => {
            const node = findNode({ graph, nodeId: line.nodeId });
            const label = node === undefined ? "Step" : FLOW_NODE_SPECS[node.kind].label;
            const math = line.factors.length > 1 ? `${line.factors.join(" × ")} = ` : "";
            return (
              <li key={line.nodeId} className="flex items-baseline justify-between gap-3 px-3 py-2.5">
                <span className="font-medium">{label}</span>
                <span className="text-right tabular-nums text-muted-foreground">
                  {math}
                  {line.runs} run{line.runs === 1 ? "" : "s"} × {line.creditsPerRun} = {line.credits} credit
                  {line.credits === 1 ? "" : "s"}
                </span>
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={onConfirm} data-testid="flow-run-confirm">
            <PlayIcon />
            Run {estimate?.totalRuns ?? 0} · {estimate?.totalCredits ?? 0} credits
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

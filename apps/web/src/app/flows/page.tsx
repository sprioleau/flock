import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell/AppShell";
import { FlowsIndex } from "@/components/flows/FlowsIndex";

export const metadata: Metadata = {
  title: "Flows — Flock",
  description: "Node-graph pipelines that make on-brand images and copy for your emails.",
};

export default function FlowsPage() {
  return (
    <AppShell>
      <FlowsIndex />
    </AppShell>
  );
}

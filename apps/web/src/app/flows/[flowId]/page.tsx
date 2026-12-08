import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell/AppShell";
import { FlowEditor } from "@/components/flows/FlowEditor";

export const metadata: Metadata = {
  title: "Flow — Flock",
  description: "Wire text, images and your brand into on-brand email assets.",
};

export default async function FlowPage({ params }: PageProps<"/flows/[flowId]">) {
  const { flowId } = await params;
  return (
    <AppShell isOverlay>
      <FlowEditor flowKey={flowId} />
    </AppShell>
  );
}

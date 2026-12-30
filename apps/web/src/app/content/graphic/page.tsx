import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell/AppShell";
import { GraphicWorkspace } from "@/components/content/GraphicWorkspace";

export const metadata: Metadata = {
  title: "Graphic — Flock",
  description: "Lay out your product, headline and logo in one picture, or stack and tilt your own layers.",
};

function readOne(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

export default async function GraphicPage({ searchParams }: PageProps<"/content/graphic">) {
  const { edit, from, mode } = await searchParams;
  return (
    <AppShell isOverlay>
      <GraphicWorkspace editAssetId={readOne(edit)} fromAssetId={readOne(from)} isLayers={mode === "layers"} />
    </AppShell>
  );
}

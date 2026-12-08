"use client";

import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { describeThemeOverrides, getThemeOverrideIndicator } from "@/lib/brand-theme-link";
import { useEditorStore } from "@/lib/editor-store";

/*
  The sentence behind the Brand trigger's status dot: "Using “Midnight” with
  2 local changes. Pick the theme again to reset." Null when the active draft
  has no parent theme or no local overrides, which is when no dot shows.

  Same two layers ThemeOverrideDot reads (brand-kit-user-control.md §14.5a):
  globals from getCanvasBrandStatus, section backgrounds from the editor
  store. The toolbar used to mount that dot as a bare sibling of the trigger,
  where it floated with no visible label; the trigger now draws the dot
  itself and folds this sentence into its accessible name and tooltip.
*/
export function useThemeOverrideExplanation(): string | null {
  const documentId = useEditorStore((state) => state.documentId);
  const canvasId = useEditorStore((state) => state.canvasId);
  const status = useQuery(
    api.brandKits.getCanvasBrandStatus,
    canvasId !== null ? { canvasId } : "skip",
  );
  const hasSectionThemeOverrides = useEditorStore((state) =>
    Object.values(state.doc).some(
      (block) =>
        block.type === "section" &&
        (block.properties.innerBackgroundColor !== undefined ||
          block.properties.outerBackgroundColor !== undefined),
    ),
  );

  const draft = status?.drafts.find((entry) => entry.documentId === documentId) ?? null;
  const parentVariation = draft?.parentVariation ?? null;
  const { isVisible, overrideCount } = getThemeOverrideIndicator({
    parentVariationId: parentVariation?.id ?? null,
    overriddenGlobalKeys: draft?.overriddenGlobalKeys ?? [],
    hasSectionThemeOverrides,
  });
  if (documentId === null || !isVisible || parentVariation === null) {
    return null;
  }
  return describeThemeOverrides({ themeName: parentVariation.name, overrideCount });
}

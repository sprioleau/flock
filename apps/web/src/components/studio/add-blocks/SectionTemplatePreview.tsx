"use client";

import { useMemo } from "react";
import { ROOT_BLOCK_ID } from "@flock/email-sdk";
import { useEditorStore } from "@/lib/editor-store";
import { ReadOnlyEmailPreview } from "../history/ReadOnlyEmailPreview";
import type { PreviewImagePool } from "./preview-image-fill";
import { buildSectionTemplatePreviewDoc } from "./section-template-build";

/*
  A rendered miniature of one section-catalog template, styled with the
  ACTIVE draft's theme: the template is instantiated (default demo params)
  into a minimal one-section EmailDocument whose root carries the current
  document's globals, then rendered through the history feature's
  ReadOnlyEmailPreview (the same SDK block views + measured fit-zoom the
  sibling draft frames reuse). Click and drop insert this exact build
  (section-template-build), so the miniature is what lands in the draft.

  Images: given an `imagePool`, the template's sample images are swapped
  for the user's own (preview-image-fill) — the same fill the canvas hover
  ghost uses, so the thumbnail and the in-draft preview agree.

  Performance: the gallery mounts each preview only once its tile scrolls
  near the viewport (LazyMount), and the instantiated document is memoized
  per template + globals + image-pool reference (all three keep their
  identity across unrelated edits), so pointer traffic and store updates
  never rebuild or re-render a miniature.
*/

/*
  The builder lives in section-template-build so the click and drop inserts
  share it; re-exported for existing importers.
*/
export { buildSectionTemplatePreviewDoc };

export function SectionTemplatePreview({
  templateId,
  imagePool,
}: {
  templateId: string;
  imagePool?: PreviewImagePool;
}) {
  /*
    The globals object is only replaced when the theme/document settings
    change, so this selector (and the memo below) is stable across edits.
  */
  const globals = useEditorStore((state) => {
    const root = state.doc[ROOT_BLOCK_ID];
    return root !== undefined && root.type === "root" ? root.properties.globals : undefined;
  });
  const previewDoc = useMemo(
    () => buildSectionTemplatePreviewDoc({ templateId, globals, imagePool }),
    [templateId, globals, imagePool],
  );
  if (previewDoc === null) {
    return null;
  }
  return (
    <div data-testid={`section-template-preview-${templateId}`}>
      <ReadOnlyEmailPreview doc={previewDoc} />
    </div>
  );
}

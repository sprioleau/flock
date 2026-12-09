"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowUpRightIcon, BookmarkIcon, ChevronLeftIcon, LayoutGridIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  EMPTY_SECTION_ITEM,
  PALETTE_GROUPS,
  SECTION_GALLERY,
  type PaletteItem,
} from "./palette-items";
import { LazyMount } from "./LazyMount";
import { PaletteTile } from "./PaletteTile";
import type { PreviewImagePool } from "./preview-image-fill";
import { SavedSectionsManagerDialog } from "./SavedSectionsManagerDialog";
import { SectionTemplatePreview } from "./SectionTemplatePreview";
import {
  clearSectionHoverPreview,
  releaseSectionHoverPreview,
  requestSectionHoverPreview,
} from "./section-hover-preview-store";
import { useClickToAdd } from "./use-click-to-add";
import { usePreviewImagePool } from "./use-preview-image-pool";
import { useCanvasDragStore } from "../dnd/drag-drop-store";
import { PanelSectionHeading } from "@/components/studio/PanelSectionHeading";

/*
  The Blocks tab of the right rail: the full add-blocks palette — Content and
  Layout block tiles, then a three-entry Sections area (progressive
  disclosure): "Empty section", "Section gallery", and "Saved" (the
  session's saved reusable sections, managed in a modal). The gallery entry
  drills into a second view of the panel (back affordance up top) listing
  every catalog template by category — each tile draggable AND
  click-to-add, exactly like every other palette item. Every gallery tile
  shows a rendered miniature in the active draft's theme and the user's own
  images (SectionTemplatePreview), and hovering one previews it inside the
  draft on the canvas. THE single add-blocks surface — the old
  per-section ghost "+ Add block" menu is gone; only the doc-foot "Add
  section" pill remains on the canvas.
*/
export function AddBlocksPanel() {
  const addPaletteItem = useClickToAdd();
  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [isSavedSectionsOpen, setIsSavedSectionsOpen] = useState(false);

  if (isGalleryOpen) {
    return (
      <SectionGalleryView
        onBack={() => setIsGalleryOpen(false)}
        onAdd={addPaletteItem}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4 p-3" data-testid="add-blocks-panel">
      <p className="px-1 text-xs leading-relaxed text-muted-foreground">
        Drag a block onto the draft, or click to add it at the selection.
      </p>
      {PALETTE_GROUPS.map((group) => (
        <section key={group.label} className="flex flex-col gap-1.5">
          <PanelSectionHeading className="px-1">{group.label}</PanelSectionHeading>
          <div className="grid grid-cols-2 gap-1.5">
            {group.items.map((item) => (
              <PaletteTile key={item.id} item={item} onAdd={addPaletteItem} />
            ))}
          </div>
        </section>
      ))}
      <section className="flex flex-col gap-1.5" data-testid="sections-area">
        <PanelSectionHeading className="px-1">Sections</PanelSectionHeading>
        <div className="grid grid-cols-2 gap-1.5">
          <PaletteTile item={EMPTY_SECTION_ITEM} onAdd={addPaletteItem} />
          <button
            type="button"
            onClick={() => setIsGalleryOpen(true)}
            title="Browse ready-made sections by category."
            className={cn(
              /*
                min-height matches PaletteTile so the Sections row stays even.
              */
              "relative flex min-h-[3.75rem] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border bg-background p-3 text-center transition-colors",
              "hover:border-ring/60 hover:bg-muted/60",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            )}
            data-testid="open-section-gallery"
          >
            <LayoutGridIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="line-clamp-1 max-w-full text-xs font-medium leading-tight text-foreground">
              Section gallery
            </span>
            {/*
              Corner arrow (owner ask): reads as "takes you elsewhere in the
              app", not a plain disclosure — tucked in the top-right corner,
              clear of the centered icon+label even at narrow rail widths.
            */}
            <ArrowUpRightIcon
              className="absolute top-1 right-1 size-3 text-muted-foreground/70"
              aria-hidden
            />
          </button>
          {/*
            Saved sections live behind a card like the gallery (owner ask):
            same tile styling + corner arrow (reveals more UI, not
            draggable). Opens the saved-sections manager modal.
          */}
          <button
            type="button"
            onClick={() => setIsSavedSectionsOpen(true)}
            title="Reuse sections you saved from any draft."
            className={cn(
              /*
                min-height matches PaletteTile so the Sections row stays even.
              */
              "relative flex min-h-[3.75rem] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border bg-background p-3 text-center transition-colors",
              "hover:border-ring/60 hover:bg-muted/60",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            )}
            data-testid="open-saved-sections-manager"
          >
            <BookmarkIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="line-clamp-1 max-w-full text-xs font-medium leading-tight text-foreground">
              Saved
            </span>
            <ArrowUpRightIcon
              className="absolute top-1 right-1 size-3 text-muted-foreground/70"
              aria-hidden
            />
          </button>
        </div>
        <SavedSectionsManagerDialog
          isOpen={isSavedSectionsOpen}
          onOpenChange={setIsSavedSectionsOpen}
        />
      </section>
    </div>
  );
}

/*
  The drilled-in gallery: back affordance, then the catalog templates grouped
  by category, each tile's body a rendered miniature in the draft's own
  theme, filled with the user's own images (preview-image-fill). Miniatures
  mount lazily as their tiles scroll near view.

  Hovering or keyboard-focusing a tile shows that section inside the draft
  on the canvas, at the spot a click would add it (the canvas renders the
  ghost; this view only reports which tile is in play). The ghost clears on
  leave/blur, on click, when a drag starts, and when the gallery closes.
*/
function SectionGalleryView({
  onBack,
  onAdd,
}: {
  onBack: () => void;
  onAdd: (item: PaletteItem) => void;
}) {
  /*
    One pool for every tile, so its identity (and each tile's memoized
    preview document) holds across unrelated edits.
  */
  const imagePool = usePreviewImagePool();

  useEffect(() => {
    const unsubscribe = useCanvasDragStore.subscribe((state) => {
      if (state.dragSource !== null) {
        clearSectionHoverPreview();
      }
    });
    return () => {
      unsubscribe();
      clearSectionHoverPreview();
    };
  }, []);

  const addAndClearPreview = useCallback(
    (item: PaletteItem) => {
      clearSectionHoverPreview();
      onAdd(item);
    },
    [onAdd],
  );

  return (
    <div className="flex flex-col gap-3 p-3" data-testid="section-gallery">
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onBack}
          aria-label="Back to all blocks"
          data-testid="section-gallery-back"
        >
          <ChevronLeftIcon />
        </Button>
        <h3 className="text-sm font-semibold">Section gallery</h3>
      </div>
      <p className="px-1 text-xs leading-relaxed text-muted-foreground">
        Shown in your email&apos;s style. Point at one to preview it in your draft.
      </p>
      {SECTION_GALLERY.map((category) => (
        <div key={category.id} className="flex flex-col gap-1.5">
          <PanelSectionHeading as="h4" className="px-1">
            {category.label}
          </PanelSectionHeading>
          <div className="grid grid-cols-1 gap-1.5">
            {category.items.map((item) => (
              <GalleryPreviewTile
                key={item.id}
                item={item}
                imagePool={imagePool}
                onAdd={addAndClearPreview}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/*
  One gallery tile: the standard PaletteTile (drag source + click-to-add)
  with the rendered miniature as its body, inside a wrapper that reports
  hover and keyboard focus for the canvas ghost. The wrapper only listens —
  the tile's own drag listeners and click handling stay untouched.
*/
function GalleryPreviewTile({
  item,
  imagePool,
  onAdd,
}: {
  item: PaletteItem;
  imagePool: PreviewImagePool;
  onAdd: (item: PaletteItem) => void;
}) {
  if (item.kind !== "section-template") {
    return <PaletteTile item={item} onAdd={onAdd} />;
  }
  const { templateId } = item;
  function showPreview(): void {
    if (useCanvasDragStore.getState().dragSource !== null) {
      return;
    }
    requestSectionHoverPreview(templateId);
  }
  return (
    <div
      className="flex min-w-0 flex-col"
      onPointerEnter={showPreview}
      onPointerLeave={releaseSectionHoverPreview}
      onFocus={showPreview}
      onBlur={releaseSectionHoverPreview}
    >
      <PaletteTile
        item={item}
        onAdd={onAdd}
        previewBody={
          <LazyMount placeholderClassName="aspect-[16/7] w-full rounded-md border bg-muted/40">
            <SectionTemplatePreview templateId={templateId} imagePool={imagePool} />
          </LazyMount>
        }
      />
    </div>
  );
}

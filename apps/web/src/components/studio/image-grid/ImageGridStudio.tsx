"use client";

import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { resolveSurfaceBackgroundColor, ROOT_BLOCK_ID } from "@flock/email-sdk";
import { api } from "@convex/_generated/api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useEditorStore } from "@/lib/editor-store";
import { isGridImageAssetName, type GridImage } from "@/lib/image-grid/grid-model";
import { isRealImageSrc } from "../property-panel/GenerateImageField";
import { useToolbarSurfaceOpenRequest } from "@/lib/ui-surfaces";
import { coverCrop, getGridAspectRatio } from "@/lib/image-grid/grid-geometry";
import { buildGridSectionOp, measureGridCells, resolveGridInsertIndex, type GridBlockCell } from "@/lib/image-grid/grid-blocks";
import { useUploadImageAsset } from "../library/use-upload-image-asset";
import { useResolvedGlobals } from "../property-panel/usePanelDispatch";
import {
  createInitialGridState,
  GRID_EMAIL_WIDTH,
  GridStudioView,
  GRID_STUDIO_DIALOG_CLASS,
  GRID_STUDIO_HEADER_CLASS,
  type GridExportTarget,
  type GridStudioAsset,
  type GridStudioState,
} from "./GridStudioView";

/*
  The image grid studio: a workspace dialog for laying photos out in a grid
  (Brand menu › Image grid, or "Make a grid" in the Asset Library).

  Export has two ends, from the same grid:

  - Add to email: one section of live rows, columns and image blocks,
    each photo cropped to its cell through the crop tool's own route, so it
    renders as tables in every client and every photo keeps its own alt
    text and link (grid-blocks.ts).
  - Save as image: one PNG drawn on the server, transparent where the
    lines are, saved to the library (api/library/image-grid).
*/

const MAX_DRAFT_COLORS = 5;

/*
  The colors this draft is made of, for the preview and line swatches: the
  content background first, then section backgrounds and the canvas.
*/
function useDraftColors(): string[] {
  const doc = useEditorStore((state) => state.doc);
  const globals = useResolvedGlobals();
  return useMemo(() => {
    const root = doc[ROOT_BLOCK_ID];
    const rootGlobals = root?.type === "root" ? root.properties.globals : undefined;
    const colors: string[] = [globals.contentBackgroundColor];
    for (const sectionId of doc[ROOT_BLOCK_ID]?.childrenIds ?? []) {
      const section = doc[sectionId];
      const color =
        section?.type === "section"
          ? (section.properties.innerBackgroundColor ??
            resolveSurfaceBackgroundColor({ globals: rootGlobals, surface: section.properties.surface }))
          : undefined;
      if (typeof color === "string") {
        colors.push(color);
      }
    }
    colors.push(globals.emailBackgroundColor);
    const seen = new Set<string>();
    return colors
      .filter((color) => /^#[0-9a-f]{3,8}$/i.test(color))
      .filter((color) => {
        const key = color.toLowerCase();
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      })
      .slice(0, MAX_DRAFT_COLORS);
  }, [doc, globals.contentBackgroundColor, globals.emailBackgroundColor]);
}

function loadNaturalSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error(`Could not load ${url}`));
    image.src = url;
  });
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as ({ isOk: boolean; message?: string } & T) | null;
  if (payload?.isOk !== true) {
    throw new Error(payload?.message ?? "Please try again.");
  }
  return payload;
}

export function ImageGridStudio() {
  const [isOpen, setIsOpen] = useState(false);
  const [openCount, setOpenCount] = useState(0);
  const [exportingTarget, setExportingTarget] = useState<GridExportTarget | null>(null);
  const sessionId = useEditorStore((state) => state.authorId);
  const dispatch = useEditorStore((state) => state.dispatch);
  const endCoalescing = useEditorStore((state) => state.endCoalescing);
  const draftColors = useDraftColors();
  const { uploadImageAsset, isUploading } = useUploadImageAsset();
  const libraryAssets = useQuery(api.assets.listForSession, sessionId === null || !isOpen ? "skip" : { sessionId });

  /*
    Opened from an image block's panel, the grid starts with that photo.
  */
  const [seedImage, setSeedImage] = useState<GridImage | null>(null);

  useToolbarSurfaceOpenRequest("image-grid", () => {
    const { doc, selectedBlockId } = useEditorStore.getState();
    const block = selectedBlockId === null ? undefined : doc[selectedBlockId];
    setSeedImage(
      block?.type === "image" && isRealImageSrc(block.properties.src)
        ? { url: block.properties.src, alt: block.properties.alt ?? "" }
        : null,
    );
    setOpenCount((count) => count + 1);
    setIsOpen(true);
  });

  /*
    Logos and social cards are brand furniture, not photos for a grid.
  */
  const assets: GridStudioAsset[] = useMemo(
    () =>
      (libraryAssets ?? [])
        .filter((asset) => asset.kind !== "logo" && asset.kind !== "social-card")
        .map((asset) => ({ id: asset._id, url: asset.url, name: asset.name, alt: asset.alt ?? "" })),
    [libraryAssets],
  );

  async function exportAsImage(state: GridStudioState) {
    const height = Math.round(GRID_EMAIL_WIDTH / getGridAspectRatio(state.aspect));
    await postJson<{ url: string }>("/api/library/image-grid", {
      sessionId,
      grid: state.grid,
      style: state.style,
      width: GRID_EMAIL_WIDTH,
      height,
    });
    toast.success("Grid saved to your library");
  }

  async function exportAsBlocks(state: GridStudioState) {
    const height = Math.round(GRID_EMAIL_WIDTH / getGridAspectRatio(state.aspect));
    const sizes = measureGridCells({ grid: state.grid, style: state.style, width: GRID_EMAIL_WIDTH, height });
    const cells: GridBlockCell[] = await Promise.all(
      sizes.map(async (size) => {
        const image = state.grid.tracks[size.trackIndex]!.cells[size.cellIndex]!.image!;
        const natural = await loadNaturalSize(image.url);
        const crop = coverCrop({ source: natural, target: size, focalPoint: image.focalPoint });
        const { url } = await postJson<{ url: string }>("/api/library/crop-image", { sessionId, url: image.url, crop });
        return {
          trackIndex: size.trackIndex,
          cellIndex: size.cellIndex,
          src: url,
          alt: image.alt,
          crop: { originalSrc: image.url, croppedSrc: url, ...crop },
        };
      }),
    );
    const { doc, selectedBlockId } = useEditorStore.getState();
    const op = buildGridSectionOp({
      doc,
      grid: state.grid,
      style: state.style,
      cells,
      index: resolveGridInsertIndex(doc, selectedBlockId),
      width: GRID_EMAIL_WIDTH,
    });
    dispatch(op);
    endCoalescing();
    toast.success("Grid added to your email");
    setIsOpen(false);
  }

  async function handleExport(target: GridExportTarget, state: GridStudioState) {
    if (sessionId === null) {
      return;
    }
    const isMissingPhotos = state.grid.tracks.some((track) => track.cells.some((cell) => cell.image === null));
    if (target === "blocks" && isMissingPhotos) {
      toast.error("Fill every cell first", { description: "Each cell in the email needs a photo." });
      return;
    }
    setExportingTarget(target);
    try {
      if (target === "image") {
        await exportAsImage(state);
      } else {
        await exportAsBlocks(state);
      }
    } catch (error) {
      toast.error(target === "image" ? "Couldn't save the grid" : "Couldn't add the grid", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setExportingTarget(null);
    }
  }

  const isReady = libraryAssets !== undefined;

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent
        size="workspace"
        className={GRID_STUDIO_DIALOG_CLASS}
        data-testid="image-grid-dialog"
      >
        <DialogHeader className={GRID_STUDIO_HEADER_CLASS}>
          <DialogTitle>Image grid</DialogTitle>
          <DialogDescription className="sr-only">
            Arrange photos in a grid, then add it to the email or save it as one image.
          </DialogDescription>
        </DialogHeader>
        {isReady ? (
          <GridStudioView
            key={openCount}
            initialState={createInitialGridState(
              [
                ...(seedImage === null ? [] : [seedImage]),
                ...assets
                  .filter((asset) => asset.url !== seedImage?.url && !isGridImageAssetName(asset.name))
                  .map((asset) => ({ url: asset.url, alt: asset.alt || asset.name, assetId: asset.id })),
              ].slice(0, 4),
            )}
            assets={assets}
            draftColors={draftColors}
            isUploading={isUploading}
            exportingTarget={exportingTarget}
            onUploadFiles={(files) => {
              void Promise.all(files.map((file) => uploadImageAsset(file))).catch(() =>
                toast.error("Couldn't upload that image", { description: "Please try again." }),
              );
            }}
            onExport={(target, state) => void handleExport(target, state)}
          />
        ) : (
          <GridStudioView
            key="loading"
            initialState={createInitialGridState([])}
            assets={[]}
            isLoadingAssets
            draftColors={draftColors}
            onExport={() => {}}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

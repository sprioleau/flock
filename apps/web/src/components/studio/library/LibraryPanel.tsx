"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  CheckIcon,
  ImagesIcon,
  LayoutDashboardIcon,
  LinkIcon,
  Loader2,
  PencilIcon,
  Trash2Icon,
  Upload,
  WandSparklesIcon,
} from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RenameSavedCheck } from "@/components/rename/RenameSavedCheck";
import { useOptimisticRename } from "@/components/rename/use-optimistic-rename";
import { EmptyState, LoadingState } from "@/components/ui/async-state";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { toast } from "@/components/ui/toast";
import { UnderlineTab } from "@/components/ui/underline-tab";
import { importImageFromUrl as importImageFromUrlRequest } from "@/lib/import-image-from-url";
import { cn } from "@/lib/utils";
import { takePendingImage } from "@/components/content/pending-image-insert";
import { useEditorStore } from "@/lib/editor-store";
import { requestToolbarSurfaceOpen, useUiSurfaceOpenRequest } from "@/lib/ui-surfaces";
import { scrollBlockIntoView, keepBlockInViewWhileLoading } from "../add-blocks/scroll-block-into-view";
import { formatRelativeTime } from "../history/history-grouping";
import { buildImageSectionPlan, buildLibraryInsertPlan } from "./library-insert";
import {
  buildAssetDeleteRefusalMessage,
  findAssetIdByUrl,
  resolveAssetRenameCommit,
  shouldOfferViewUploaded,
  type AssetDeleteRefusal,
} from "./library-management";
import { useUploadImageAsset } from "./use-upload-image-asset";
import { ProductShotDialog } from "./ProductShotDialog";
import { useActiveBrandKit } from "../brand-kit/useActiveBrandKit";
import { TransparentImagePreview } from "@/components/ui/transparent-image-preview";
import { readArtDirectionStyleId } from "@/lib/product-shot/art-direction-doc";
import { DEFAULT_PRODUCT_SHOT_STYLE_ID } from "@/lib/product-shot/presets";

/*
  Content Studio Stage S — the session's asset library (proposal §8; the
  USER-FACING name is "Asset Library", "Library" as the compact button
  label — "Content Studio" is the internal stage name and never appears in
  UI): a header "Library" button beside the Brand kit trigger (both are
  USER-level surfaces, not draft-level) opening the standard centered modal. Every
  image the session uploads, generates, or confirms from a brand kit lands
  here automatically at upload time (assets.register — the one seam), so
  "the image I uploaded yesterday" is one click away in any canvas.

  Stage S scope: reactive grid (thumbnail, name, kind chip, relative time),
  kind filter chips, and insert-into-draft — a src swap on the selected image
  block, else a new image block per the add-blocks placement rules (see
  library-insert.ts).

  Stage M adds LIBRARY MANAGEMENT, so a library can be corrected rather than
  only appended to: inline rename on the card (no confirmation — it touches
  nothing but a string, and a wrong name is fixed by renaming again) and
  delete behind the app's standard destructive-confirm dialog (the
  DraftSelector "Delete this draft?" precedent: title asks the question,
  description names the thing and says it can't be undone, footer is
  Cancel + a destructive button). Delete is REFUSED by the server while any
  draft still renders the image; the same dialog then shows which drafts, so
  the refusal is actionable — see convex/assets.ts `remove` for the whole
  deletion argument.
*/

type LibraryAsset = Doc<"assets">;

/*
  One library list with the renamed image's new name; every other image is
  returned untouched. Feeds the Convex optimistic update, so the card, the
  selection summary and any other open library show the name at once.
*/
export function renameAssetInList<Asset extends { _id: string; name: string }>(
  assets: readonly Asset[],
  rename: { assetId: string; name: string },
): Asset[] {
  return assets.map((asset) => (asset._id === rename.assetId ? { ...asset, name: rename.name } : asset));
}
type AssetKind = LibraryAsset["kind"];
type KindFilter = "all" | AssetKind;

const KIND_LABELS: Record<AssetKind, string> = {
  uploaded: "Uploaded",
  generated: "Generated",
  logo: "Logo",
  "social-card": "Social card",
  scraped: "Scraped",
};

const FILTER_CHIPS: readonly { value: KindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "uploaded", label: "Uploaded" },
  { value: "generated", label: "Generated" },
  { value: "logo", label: "Logos" },
  { value: "social-card", label: "Social cards" },
  { value: "scraped", label: "Scraped" },
];

/*
  "84 KB" / "1.2 MB" — compact size for the selection summary.
*/
function formatFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  }
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function LibraryPanel({
  isTriggerHidden = false,
}: {
  /*
    The studio header opens this from its Brand menu (requestUiSurfaceOpen)
    instead of showing its own button.
  */
  isTriggerHidden?: boolean;
} = {}) {
  const sessionId = useEditorStore((state) => state.authorId);
  const isImageBlockSelected = useEditorStore(
    (state) =>
      state.selectedBlockId !== null && state.doc[state.selectedBlockId]?.type === "image",
  );

  const documentId = useEditorStore((state) => state.documentId);
  const { brandKit } = useActiveBrandKit();
  /*
    The library image being turned into a product shot; null closes it.
  */
  const [productShotAsset, setProductShotAsset] = useState<LibraryAsset | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  /*
    The newest upload or URL import, for the "View in Uploaded" call to
    action, and the one waiting to be highlighted once its row arrives.
  */
  const [lastUploadedUrl, setLastUploadedUrl] = useState<string | null>(null);
  const [highlightUrl, setHighlightUrl] = useState<string | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<Id<"assets"> | null>(null);
  const { isUploading, uploadImageAsset } = useUploadImageAsset();
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [isImportPopoverOpen, setIsImportPopoverOpen] = useState(false);
  const [importUrlDraft, setImportUrlDraft] = useState("");
  const [isImporting, setIsImporting] = useState(false);

  const renameAsset = useMutation(api.assets.rename).withOptimisticUpdate((localStore, args) => {
    const name = args.name.trim();
    /*
      A cleared name asks the server to reseed the default, which only the
      server knows, so there is nothing to show early.
    */
    if (name.length === 0) {
      return;
    }
    for (const { args: queryArgs, value } of localStore.getAllQueries(api.assets.listForSession)) {
      if (value === undefined) {
        continue;
      }
      localStore.setQuery(
        api.assets.listForSession,
        queryArgs,
        renameAssetInList(value, { assetId: args.assetId, name }),
      );
    }
  });
  const removeAsset = useMutation(api.assets.remove);
  const [renamingAssetId, setRenamingAssetId] = useState<Id<"assets"> | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  /*
    The asset the confirm dialog is asking about; null closes it.
  */
  const [assetPendingDelete, setAssetPendingDelete] = useState<LibraryAsset | null>(null);
  const [isDeletePending, setIsDeletePending] = useState(false);
  /*
    Set when the server refused: the dialog switches from "are you sure?" to
    "here's why nothing happened", and the destructive button goes away.
  */
  const [deleteRefusalMessage, setDeleteRefusalMessage] = useState<string | null>(null);

  /*
    Reactive: an upload/generation/confirm in any tab appears here live.
  */
  const assets = useQuery(
    api.assets.listForSession,
    sessionId === null ? "skip" : { sessionId },
  );
  const isLoading = sessionId === null || assets === undefined;
  const visibleAssets = (assets ?? []).filter(
    (asset) => kindFilter === "all" || asset.kind === kindFilter,
  );
  const selectedAsset = visibleAssets.find((asset) => asset._id === selectedAssetId) ?? null;

  /*
    "View in Uploaded" switches tabs before Convex may have delivered the new
    row, so the highlight waits for it, then selects and reveals the card.
  */
  const highlightAssetId = findAssetIdByUrl(assets ?? [], highlightUrl);
  const [revealAssetId, setRevealAssetId] = useState<Id<"assets"> | null>(null);
  if (highlightAssetId !== null) {
    setRevealAssetId(highlightAssetId);
    setSelectedAssetId(highlightAssetId);
    setHighlightUrl(null);
  }
  useEffect(() => {
    if (revealAssetId === null) {
      return;
    }
    document
      .querySelector(`[data-testid="library-asset-${revealAssetId}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [revealAssetId]);

  /*
    The library stays on the tab the person is on. When that tab cannot show
    the new image, a call to action offers to go to it.
  */
  function noteUploaded(url: string): void {
    setLastUploadedUrl(shouldOfferViewUploaded(kindFilter) ? url : null);
  }

  function viewLastUploaded(): void {
    setKindFilter("uploaded");
    setHighlightUrl(lastUploadedUrl);
    setLastUploadedUrl(null);
  }

  const handleOpenChange = (nextIsOpen: boolean): void => {
    setIsOpen(nextIsOpen);
    if (nextIsOpen) {
      setKindFilter("all");
      setSelectedAssetId(null);
      setLastUploadedUrl(null);
      setHighlightUrl(null);
      setIsImportPopoverOpen(false);
      setImportUrlDraft("");
      setRenamingAssetId(null);
    }
  };

  /*
    Agent-parity: the chat's openPanel("library") command opens this dialog
    through the same reset-on-open path as a human click.
  */
  useUiSurfaceOpenRequest("library", () => handleOpenChange(true));

  const isDocumentReady = useEditorStore((state) => state.isDocumentReady);
  /*
    "Use in email" in the Content Studio leaves an image for the draft it
    opens. It goes in once that draft is live, as one undoable step.
  */
  useEffect(() => {
    if (documentId === null || !isDocumentReady) {
      return;
    }
    const pending = takePendingImage();
    if (pending === null) {
      return;
    }
    const editorStore = useEditorStore.getState();
    const plan = buildImageSectionPlan({ doc: editorStore.doc, asset: pending });
    if (plan === null || !editorStore.dispatch(plan.op).isOk) {
      toast.error("Couldn't add that image", { description: "It's still in your library." });
      return;
    }
    if (plan.targetBlockId !== null) {
      editorStore.selectBlock(plan.targetBlockId);
      keepBlockInViewWhileLoading({ blockId: plan.targetBlockId, documentId });
    }
    toast.success("Image added to your email");
  }, [documentId, isDocumentReady]);

  const insertAsset = (asset: LibraryAsset): void => {
    const editorStore = useEditorStore.getState();
    const plan = buildLibraryInsertPlan({
      doc: editorStore.doc,
      selectedBlockId: editorStore.selectedBlockId,
      asset: { url: asset.url, name: asset.name, alt: asset.alt },
    });
    if (plan === null) {
      return;
    }
    const result = editorStore.dispatch(plan.op);
    if (!result.isOk) {
      return;
    }
    if (plan.targetBlockId !== null) {
      editorStore.selectBlock(plan.targetBlockId);
      scrollBlockIntoView(plan.targetBlockId);
    }
    /*
      Close so the draft (and the fresh image) is immediately visible.
    */
    setIsOpen(false);
  };

  const beginRename = (asset: LibraryAsset): void => {
    setRenamingAssetId(asset._id);
    setRenameDraft(asset.name);
  };

  function renameAssetById(assetId: Id<"assets">, name: string): Promise<unknown> {
    if (sessionId === null) {
      return Promise.reject(new Error("No session to rename the image in."));
    }
    return renameAsset({ sessionId, assetId, name });
  }

  const requestDelete = (asset: LibraryAsset): void => {
    setDeleteRefusalMessage(null);
    setAssetPendingDelete(asset);
  };

  /*
    The confirmed delete. An in-use refusal is a normal answer, not a failure:
    it keeps the dialog open and swaps in the "which drafts" sentence, because
    the user's next move is to go remove the image from those drafts. Only a
    thrown error (offline, not your asset) becomes a toast.
  */
  const confirmDelete = async (): Promise<void> => {
    if (assetPendingDelete === null || sessionId === null || isDeletePending) {
      return;
    }
    setIsDeletePending(true);
    try {
      const result = await removeAsset({ sessionId, assetId: assetPendingDelete._id });
      if (!result.isOk) {
        const refusal: AssetDeleteRefusal = result;
        setDeleteRefusalMessage(
          buildAssetDeleteRefusalMessage({ assetName: assetPendingDelete.name, refusal }),
        );
        return;
      }
      setSelectedAssetId((currentId) =>
        currentId === assetPendingDelete._id ? null : currentId,
      );
      setAssetPendingDelete(null);
      toast.success("Image deleted from your library");
    } catch {
      toast.error("Couldn't delete that image", {
        description: "Something went wrong — please try again.",
      });
    } finally {
      setIsDeletePending(false);
    }
  };

  /*
    Pure library add — the shared upload path registers the asset and
    Convex reactivity lands it in the grid. Deliberately NO block mutation:
    even in pick mode (image block selected) an upload only fills the
    library; inserting stays a separate, explicit click.
  */
  const uploadFilesToLibrary = async (files: readonly File[]): Promise<void> => {
    let uploadedCount = 0;
    let lastUrl: string | null = null;
    for (const file of files) {
      try {
        lastUrl = (await uploadImageAsset(file)).url;
        uploadedCount += 1;
      } catch (error) {
        toast.error(`Couldn't upload ${file.name}`, {
          description: error instanceof Error ? error.message : undefined,
        });
      }
    }
    if (uploadedCount === 0 || lastUrl === null) {
      return;
    }
    noteUploaded(lastUrl);
    toast.success(
      uploadedCount === 1
        ? "Image added to your library"
        : `${uploadedCount} images added to your library`,
    );
  };

  /*
    "From URL": the /api/library/import-image route fetches the external
    image SERVER-side (client fetch = CORS), rehosts the bytes into Convex
    storage, and registers the asset — the grid row's src is OUR durable
    Convex URL, never the external one. Reactivity lands it in the grid.
  */
  const importImageFromUrl = async (): Promise<void> => {
    if (importUrlDraft.trim() === "" || sessionId === null || isImporting) {
      return;
    }
    setIsImporting(true);
    try {
      const result = await importImageFromUrlRequest({ sessionId, url: importUrlDraft });
      if (!result.isOk) {
        toast.error("Couldn't import that image", { description: result.message });
        return;
      }
      noteUploaded(result.url);
      setImportUrlDraft("");
      setIsImportPopoverOpen(false);
      toast.success("Image imported to your library");
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={handleOpenChange}>
        {/*
          Tooltip + dialog trigger on ONE element (base-ui render composition)
          — below xl the trigger is icon-only, so hover carries the label.
        */}
        {!isTriggerHidden && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger
              render={
                <DialogTrigger
                  render={
                    <Button variant="outline" size="sm" className="gap-1.5" aria-label="Asset Library" />
                  }
                  data-testid="library-open-button"
                >
                  <ImagesIcon className="size-4" />
                  {/*
                    Narrow-width degradation: icon-only below xl, matching
                    Brand kit.
                  */}
                  <span className="hidden xl:inline">Library</span>
                </DialogTrigger>
              }
            />
            <TooltipContent side="bottom">Asset Library</TooltipContent>
          </Tooltip>
        </TooltipProvider>
        )}
        <DialogContent
          size="form"
          className="max-h-[min(88vh,48rem)] grid-rows-[auto_auto_minmax(0,1fr)_auto]"
          data-testid="library-panel"
        >
          {/*
            Header: the title, then one row with the description and the
            upload actions, so Upload image and From URL are there from every
            tab. The kind tabs below share one baseline, like the editor
            rail's Blocks and Properties.
          */}
          <DialogHeader>
            <DialogTitle>Asset Library</DialogTitle>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <DialogDescription>
                Every image you upload or generate, in one place.
              </DialogDescription>
              <input
                ref={uploadInputRef}
                type="file"
                accept="image/*"
                multiple
                aria-label="Choose image files to upload"
                tabIndex={-1}
                className="hidden"
                data-testid="library-upload-file-input"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  /*
                    Allow re-selecting the same file(s) later.
                  */
                  event.target.value = "";
                  if (files.length > 0) {
                    void uploadFilesToLibrary(files);
                  }
                }}
              />
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isUploading}
                  aria-label="Upload image to your library"
                  data-testid="library-upload-button"
                  onClick={() => uploadInputRef.current?.click()}
                >
                  {isUploading ? (
                    <Loader2 className="animate-spin" data-testid="library-upload-spinner" />
                  ) : (
                    <Upload />
                  )}
                  {isUploading ? "Uploading…" : "Upload image"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-expanded={isImportPopoverOpen}
                  aria-controls="library-import-url-row"
                  aria-label="Import image from a URL"
                  onClick={() => setIsImportPopoverOpen((isCurrentlyOpen) => !isCurrentlyOpen)}
                  data-testid="library-import-url-button"
                >
                  <LinkIcon />
                  From URL
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="library-make-grid-button"
                  onClick={() => {
                    handleOpenChange(false);
                    requestToolbarSurfaceOpen("image-grid");
                  }}
                >
                  <LayoutDashboardIcon />
                  Make a grid
                </Button>
              </div>
            </div>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <div
              className="flex h-10 items-stretch overflow-x-auto border-b"
              role="tablist"
              aria-label="Image kinds"
            >
              {FILTER_CHIPS.map((chip) => (
                <UnderlineTab
                  key={chip.value}
                  label={chip.label}
                  isActive={kindFilter === chip.value}
                  className="px-2"
                  onSelect={() => {
                    setKindFilter(chip.value);
                    setLastUploadedUrl(null);
                  }}
                  testId={`library-filter-${chip.value}`}
                />
              ))}
            </div>
            {lastUploadedUrl !== null ? (
              <div
                className="flex items-center justify-between gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3 text-sm"
                role="status"
                data-testid="library-upload-cta-row"
              >
                <span className="flex items-center gap-1.5">
                  <CheckIcon className="size-4 text-success" aria-hidden="true" />
                  Image uploaded
                </span>
                <Button
                  variant="soft"
                  size="sm"
                  onClick={viewLastUploaded}
                  data-testid="library-upload-cta"
                >
                  View in Uploaded
                </Button>
              </div>
            ) : null}
            {isImportPopoverOpen ? (
              <div
                id="library-import-url-row"
                className="flex flex-col gap-1.5 rounded-lg border bg-muted/40 p-3"
                data-testid="library-import-url-popover"
              >
                <Label htmlFor="library-import-url-input">Image URL</Label>
                <div className="flex gap-2">
                  <Input
                    id="library-import-url-input"
                    autoFocus
                    value={importUrlDraft}
                    placeholder="https://"
                    onChange={(event) => setImportUrlDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void importImageFromUrl();
                      }
                      if (event.key === "Escape") {
                        /*
                          Close just this row, not the whole library.
                        */
                        event.preventDefault();
                        event.stopPropagation();
                        setIsImportPopoverOpen(false);
                      }
                    }}
                  />
                  <Button
                    className="shrink-0"
                    disabled={isImporting || importUrlDraft.trim() === ""}
                    aria-label="Import this image into your library"
                    data-testid="library-import-url-submit"
                    onClick={() => void importImageFromUrl()}
                  >
                    {isImporting ? (
                      <Loader2 className="animate-spin" data-testid="library-import-spinner" />
                    ) : null}
                    {isImporting ? "Importing…" : "Import"}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  We copy the image into your library so it keeps working if the original link
                  goes away.
                </p>
              </div>
            ) : null}
          </div>

          {/*
            The scroll area bleeds 8px past the content edge and pads it back,
            so the selected and focus rings (which sit 4px outside each tile)
            are never clipped by the scroll container, first row and edge
            tiles included.
          */}
          <div className="-mx-2 min-h-32 overflow-y-auto p-2">
            {isLoading ? (
              <LoadingState label="Loading your library…" className="justify-center py-10" />
            ) : visibleAssets.length === 0 ? (
              <EmptyState
                icon={ImagesIcon}
                title={
                  kindFilter === "all"
                    ? "Nothing here yet"
                    : `No ${KIND_LABELS[kindFilter].toLowerCase()} images yet`
                }
                description={
                  kindFilter === "all"
                    ? "Images you upload or generate land in your library automatically."
                    : undefined
                }
                className="border-0"
              />
            ) : (
              <ul className="grid grid-cols-3 gap-3">
                {visibleAssets.map((asset) => (
                  <LibraryAssetCard
                    key={asset._id}
                    asset={asset}
                    isSelected={selectedAssetId === asset._id}
                    isRenaming={renamingAssetId === asset._id}
                    renameDraft={renameDraft}
                    onSelect={() => setSelectedAssetId(asset._id)}
                    onInsert={() => insertAsset(asset)}
                    onStartRename={() => beginRename(asset)}
                    onRenameDraftChange={setRenameDraft}
                    onFinishRename={() => setRenamingAssetId(null)}
                    rename={(name) => renameAssetById(asset._id, name)}
                    onCancelRename={() => setRenamingAssetId(null)}
                    onRequestDelete={() => requestDelete(asset)}
                    onMakeProductShot={() => setProductShotAsset(asset)}
                  />
                ))}
              </ul>
            )}
          </div>

          <DialogFooter
            leading={
              <p className="truncate" data-testid="library-selection-summary">
                {selectedAsset === null
                  ? "Select an image to insert it into your draft."
                  : [
                      selectedAsset.name,
                      selectedAsset.sizeBytes === undefined
                        ? null
                        : formatFileSize(selectedAsset.sizeBytes),
                      selectedAsset.mimeType?.split("/")[1]?.toUpperCase() ?? null,
                    ]
                      .filter((part) => part !== null)
                      .join(" · ")}
              </p>
            }
          >
            <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
            <Button
              disabled={selectedAsset === null}
              onClick={() => {
                if (selectedAsset !== null) {
                  insertAsset(selectedAsset);
                }
              }}
              data-testid="library-insert-button"
            >
              {isImageBlockSelected ? "Insert into selected image" : "Add to draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ProductShotDialog
        source={productShotAsset === null ? null : { url: productShotAsset.url, name: productShotAsset.name }}
        sessionId={sessionId}
        documentId={documentId}
        colors={brandKit.colors ?? []}
        defaultStyleId={readArtDirectionStyleId(brandKit.imageStyleDoc?.markdown) ?? DEFAULT_PRODUCT_SHOT_STYLE_ID}
        onOpenChange={(nextIsOpen) => {
          if (!nextIsOpen) {
            setProductShotAsset(null);
          }
        }}
        onCreated={(url) => {
          setProductShotAsset(null);
          toast.success("Product shot added to your library");
          if (kindFilter !== "all" && kindFilter !== "generated") {
            setKindFilter("all");
          }
          setHighlightUrl(url);
        }}
      />

      {/*
        The destructive confirm, a SIBLING dialog (BrandKitPanel's structure)
        rather than one nested inside the library's content — it stacks over
        the open library, and the library stays put underneath so the user
        lands back in the grid either way.
      */}
      <Dialog
        open={assetPendingDelete !== null}
        onOpenChange={(nextIsOpen) => {
          if (!nextIsOpen) {
            setAssetPendingDelete(null);
            setDeleteRefusalMessage(null);
          }
        }}
      >
        <DialogContent size="confirm" data-testid="library-delete-dialog">
          <DialogHeader>
            <DialogTitle>
              {deleteRefusalMessage === null ? "Delete this image?" : "This image is still in use"}
            </DialogTitle>
            <DialogDescription data-testid="library-delete-description">
              {deleteRefusalMessage ??
                `“${assetPendingDelete?.name ?? "This image"}” will be permanently deleted from your library and from storage. This can’t be undone.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              {deleteRefusalMessage === null ? "Cancel" : "Close"}
            </DialogClose>
            {deleteRefusalMessage === null ? (
              <Button
                variant="destructive"
                disabled={isDeletePending}
                onClick={() => void confirmDelete()}
                data-testid="library-delete-confirm"
              >
                {isDeletePending ? "Deleting…" : "Delete image"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/*
  One library asset as a card: thumbnail (the click target for select, double
  click to insert), rename + delete controls overlaid on the thumbnail's top
  corner, then the name line and the kind/age meta.

  The management controls are SIBLINGS of the select button, not children of
  it — nested buttons are invalid, and the rename input could not live inside
  a button at all. Same layout the saved-sections manager card uses for the
  same reason.
*/
function LibraryAssetCard({
  asset,
  isSelected,
  isRenaming,
  renameDraft,
  onSelect,
  onInsert,
  onStartRename,
  onRenameDraftChange,
  onFinishRename,
  rename,
  onCancelRename,
  onRequestDelete,
  onMakeProductShot,
}: {
  asset: LibraryAsset;
  isSelected: boolean;
  isRenaming: boolean;
  renameDraft: string;
  onSelect: () => void;
  onInsert: () => void;
  onStartRename: () => void;
  onRenameDraftChange: (draft: string) => void;
  onFinishRename: () => void;
  rename: (name: string) => Promise<unknown>;
  onCancelRename: () => void;
  onRequestDelete: () => void;
  onMakeProductShot: () => void;
}) {
  const { displayName, status: renameStatus, commit } = useOptimisticRename({
    name: asset.name,
    rename,
  });

  /*
    Rename commits on Enter and on blur, abandons on Escape, the same gesture
    the saved-sections manager teaches for the same card grid. The new name
    shows at once; a failed save puts the old one back with a toast.
  */
  function commitRename(): void {
    onFinishRename();
    const { shouldCommit, name } = resolveAssetRenameCommit({
      currentName: displayName,
      draftName: renameDraft,
    });
    if (!shouldCommit) {
      return;
    }
    if (name.length > 0) {
      commit(name);
      return;
    }
    /*
      A cleared field means "put the default name back" (see
      resolveAssetRenameCommit). Only the server knows that name, so it
      arrives with the list instead of showing early.
    */
    rename(name).catch(() => {
      toast.error("Couldn’t rename", { description: `It’s still called ${displayName}. Try again.` });
    });
  }

  const handleRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitRename();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onCancelRename();
    }
  };

  return (
    <li
      className={cn(
        /*
          Corners: the card rounds at 22px so its bottom corner reads as
          the same curve as the fully round kind pill tucked inside it.
          Focus is a solid 2px ring on a 2px gap that follows that radius;
          a selected card keeps its primary ring when focused.
        */
        "flex flex-col overflow-hidden rounded-3xl border transition-shadow has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-popover",
        isSelected &&
          "ring-2 ring-primary ring-offset-2 ring-offset-popover has-[:focus-visible]:ring-primary",
      )}
    >
      <div className="relative">
        <button
          type="button"
          onClick={onSelect}
          onDoubleClick={onInsert}
          aria-pressed={isSelected}
          aria-label={`${displayName} (${KIND_LABELS[asset.kind]})`}
          className="block w-full cursor-pointer outline-none transition-opacity hover:opacity-90"
          data-testid={`library-asset-${asset._id}`}
        >
          {asset.kind === "logo" ? (
            /*
              A logo is shown whole on the transparency checkerboard (cropping
              a wordmark to fill the card cuts it off, and a dark logo on a
              transparent background vanishes into a dark-mode card).
            */
            <TransparentImagePreview
              src={asset.url}
              alt=""
              className="flex aspect-video w-full p-4"
            />
          ) : (
            <>
              {/*
                Plain <img>: Convex storage serving URLs — next/image
                can't optimize them, and the file IS the thumbnail.
              */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={asset.url}
                alt=""
                loading="lazy"
                className="aspect-video w-full bg-muted object-cover"
              />
            </>
          )}
        </button>
        {/*
          8px in from the edges so the 22px corner never clips the buttons.
        */}
        <div className="absolute top-2 right-2 z-10 flex gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Make a product shot from ${displayName}`}
            title="Make product shot"
            className="bg-background/70 backdrop-blur-sm"
            onClick={onMakeProductShot}
            data-testid={`library-product-shot-${asset._id}`}
          >
            <WandSparklesIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Rename ${displayName}`}
            className="bg-background/70 backdrop-blur-sm"
            onClick={onStartRename}
          >
            <PencilIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Delete ${displayName}`}
            className="bg-background/70 text-destructive backdrop-blur-sm hover:text-destructive"
            onClick={onRequestDelete}
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 border-t p-1.5">
        {isRenaming ? (
          <div className="flex items-center gap-1">
            <Input
              autoFocus
              value={renameDraft}
              onChange={(event) => onRenameDraftChange(event.target.value)}
              onKeyDown={handleRenameKeyDown}
              onBlur={commitRename}
              aria-label="Image name"
              className="h-6 text-xs"
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Save name"
              /*
                onMouseDown so the click wins over the input's blur-commit.
              */
              onMouseDown={(event) => {
                event.preventDefault();
                commitRename();
              }}
            >
              <CheckIcon />
            </Button>
          </div>
        ) : (
          <span className="flex min-w-0 items-center gap-1">
            <span className="truncate text-xs font-medium" title={displayName}>
              {displayName}
            </span>
            <RenameSavedCheck status={renameStatus} />
          </span>
        )}
        <span className="flex items-center gap-1">
          <span className="shrink-0 rounded-full border bg-muted px-1.5 py-px text-xs font-medium text-muted-foreground">
            {KIND_LABELS[asset.kind]}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {formatRelativeTime(asset.createdAtMs)}
          </span>
        </span>
      </div>
    </li>
  );
}

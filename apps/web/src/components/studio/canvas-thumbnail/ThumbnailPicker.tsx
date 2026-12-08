"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { Tabs } from "@base-ui/react/tabs";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { resolveEmailTitle } from "@/components/dashboard/email-title";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { EmailCardThumbnail } from "@/lib/email-card-thumbnail";
import { cn } from "@/lib/utils";
import { DraftCropPicker, type DraftCropValue } from "./DraftCropPicker";
import { filterThumbnailAssets, LibraryThumbnailGrid } from "./LibraryThumbnailGrid";
import { ThumbnailCardPreview } from "./ThumbnailCardPreview";
import { useThumbnailOwner } from "./use-thumbnail-owner";

type PickerTab = "draft" | "library";

/*
  The draft tab's choice. isDefault marks the untouched fallback (the first
  draft from the top), which is saved as "no custom thumbnail" so the card
  keeps following whichever draft is first.
*/
interface DraftCropChoice {
  documentId: Id<"documents"> | null;
  offsetY: number;
  isDefault: boolean;
}

const DEFAULT_DRAFT_CROP: DraftCropChoice = { documentId: null, offsetY: 0, isDefault: true };

/*
  Choose the picture on this email's card in Your emails: a frame over one of
  the drafts, or an image from the library. Owner only; callers hide their
  entry points from everyone else.
*/
export function ThumbnailPicker({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        className="grid h-[min(88vh,52rem)] w-[min(96vw,72rem)] max-w-none grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-[72rem]"
        data-testid="thumbnail-picker"
      >
        {/*
          Mounted only while open, so every visit starts from what is saved.
        */}
        {isOpen ? <ThumbnailPickerBody onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ThumbnailPickerBody({ onClose }: { onClose: () => void }) {
  const { canvasId, sessionId } = useThumbnailOwner();
  const setCanvasThumbnail = useMutation(api.canvases.setCanvasThumbnail);
  const canvases = useQuery(
    api.canvases.listMyCanvases,
    sessionId === null ? "skip" : { sessionId },
  );
  const documents = useQuery(
    api.canvases.getCanvasThumbnailDocuments,
    canvasId === null || sessionId === null ? "skip" : { canvasId, sessionId },
  );
  const libraryAssets = useQuery(
    api.assets.listForSession,
    sessionId === null ? "skip" : { sessionId },
  );
  const entry = canvases?.find((canvas) => canvas.canvasId === canvasId);
  const savedThumbnail = entry?.thumbnail;
  const imageAssets =
    libraryAssets === undefined ? undefined : filterThumbnailAssets(libraryAssets);

  /*
    null means "not touched yet": the saved choice shows through until the
    person changes something, which also covers the saved data arriving a
    moment after the dialog opens.
  */
  const [tabChoice, setTabChoice] = useState<PickerTab | null>(null);
  const [draftChoice, setDraftChoice] = useState<DraftCropChoice | null>(null);
  const [assetChoice, setAssetChoice] = useState<Doc<"assets"> | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const tab: PickerTab = tabChoice ?? (savedThumbnail?.kind === "asset" ? "library" : "draft");
  const savedDraftCrop: DraftCropChoice =
    savedThumbnail?.kind === "draftCrop"
      ? {
          documentId: savedThumbnail.documentId,
          offsetY: savedThumbnail.offsetY,
          isDefault: false,
        }
      : DEFAULT_DRAFT_CROP;
  const draftCrop = draftChoice ?? savedDraftCrop;
  const savedAsset =
    savedThumbnail?.kind === "asset"
      ? (imageAssets?.find((asset) => asset.url === savedThumbnail.url) ?? null)
      : null;
  const selectedAsset = assetChoice ?? savedAsset;

  const firstDocumentId = documents?.[0]?.documentId ?? null;
  const cropDocumentId =
    draftCrop.documentId !== null &&
    documents?.some((document) => document.documentId === draftCrop.documentId) === true
      ? draftCrop.documentId
      : firstDocumentId;

  const previewThumbnail: EmailCardThumbnail | undefined =
    tab === "library"
      ? selectedAsset === null
        ? undefined
        : { kind: "asset", url: selectedAsset.url }
      : draftCrop.isDefault || cropDocumentId === null
        ? undefined
        : { kind: "draftCrop", documentId: cropDocumentId, offsetY: draftCrop.offsetY };

  const isDefaultStaged = tab === "draft" && draftCrop.isDefault;
  const isSaveDisabled =
    isSaving ||
    canvasId === null ||
    (tab === "library" && selectedAsset === null) ||
    (tab === "draft" && cropDocumentId === null);

  const title =
    entry === undefined
      ? "Untitled email"
      : resolveEmailTitle({
          title: entry.title,
          isTitleDerived: entry.isTitleDerived,
          createdAtMs: entry.createdAtMs,
          leadDocument: documents?.[0]?.doc ?? null,
        });

  function handleDraftCropChange(value: DraftCropValue): void {
    setErrorMessage(null);
    setDraftChoice({ documentId: value.documentId, offsetY: value.offsetY, isDefault: false });
  }

  function handleResetToDefault(): void {
    setErrorMessage(null);
    setTabChoice("draft");
    setDraftChoice(DEFAULT_DRAFT_CROP);
  }

  async function handleSave(): Promise<void> {
    if (canvasId === null || isSaveDisabled) {
      return;
    }
    const thumbnail =
      tab === "library"
        ? selectedAsset === null
          ? undefined
          : { kind: "asset" as const, assetId: selectedAsset._id }
        : draftCrop.isDefault || cropDocumentId === null
          ? undefined
          : { kind: "draftCrop" as const, documentId: cropDocumentId, offsetY: draftCrop.offsetY };
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const isSaved = await setCanvasThumbnail({
        canvasId,
        ...(sessionId === null ? {} : { sessionId }),
        ...(thumbnail === undefined ? {} : { thumbnail }),
      });
      if (isSaved) {
        onClose();
      } else {
        setErrorMessage("That picture is no longer available. Pick another one.");
      }
    } catch (error) {
      console.error("setCanvasThumbnail failed", error);
      setErrorMessage("The thumbnail didn’t save. Try again.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Set thumbnail</DialogTitle>
        <DialogDescription>
          Choose the picture on this email’s card in Your emails.
        </DialogDescription>
      </DialogHeader>

      <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_auto] gap-6">
        <Tabs.Root
          value={tab}
          onValueChange={(value) => {
            setErrorMessage(null);
            setTabChoice(value as PickerTab);
          }}
          className="flex min-h-0 flex-col gap-3"
        >
          <Tabs.List
            aria-label="Thumbnail source"
            className="flex w-fit items-center gap-1 rounded-lg bg-muted p-1"
          >
            <PickerTabButton value="draft">From a draft</PickerTabButton>
            <PickerTabButton value="library">From your library</PickerTabButton>
          </Tabs.List>
          <Tabs.Panel
            value="draft"
            className="flex min-h-0 flex-1 flex-col gap-2 outline-none"
          >
            <p className="text-xs text-muted-foreground">
              Drag the frame up or down, or onto another draft. Arrow keys work too.
            </p>
            <div className="min-h-0 flex-1 overflow-auto rounded-lg border bg-muted/40">
              {documents === undefined ? (
                <p className="p-6 text-sm text-muted-foreground">Loading your drafts…</p>
              ) : cropDocumentId === null ? (
                <p className="p-6 text-sm text-muted-foreground">This email has no drafts yet.</p>
              ) : (
                <DraftCropPicker
                  documents={documents}
                  value={{ documentId: cropDocumentId, offsetY: draftCrop.offsetY }}
                  onChange={handleDraftCropChange}
                />
              )}
            </div>
          </Tabs.Panel>
          <Tabs.Panel
            value="library"
            className="flex min-h-0 flex-1 flex-col gap-2 outline-none"
          >
            <p className="text-xs text-muted-foreground">
              The image fills the card and is trimmed to fit.
            </p>
            <div className="min-h-0 flex-1 overflow-auto rounded-lg border">
              <LibraryThumbnailGrid
                assets={imageAssets}
                selectedAssetId={selectedAsset?._id ?? null}
                onSelect={(asset) => {
                  setErrorMessage(null);
                  setAssetChoice(asset);
                }}
              />
            </div>
          </Tabs.Panel>
        </Tabs.Root>

        <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto" aria-label="Card preview">
          <p className="text-xs font-medium text-muted-foreground">Preview in Your emails</p>
          <ThumbnailCardPreview
            title={title}
            draftCount={entry?.draftCount ?? documents?.length ?? 0}
            documents={documents}
            thumbnail={previewThumbnail}
          />
          {isDefaultStaged ? (
            <p className="max-w-[315px] text-xs text-muted-foreground">
              Showing the default: the top of your first draft.
            </p>
          ) : null}
          {tab === "library" && selectedAsset === null ? (
            <p className="max-w-[315px] text-xs text-muted-foreground">
              Pick an image to see it on the card.
            </p>
          ) : null}
        </aside>
      </div>

      <DialogFooter className="items-center sm:justify-between">
        <Button
          variant="ghost"
          onClick={handleResetToDefault}
          disabled={isDefaultStaged || isSaving}
        >
          Reset to default
        </Button>
        <div className="flex flex-col-reverse items-center gap-2 sm:flex-row">
          {errorMessage !== null ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage}
            </p>
          ) : null}
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button onClick={() => void handleSave()} disabled={isSaveDisabled}>
            {isSaving ? "Saving…" : "Save"}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

function PickerTabButton({ value, children }: { value: PickerTab; children: React.ReactNode }) {
  return (
    <Tabs.Tab
      value={value}
      className={cn(
        "h-8 rounded-md px-3 text-sm font-medium text-muted-foreground outline-none transition-colors",
        "hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        "data-active:bg-background data-active:text-foreground data-active:shadow-sm",
      )}
    >
      {children}
    </Tabs.Tab>
  );
}

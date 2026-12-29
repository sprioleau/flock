"use client";

import { useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { ImagesIcon, LayersIcon, Loader2, MailIcon, PencilIcon, PlusIcon, ShapesIcon, Trash2Icon, UploadIcon } from "lucide-react";
import Link from "next/link";
import { useSessionId } from "@/components/flows/use-session-id";
import { formatRelativeTime } from "@/components/studio/history/history-grouping";
import { buildAssetDeleteRefusalMessage } from "@/components/studio/library/library-management";
import { useUploadImageAsset } from "@/components/studio/library/use-upload-image-asset";
import { EmptyState, LoadingState } from "@/components/ui/async-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { toast } from "@/components/ui/toast";
import { TransparentImagePreview } from "@/components/ui/transparent-image-preview";
import { UnderlineTab } from "@/components/ui/underline-tab";
import { CONTENT_PATH } from "@/lib/auth/config";
import { cn } from "@/lib/utils";
import { UseInEmailMenu } from "./UseInEmailMenu";

/*
  /content: everything a person can put in an email, and the place to make
  more of it. Graphics come first because they are the thing to make here;
  the rest is the same library the editor opens.
*/

type Asset = Doc<"assets">;
type Shelf = "all" | "graphics" | "photos" | "generated" | "brand";

const SHELVES: readonly { id: Shelf; label: string; isOn: (asset: Asset) => boolean }[] = [
  { id: "all", label: "All", isOn: () => true },
  { id: "graphics", label: "Graphics", isOn: (asset) => asset.graphicRecipe !== undefined },
  { id: "photos", label: "Uploads", isOn: (asset) => asset.kind === "uploaded" },
  { id: "generated", label: "Generated", isOn: (asset) => asset.kind === "generated" && asset.graphicRecipe === undefined },
  { id: "brand", label: "Brand", isOn: (asset) => asset.kind === "logo" || asset.kind === "social-card" || asset.kind === "scraped" },
];

const KIND_LABELS: Record<Asset["kind"], string> = {
  uploaded: "Upload",
  generated: "Generated",
  logo: "Logo",
  "social-card": "Social card",
  scraped: "From your site",
};

export function ContentStudio() {
  const sessionId = useSessionId();
  const assets = useQuery(api.assets.listForSession, sessionId === null ? "skip" : { sessionId });
  const [shelf, setShelf] = useState<Shelf>("all");
  const { isUploading, uploadImageAsset } = useUploadImageAsset({ sessionId });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [assetToDelete, setAssetToDelete] = useState<Asset | null>(null);
  const shown = (assets ?? []).filter(SHELVES.find(({ id }) => id === shelf)!.isOn);

  async function upload(files: File[]) {
    for (const file of files) {
      try {
        await uploadImageAsset(file);
      } catch (error) {
        toast.error(`Couldn't upload ${file.name}`, { description: error instanceof Error ? error.message : undefined });
      }
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Content Studio</h1>
          <p className="text-sm text-muted-foreground">Make graphics in your brand and keep every image your emails use.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            aria-label="Choose images to upload"
            tabIndex={-1}
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              void upload(files);
            }}
          />
          <Button variant="outline" disabled={sessionId === null || isUploading} onClick={() => fileInputRef.current?.click()}>
            {isUploading ? <Loader2 className="animate-spin" /> : <UploadIcon />}
            {isUploading ? "Uploading…" : "Upload"}
          </Button>
          <Link href={`${CONTENT_PATH}/graphic?mode=layers`} className={buttonVariants({ variant: "outline" })}>
            <LayersIcon />
            Tilt and layer
          </Link>
          <Link href={`${CONTENT_PATH}/graphic`} className={buttonVariants()}>
            <PlusIcon />
            New graphic
          </Link>
        </div>
      </header>

      <div role="tablist" aria-label="Shelves" className="flex h-10 items-stretch gap-1 overflow-x-auto border-b">
        {SHELVES.map(({ id, label }) => (
          <UnderlineTab key={id} label={label} isActive={shelf === id} onSelect={() => setShelf(id)} className="flex-none px-3" testId={`content-shelf-${id}`} />
        ))}
      </div>

      {assets === undefined || sessionId === null ? (
        <LoadingState label="Loading your content…" className="justify-center py-16" />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={shelf === "graphics" || shelf === "all" ? ShapesIcon : ImagesIcon}
          title={shelf === "graphics" || shelf === "all" ? "Make your first graphic" : "Nothing here yet"}
          description={
            shelf === "graphics" || shelf === "all"
              ? "Drop in a screenshot or a product photo, write a headline and pick a layout. Your colors, font and logo are already in place."
              : "Images land here as you upload, generate or scan them."
          }
        />
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-5">
          {shown.map((asset) => (
            <ContentCard key={asset._id} asset={asset} sessionId={sessionId} onRequestDelete={() => setAssetToDelete(asset)} />
          ))}
        </ul>
      )}

      {sessionId === null ? null : <DeleteDialog asset={assetToDelete} sessionId={sessionId} onClose={() => setAssetToDelete(null)} />}
    </div>
  );
}

function ContentCard({ asset, sessionId, onRequestDelete }: { asset: Asset; sessionId: string; onRequestDelete: () => void }) {
  const isGraphic = asset.graphicRecipe !== undefined;
  const canMakeGraphic = !isGraphic && asset.kind !== "logo";
  const editHref = isGraphic ? `${CONTENT_PATH}/graphic?edit=${asset._id}` : `${CONTENT_PATH}/graphic?from=${asset._id}`;
  return (
    <li className="flex flex-col overflow-hidden rounded-xl border bg-card" data-testid="content-card">
      {asset.kind === "logo" ? (
        <TransparentImagePreview src={asset.url} alt="" className="flex aspect-[3/2] w-full p-8" />
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={asset.url} alt={asset.alt ?? asset.name} loading="lazy" className={cn("aspect-[3/2] w-full bg-muted", isGraphic ? "object-contain" : "object-cover")} />
      )}
      <div className="flex flex-col gap-3 border-t p-3">
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium" title={asset.name}>
            {asset.name}
          </span>
          <span className="text-xs text-muted-foreground">
            {isGraphic ? "Graphic" : KIND_LABELS[asset.kind]}, {formatRelativeTime(asset.createdAtMs)}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <UseInEmailMenu
            sessionId={sessionId}
            image={{ url: asset.url, name: asset.name, ...(asset.alt === undefined ? {} : { alt: asset.alt }) }}
            trigger={<Button variant="outline" size="sm" className="flex-1" />}
          >
            <MailIcon />
            Use in email
          </UseInEmailMenu>
          {isGraphic || canMakeGraphic ? (
            <IconButtonTooltip label={isGraphic ? "Edit graphic" : "Make a graphic"}>
              <Link href={editHref} aria-label={`${isGraphic ? "Edit" : "Make a graphic from"} ${asset.name}`} className={buttonVariants({ variant: "outline", size: "icon-sm" })}>
                {isGraphic ? <PencilIcon /> : <ShapesIcon />}
              </Link>
            </IconButtonTooltip>
          ) : null}
          <IconButtonTooltip label="Delete">
            <Button variant="ghost" size="icon-sm" aria-label={`Delete ${asset.name}`} onClick={onRequestDelete}>
              <Trash2Icon />
            </Button>
          </IconButtonTooltip>
        </div>
      </div>
    </li>
  );
}

function DeleteDialog({ asset, sessionId, onClose }: { asset: Asset | null; sessionId: string; onClose: () => void }) {
  const removeAsset = useMutation(api.assets.remove);
  const [isDeleting, setIsDeleting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  function close() {
    setRefusal(null);
    onClose();
  }

  async function confirm() {
    if (asset === null) {
      return;
    }
    setIsDeleting(true);
    try {
      const result = await removeAsset({ sessionId, assetId: asset._id });
      if (result.isOk) {
        close();
      } else {
        setRefusal(buildAssetDeleteRefusalMessage({ assetName: asset.name, refusal: result }));
      }
    } catch {
      toast.error("Couldn't delete that image", { description: "Please try again." });
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <Dialog open={asset !== null} onOpenChange={(isOpen) => (isOpen ? undefined : close())}>
      <DialogContent size="confirm">
        <DialogHeader>
          <DialogTitle>{refusal === null ? "Delete this image?" : "This image is still in use"}</DialogTitle>
          <DialogDescription>{refusal ?? `“${asset?.name ?? "This image"}” will be deleted for good.`}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>{refusal === null ? "Cancel" : "Close"}</DialogClose>
          {refusal === null ? (
            <Button variant="destructive" disabled={isDeleting} onClick={() => void confirm()}>
              {isDeleting ? "Deleting…" : "Delete image"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { useMutation } from "convex/react";
import { ImageUpIcon } from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { AGENT_AVATAR_ICONS, AgentAvatar, type AgentAvatarValue } from "./AgentAvatar";

/*
  The agent editor's thumbnail field: pick one of the built-in icons, the
  plain initial, or an uploaded image cropped to a square.

  Nothing is written until the form saves. A cropped image waits here as a
  Blob (with an object URL for the preview) and is uploaded by the save
  handler, so cancelling the form never leaves an orphaned file in storage.
*/

export type AgentThumbnailDraft =
  | { kind: "unchanged" }
  | { kind: "icon"; name: string }
  | { kind: "image"; blob: Blob; previewUrl: string }
  | { kind: "initial" };

/*
  Side of the exported square. Facepile and editor sizes top out at 56px,
  so 256 leaves headroom for high-density screens and stays small on disk.
*/
export const AGENT_THUMBNAIL_EXPORT_SIZE = 256;

/*
  What the preview shows for a draft, given the saved thumbnail.
*/
export function getDraftPreviewAvatar(
  draft: AgentThumbnailDraft,
  savedAvatar: AgentAvatarValue | undefined,
): AgentAvatarValue | undefined {
  if (draft.kind === "unchanged") {
    return savedAvatar;
  }
  if (draft.kind === "icon") {
    return { kind: "icon", name: draft.name };
  }
  if (draft.kind === "image") {
    return { kind: "image", url: draft.previewUrl };
  }
  return undefined;
}

/*
  Draw the cropped region of `imageSource` onto a square canvas and export
  it as PNG. `cropPixels` is in the image's natural pixels (react-easy-crop's
  croppedAreaPixels).
*/
export async function exportSquareCrop({
  imageSource,
  cropPixels,
  outputSize = AGENT_THUMBNAIL_EXPORT_SIZE,
}: {
  imageSource: string;
  cropPixels: Area;
  outputSize?: number;
}): Promise<Blob> {
  const image = await loadImage(imageSource);
  const canvas = document.createElement("canvas");
  canvas.width = outputSize;
  canvas.height = outputSize;
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("This browser cannot crop images.");
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    cropPixels.x,
    cropPixels.y,
    cropPixels.width,
    cropPixels.height,
    0,
    0,
    outputSize,
    outputSize,
  );
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error("Could not export the cropped image."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not read that image."));
    image.src = source;
  });
}

/*
  Upload a cropped thumbnail through the same Convex storage path the
  Library uses (files.generateUploadUrl, then POST the bytes). It does NOT
  register a library asset: a thumbnail belongs to its agent alone, and the
  server refuses an image that a library asset already shows.
*/
export function useUploadAgentThumbnail() {
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  return async function uploadAgentThumbnail(blob: Blob): Promise<Id<"_storage">> {
    const postUrl = await generateUploadUrl();
    const response = await fetch(postUrl, {
      method: "POST",
      headers: { "Content-Type": blob.type },
      body: blob,
    });
    if (!response.ok) {
      throw new Error(`Thumbnail upload failed with status ${response.status}`);
    }
    const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
    return storageId;
  };
}

interface AgentThumbnailFieldProps {
  name: string;
  color: string;
  savedAvatar: AgentAvatarValue | undefined;
  draft: AgentThumbnailDraft;
  onDraftChange: (draft: AgentThumbnailDraft) => void;
  /*
    Offer the plain initial. Off for copies of built-ins: clearing a copy's
    thumbnail falls back to the built-in's icon, so "Initial" would lie.
  */
  isInitialOffered: boolean;
  testIdSuffix: string;
}

export function AgentThumbnailField({
  name,
  color,
  savedAvatar,
  draft,
  onDraftChange,
  isInitialOffered,
  testIdSuffix,
}: AgentThumbnailFieldProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingImageSource, setPendingImageSource] = useState<string | null>(null);
  const previewAvatar = getDraftPreviewAvatar(draft, savedAvatar);
  const selectedIconName = previewAvatar?.kind === "icon" ? previewAvatar.name : null;
  const isInitialSelected = previewAvatar === undefined;

  /*
    Object URLs hold the file in memory until revoked.
  */
  const draftPreviewUrl = draft.kind === "image" ? draft.previewUrl : null;
  useEffect(() => {
    return () => {
      if (draftPreviewUrl !== null) {
        URL.revokeObjectURL(draftPreviewUrl);
      }
    };
  }, [draftPreviewUrl]);

  function handleFileChosen(file: File | undefined) {
    if (file === undefined || !file.type.startsWith("image/")) {
      return;
    }
    setPendingImageSource(URL.createObjectURL(file));
  }

  function closeCropDialog() {
    if (pendingImageSource !== null) {
      URL.revokeObjectURL(pendingImageSource);
    }
    setPendingImageSource(null);
    if (fileInputRef.current !== null) {
      fileInputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-1">
      <Label className="text-xs">Thumbnail</Label>
      <div className="flex items-center gap-3">
        <AgentAvatar name={name.length > 0 ? name : "?"} color={color} avatar={previewAvatar} size="lg" />
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Thumbnail icon">
            {isInitialOffered && (
            <ThumbnailChoice
              label="Initial"
              isSelected={isInitialSelected}
              onSelect={() => onDraftChange({ kind: "initial" })}
              testId={`persona-thumbnail-initial-${testIdSuffix}`}
            >
              <AgentAvatar name={name.length > 0 ? name : "?"} color={color} size="sm" />
            </ThumbnailChoice>
            )}
            {Object.keys(AGENT_AVATAR_ICONS).map((iconName) => (
              <ThumbnailChoice
                key={iconName}
                label={`Icon ${iconName}`}
                isSelected={selectedIconName === iconName}
                onSelect={() => onDraftChange({ kind: "icon", name: iconName })}
                testId={`persona-thumbnail-icon-${iconName}-${testIdSuffix}`}
              >
                <AgentAvatar
                  name={name}
                  color={color}
                  avatar={{ kind: "icon", name: iconName }}
                  size="sm"
                />
              </ThumbnailChoice>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => fileInputRef.current?.click()}
            data-testid={`persona-thumbnail-upload-${testIdSuffix}`}
          >
            <ImageUpIcon aria-hidden />
            Upload image
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            tabIndex={-1}
            aria-label="Thumbnail image file"
            onChange={(event) => handleFileChosen(event.target.files?.[0])}
            data-testid={`persona-thumbnail-file-${testIdSuffix}`}
          />
        </div>
      </div>
      <AgentThumbnailCropDialog
        imageSource={pendingImageSource}
        onCancel={closeCropDialog}
        onApply={(blob) => {
          onDraftChange({ kind: "image", blob, previewUrl: URL.createObjectURL(blob) });
          closeCropDialog();
        }}
      />
    </div>
  );
}

function ThumbnailChoice({
  label,
  isSelected,
  onSelect,
  testId,
  children,
}: {
  label: string;
  isSelected: boolean;
  onSelect: () => void;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={isSelected}
      aria-label={label}
      onClick={onSelect}
      className={cn(
        "flex size-8 cursor-pointer items-center justify-center rounded-md transition-shadow hover:bg-muted",
        isSelected && "ring-2 ring-ring ring-offset-1 ring-offset-background",
      )}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

/*
  Square crop step: drag to position, slider or wheel to zoom. Apply exports
  a 256x256 PNG of the framed square.
*/
function AgentThumbnailCropDialog({
  imageSource,
  onCancel,
  onApply,
}: {
  imageSource: string | null;
  onCancel: () => void;
  onApply: (blob: Blob) => void;
}) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [cropPixels, setCropPixels] = useState<Area | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  /*
    Reset framing each time a new image comes in.
  */
  const [lastSource, setLastSource] = useState(imageSource);
  if (lastSource !== imageSource) {
    setLastSource(imageSource);
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setCropPixels(null);
    setErrorMessage(null);
  }

  async function handleApply() {
    if (imageSource === null || cropPixels === null) {
      return;
    }
    setIsExporting(true);
    setErrorMessage(null);
    try {
      const blob = await exportSquareCrop({ imageSource, cropPixels });
      onApply(blob);
    } catch (error: unknown) {
      console.error("[personas] thumbnail crop failed:", error);
      setErrorMessage("Could not crop that image. Try another file.");
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <Dialog
      open={imageSource !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onCancel();
        }
      }}
    >
      <DialogContent className="sm:max-w-md" data-testid="persona-thumbnail-crop">
        <DialogHeader>
          <DialogTitle>Crop thumbnail</DialogTitle>
          <DialogDescription>Drag to position. Zoom to frame the square.</DialogDescription>
        </DialogHeader>
        <div className="relative h-72 w-full overflow-hidden rounded-md bg-muted">
          {imageSource !== null && (
            <Cropper
              image={imageSource}
              crop={crop}
              zoom={zoom}
              minZoom={1}
              maxZoom={4}
              aspect={1}
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropComplete={(_area, areaPixels) => setCropPixels(areaPixels)}
            />
          )}
        </div>
        <div className="flex items-center gap-3">
          <Label className="text-xs text-muted-foreground">Zoom</Label>
          <Slider
            value={zoom}
            min={1}
            max={4}
            step={0.01}
            onValueChange={(value) => setZoom(value as number)}
            aria-label="Zoom"
            data-testid="persona-thumbnail-zoom"
          />
        </div>
        {errorMessage !== null && <p className="text-xs text-destructive">{errorMessage}</p>}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={cropPixels === null || isExporting}
            onClick={() => void handleApply()}
            data-testid="persona-thumbnail-apply"
          >
            {isExporting ? "Cropping…" : "Use thumbnail"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

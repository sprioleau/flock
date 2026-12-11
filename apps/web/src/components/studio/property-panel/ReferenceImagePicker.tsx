"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { Check, ImagePlus, Loader2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useEditorStore } from "@/lib/editor-store";
import { buildImageLibraryItems } from "@/lib/flows/image-library";
import { useUploadImageAsset } from "../library/use-upload-image-asset";

/*
  Adds reference images for Generate with AI from the content studio: the
  brand's pictures and the person's library, shown as a grid to toggle.
  Upload sits at the bottom; a file uploaded there lands in the content
  studio first (the shared upload path) and is then picked as a reference,
  so every reference is a hosted https image the model can fetch.
*/

export interface ReferenceImagePickerProps {
  selectedUrls: readonly string[];
  canAddMore: boolean;
  isDisabled: boolean;
  onToggle: (url: string) => void;
  onUploaded: (url: string) => void;
  /*
    The trigger's accessible name and tooltip. Defaults to the Generate
    field's reference wording.
  */
  triggerLabel?: string;
  triggerTitle?: string;
  /*
    "frame" words the picker for Animate (frames of a GIF) instead of the
    Generate field's references.
  */
  purpose?: "reference" | "frame";
}

const PICKER_COPY = {
  reference: {
    hint: "Pick images the new one should follow.",
    fullHint: "That's the most references one run can use.",
    itemLabel: (name: string) => `Use ${name} as a reference`,
    uploadLabel: "Choose a reference image to upload",
  },
  frame: {
    hint: "Pick images to play in turn.",
    fullHint: "That's the most frames one animation can hold.",
    itemLabel: (name: string) => `Add ${name} as a frame`,
    uploadLabel: "Choose an image to upload as a frame",
  },
} as const;

/*
  The model fetches references over https, so inline or insecure pictures
  (an inline SVG logo, an http source image) are left out.
*/
function isReferenceableUrl(url: string): boolean {
  return url.startsWith("https://") && !url.startsWith("https://placehold.co/");
}

export function ReferenceImagePicker({
  selectedUrls,
  canAddMore,
  isDisabled,
  onToggle,
  onUploaded,
  triggerLabel = "Add a reference image",
  triggerTitle = "Add a reference image from your content studio",
  purpose = "reference",
}: ReferenceImagePickerProps) {
  const copy = PICKER_COPY[purpose];
  const sessionId = useEditorStore((state) => state.authorId);
  const [isOpen, setIsOpen] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { isUploading, uploadImageAsset } = useUploadImageAsset();
  const brandKit = useQuery(api.brandKits.getActiveBrandKit, sessionId === null ? "skip" : { sessionId });
  const assets = useQuery(api.assets.listForSession, sessionId === null ? "skip" : { sessionId });
  const isLoading = sessionId !== null && (brandKit === undefined || assets === undefined);
  const items = buildImageLibraryItems({ brandKit, assets }).filter((item) => isReferenceableUrl(item.url));

  async function uploadFile(file: File) {
    setUploadError(null);
    try {
      const { url } = await uploadImageAsset(file);
      onUploaded(url);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Upload failed");
    }
  }

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={triggerLabel}
            title={triggerTitle}
            disabled={isDisabled || !canAddMore}
            className="flex size-12 items-center justify-center rounded-md border border-dashed text-muted-foreground hover:border-foreground/40 hover:text-foreground disabled:opacity-50"
          >
            <ImagePlus className="size-4" />
          </button>
        }
      />
      <PopoverContent align="start" className="w-72 p-0">
        <div className="border-b px-3 py-2">
          <p className="text-xs font-medium">Content studio</p>
          <p className="text-[11px] text-muted-foreground">
            {canAddMore ? copy.hint : copy.fullHint}
          </p>
        </div>
        {isLoading ? (
          <p className="p-3 text-xs text-muted-foreground">Loading images…</p>
        ) : items.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">
            No images yet. Upload one below and it will be saved to your content studio.
          </p>
        ) : (
          <ScrollArea className="[&>[data-slot=scroll-area-viewport]]:max-h-64">
            <ul className="grid grid-cols-4 gap-1.5 p-2" aria-label="Content studio images">
              {items.map((item) => {
                const isSelected = selectedUrls.includes(item.url);
                return (
                  <li key={item.key}>
                    <button
                      type="button"
                      aria-label={copy.itemLabel(item.name)}
                      aria-pressed={isSelected}
                      title={item.name}
                      disabled={!isSelected && !canAddMore}
                      onClick={() => onToggle(item.url)}
                      className="relative block aspect-square w-full overflow-hidden rounded-md border-2 border-transparent bg-muted outline-none hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40 aria-pressed:border-primary"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- library image from storage */}
                      <img src={item.url} alt="" loading="lazy" className="size-full object-cover" />
                      {isSelected ? (
                        <span className="absolute top-0.5 right-0.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                          <Check className="size-2.5" />
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        )}
        <div className="space-y-1 border-t p-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            aria-label={copy.uploadLabel}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file !== undefined) {
                void uploadFile(file);
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            disabled={isUploading || !canAddMore}
            onClick={() => fileInputRef.current?.click()}
          >
            {isUploading ? <Loader2 className="animate-spin" /> : <Upload />}
            {isUploading ? "Uploading…" : "Upload from computer"}
          </Button>
          {uploadError !== null ? (
            <p role="alert" className="text-xs text-destructive">
              {uploadError}
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

"use client";

import { useRef, useState, type ReactNode } from "react";
import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { Loader2, UploadIcon } from "lucide-react";
import { useUploadImageAsset } from "@/components/studio/library/use-upload-image-asset";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { buildImageLibraryItems } from "@/lib/flows/image-library";

/*
  Pick the product for a graphic: upload one, or choose from the library and
  the brand's own pictures. Graphics themselves are left out, because a
  picture of a picture is never the product.
*/
export function GraphicProductPicker({
  sessionId,
  onPick,
  isFullWidth = false,
  children,
}: {
  sessionId: string;
  onPick: (url: string) => void;
  isFullWidth?: boolean;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const brandKit = useQuery(api.brandKits.getActiveBrandKit, { sessionId });
  const assets = useQuery(api.assets.listForSession, { sessionId });
  const { isUploading, uploadImageAsset } = useUploadImageAsset({ sessionId });
  const items = buildImageLibraryItems({
    brandKit,
    assets: assets?.filter((asset) => asset.graphicRecipe === undefined && asset.kind !== "logo"),
  }).filter((item) => item.url !== brandKit?.logoUrl);

  async function upload(file: File) {
    try {
      const { url } = await uploadImageAsset(file);
      onPick(url);
      setIsOpen(false);
    } catch (error) {
      toast.error("Couldn't upload that image", { description: error instanceof Error ? error.message : undefined });
    }
  }

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger render={<Button variant="outline" size={isFullWidth ? "default" : "sm"} className={isFullWidth ? "w-full" : undefined} data-testid="graphic-product-trigger" />}>
        {children}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-3 p-3">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="Choose a product image to upload"
          tabIndex={-1}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file !== undefined) {
              void upload(file);
            }
          }}
        />
        <Button variant="outline" size="sm" disabled={isUploading} onClick={() => fileInputRef.current?.click()}>
          {isUploading ? <Loader2 className="animate-spin" /> : <UploadIcon />}
          {isUploading ? "Uploading…" : "Upload an image"}
        </Button>
        {assets === undefined ? (
          <p className="text-xs text-muted-foreground">Loading your images…</p>
        ) : items.length === 0 ? (
          <p className="text-xs text-muted-foreground">Images you upload and pictures from your brand show up here.</p>
        ) : (
          <ul className="grid max-h-72 grid-cols-3 gap-2 overflow-y-auto p-0.5">
            {items.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  title={item.name}
                  aria-label={item.name}
                  onClick={() => {
                    onPick(item.url);
                    setIsOpen(false);
                  }}
                  className="block w-full overflow-hidden rounded-md border bg-muted outline-none hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={item.url} alt="" loading="lazy" className="aspect-square w-full object-cover object-top" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

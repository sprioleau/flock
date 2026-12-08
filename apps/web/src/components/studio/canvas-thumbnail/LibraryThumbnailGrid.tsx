"use client";

import type { Doc, Id } from "@convex/_generated/dataModel";
import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type LibraryAsset = Doc<"assets">;

/*
  Library entries that can be a card picture. Rows without a recorded type
  predate that field and were all images, so they stay.
*/
export function filterThumbnailAssets(assets: ReadonlyArray<LibraryAsset>): LibraryAsset[] {
  return assets.filter(
    (asset) => asset.mimeType === undefined || asset.mimeType.startsWith("image/"),
  );
}

/*
  The person's library images as a grid of choices. The chosen one carries a
  ring set off from the tile and a check, with room left around the grid so
  the ring is never clipped by the scrolling panel's edge.
*/
export function LibraryThumbnailGrid({
  assets,
  selectedAssetId,
  onSelect,
}: {
  assets: ReadonlyArray<LibraryAsset> | undefined;
  selectedAssetId: Id<"assets"> | null;
  onSelect: (asset: LibraryAsset) => void;
}) {
  if (assets === undefined) {
    return <p className="p-6 text-sm text-muted-foreground">Loading your images…</p>;
  }
  if (assets.length === 0) {
    return (
      <div className="flex flex-col gap-1 p-6 text-sm">
        <p className="font-medium text-foreground">No images in your library yet</p>
        <p className="text-muted-foreground">
          Add one from Brand, then Asset library, and it will show up here.
        </p>
      </div>
    );
  }
  return (
    <div
      role="listbox"
      aria-label="Library images"
      className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-4 p-5"
    >
      {assets.map((asset) => {
        const isSelected = asset._id === selectedAssetId;
        return (
          <button
            key={asset._id}
            type="button"
            role="option"
            aria-selected={isSelected}
            aria-label={asset.name}
            onClick={() => onSelect(asset)}
            className={cn(
              "group relative flex flex-col gap-1.5 rounded-lg p-1 text-left outline-none transition-shadow",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
              isSelected
                ? "ring-2 ring-primary ring-offset-2 ring-offset-popover"
                : "hover:ring-1 hover:ring-border",
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- library image at a remote URL */}
            <img
              src={asset.url}
              alt=""
              className="aspect-square w-full rounded-md border border-border/70 bg-muted/30 object-cover"
              loading="lazy"
            />
            <span className="truncate px-0.5 text-xs text-muted-foreground">{asset.name}</span>
            {isSelected ? (
              <span className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                <CheckIcon className="size-3.5" />
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

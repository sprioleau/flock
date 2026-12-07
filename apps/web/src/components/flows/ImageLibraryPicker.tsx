"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { ChevronDownIcon, ImagesIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  buildImageLibraryItems,
  formatBytes,
  splitFileName,
  type ImageLibraryItem,
} from "@/lib/flows/image-library";
import { useFlowEditor } from "./flow-editor-context";

const GROUP_LABELS: Record<ImageLibraryItem["group"], string> = {
  brand: "Brand",
  library: "Library",
};

/*
  "Pick from library": a button that opens a list of the brand's pictures
  and the person's library, each row a square preview with the file name
  (middle cut, extension kept) and its size underneath.
*/
export function ImageLibraryPicker({ onPick }: { onPick: (item: ImageLibraryItem) => void }) {
  const { sessionId } = useFlowEditor();
  const [isOpen, setIsOpen] = useState(false);
  const brandKit = useQuery(api.brandKits.getActiveBrandKit, sessionId === null ? "skip" : { sessionId });
  const assets = useQuery(api.assets.listForSession, sessionId === null ? "skip" : { sessionId });
  const items = buildImageLibraryItems({ brandKit, assets });
  const isLoading = brandKit === undefined || assets === undefined;
  const groups = (["brand", "library"] as const)
    .map((group) => ({ group, groupItems: items.filter((item) => item.group === group) }))
    .filter(({ groupItems }) => groupItems.length > 0);

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger
        render={
          <Button variant="outline" className="nodrag w-full justify-between">
            <span className="flex items-center gap-1.5">
              <ImagesIcon />
              Pick from library
            </span>
            <ChevronDownIcon className="text-muted-foreground" />
          </Button>
        }
      />
      <PopoverContent align="start" className="w-80 p-0">
        {isLoading ? (
          <p className="p-3 text-xs text-muted-foreground">Loading images…</p>
        ) : groups.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">
            No images yet. Pictures from your brand kit and any images you upload or generate show up here.
          </p>
        ) : (
          <ScrollArea className="[&>[data-slot=scroll-area-viewport]]:max-h-80">
            <div className="flex flex-col p-1">
              {groups.map(({ group, groupItems }) => (
                <section key={group} aria-label={GROUP_LABELS[group]} className="flex flex-col">
                  <span className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                    {group === "brand" && brandKit !== null && brandKit !== undefined ? brandKit.name : GROUP_LABELS[group]}
                  </span>
                  {groupItems.map((item) => (
                    <LibraryRow
                      key={item.key}
                      item={item}
                      onPick={() => {
                        onPick(item);
                        setIsOpen(false);
                      }}
                    />
                  ))}
                </section>
              ))}
            </div>
          </ScrollArea>
        )}
      </PopoverContent>
    </Popover>
  );
}

function LibraryRow({ item, onPick }: { item: ImageLibraryItem; onPick: () => void }) {
  /*
    Library files carry no dimensions, so they are read off the preview
    once it loads.
  */
  const [loadedSize, setLoadedSize] = useState<{ width: number; height: number } | null>(null);
  const width = item.width ?? loadedSize?.width;
  const height = item.height ?? loadedSize?.height;
  const { stem, extension } = splitFileName(item.name);
  const tailLength = Math.min(6, Math.floor(stem.length / 2));
  const stemHead = stem.slice(0, stem.length - tailLength);
  const stemTail = stem.slice(stem.length - tailLength);
  const details = [
    width !== undefined && height !== undefined ? `${width} × ${height}` : null,
    item.sizeBytes !== undefined ? formatBytes(item.sizeBytes) : null,
  ].filter((detail) => detail !== null);

  return (
    <button
      type="button"
      className="flex w-full items-center gap-3 rounded-md p-2 text-left outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
      onClick={onPick}
      title={item.name}
    >
      <span className="size-10 shrink-0 overflow-hidden rounded-md border bg-muted">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={item.url}
          alt=""
          className="size-full object-cover"
          loading="lazy"
          draggable={false}
          onLoad={(event) =>
            setLoadedSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
          }
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 text-sm">
          <span className="truncate">{stemHead}</span>
          <span className="shrink-0">
            {stemTail}
            {extension}
          </span>
        </span>
        <span className="text-xs text-muted-foreground">{details.length > 0 ? details.join(" · ") : " "}</span>
      </span>
    </button>
  );
}

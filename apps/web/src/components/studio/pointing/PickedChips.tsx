"use client";

import { ImageIcon, XIcon } from "lucide-react";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { cn } from "@/lib/utils";
import { summarizeArea } from "./read-area";
import { usePointingStore, type MessageAttachment, type PickedArea } from "./pointing-store";

/*
  What a message points at, as small pictures: in the composer before it is
  sent and on the message after.
*/

export function PickedChips({ isReachable }: { isReachable: boolean }) {
  const areas = usePointingStore((state) => state.areas);
  const removeArea = usePointingStore((state) => state.removeArea);
  if (areas.length === 0) {
    return null;
  }
  return (
    <ul className="flex flex-wrap gap-1.5 px-1.5 pt-1.5" aria-label="Picked areas">
      {areas.map((picked) => {
        const summary = summarizeArea(picked.area);
        return (
          <li key={picked.id} className="flex max-w-full items-center gap-1.5 rounded-md bg-muted p-1 pr-1.5" data-testid="picked-area-chip">
            <AreaThumbnail picked={picked} className="size-8" />
            <span className="min-w-0 truncate text-xs">{summary}</span>
            <IconButtonTooltip label="Remove this area">
              <button
                type="button"
                aria-label={`Remove ${summary}`}
                tabIndex={isReachable ? 0 : -1}
                onClick={() => removeArea(picked.id)}
                className="cursor-pointer rounded-sm text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </IconButtonTooltip>
          </li>
        );
      })}
    </ul>
  );
}

function AreaThumbnail({ picked, className }: { picked: PickedArea; className: string }) {
  if (picked.area.picture === undefined) {
    return (
      <span className={cn("flex shrink-0 items-center justify-center rounded-sm border bg-background text-muted-foreground", picked.isDrawing && "animate-pulse", className)}>
        <ImageIcon className="size-3.5" aria-hidden />
      </span>
    );
  }
  /*
    A picture made in this tab, so there is nothing for an image service to
    optimize.
  */
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={picked.area.picture} alt="" className={cn("shrink-0 rounded-sm border bg-white object-cover", className)} />;
}

export function SentAttachment({ messageId }: { messageId: string }) {
  const attachment: MessageAttachment | undefined = usePointingStore((state) => state.sent[messageId]);
  if (attachment === undefined || attachment.areas.length === 0) {
    return null;
  }
  return (
    <ul className="ml-8 flex flex-wrap justify-end gap-1.5 self-end" aria-label="What you pointed at">
      {attachment.areas.map((picked) => (
        <li key={picked.id} title={summarizeArea(picked.area)}>
          <AreaThumbnail picked={picked} className={picked.area.picture === undefined ? "size-16" : "h-auto max-h-24 w-auto max-w-44"} />
        </li>
      ))}
    </ul>
  );
}

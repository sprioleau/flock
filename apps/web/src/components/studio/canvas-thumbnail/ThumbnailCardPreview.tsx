"use client";

import { CanvasThumbnail } from "@/components/dashboard/CanvasCard";
import { formatDraftCount } from "@/components/dashboard/canvas-summary";
import type { EmailCardThumbnail } from "@/lib/email-card-thumbnail";

/*
  Width of one card in Your emails at its widest layout: the 64rem page less
  its side padding, split three ways with 1rem gaps. Drawing the preview at
  this width shows the picture at the size people will actually see it.
*/
const CARD_PREVIEW_WIDTH_PX = 315;

/*
  The email's card as it will look in Your emails, built from the same
  thumbnail component the dashboard uses, so what is previewed here is what
  the card shows.
*/
export function ThumbnailCardPreview({
  title,
  draftCount,
  documents,
  thumbnail,
}: {
  title: string;
  draftCount: number;
  documents: Parameters<typeof CanvasThumbnail>[0]["documents"];
  thumbnail: EmailCardThumbnail | undefined;
}) {
  return (
    <div
      className="flex shrink-0 flex-col gap-3 rounded-xl border border-border bg-card p-4"
      style={{ width: CARD_PREVIEW_WIDTH_PX }}
      data-testid="thumbnail-card-preview"
    >
      <div className="flex flex-col gap-1">
        <p className="truncate text-sm font-semibold text-foreground" title={title}>
          {title}
        </p>
        <p className="text-xs text-muted-foreground">{formatDraftCount(draftCount)}</p>
      </div>
      <CanvasThumbnail documents={documents} draftCount={draftCount} thumbnail={thumbnail} />
    </div>
  );
}

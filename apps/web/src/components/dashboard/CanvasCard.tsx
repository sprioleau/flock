"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { MoreHorizontalIcon, PencilIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { RenameSavedCheck } from "@/components/rename/RenameSavedCheck";
import { useOptimisticRename } from "@/components/rename/use-optimistic-rename";
import { Button } from "@/components/ui/button";
import { resolveRootBlockStyles } from "@flock/email-sdk";
import { ReadOnlyEmailPreview } from "../studio/history/ReadOnlyEmailPreview";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getExpiryWarning } from "@/lib/unclaimed-work";
import {
  buildCanvasHref,
  formatDraftCount,
  formatHiddenDraftCount,
  formatRelativeTime,
} from "./canvas-summary";
import { resolveEmailTitle } from "./email-title";
import { EMAIL_CARD_THUMBNAIL_ASPECT, type EmailCardThumbnail } from "@/lib/email-card-thumbnail";

export interface CanvasCardEntry {
  canvasId: Id<"canvases">;
  title: string;
  isTitleDerived: boolean;
  draftCount: number;
  entryDocumentId: Id<"documents"> | null;
  draftPreviews: Array<{
    documentId: Id<"documents">;
    name: string;
    agentName?: string;
  }>;
  createdAtMs: number;
  updatedAtMs: number;
  thumbnail?: EmailCardThumbnail;
}

/*
  Hands a new title to the card's optimistic rename: the card shows it at
  once, confirms it with a checkmark and reverts it with a toast on failure.
*/
export type CommitCanvasRename = (title: string) => void;

/*
  One email's card on the dashboard.

  The whole card is the link, with the actions menu layered on top — clicking
  anywhere in the body opens the work, which is what someone scanning a grid
  of their own drafts is nearly always trying to do. The menu is a real
  sibling of the link rather than a nested button, because a button inside an
  anchor is invalid HTML and browsers resolve the ambiguity inconsistently.

  `nowMs` is passed in rather than read here so every card on a render shares
  one clock (and so the page has a single place to decide how fresh the
  timestamps are).
*/
export function CanvasCard({
  entry,
  nowMs,
  isUnclaimed = false,
  onRename,
  rename,
  onDelete,
  sessionId,
}: {
  entry: CanvasCardEntry;
  nowMs: number;
  /*
    A guest's work is swept 7 days after its last edit; warn on the card
    once 3 or fewer are left.
  */
  isUnclaimed?: boolean;
  /*
    Opens the rename dialog, which commits through the card so the name on
    the card is the one that changes at once.
  */
  onRename: (entry: CanvasCardEntry, commitRename: CommitCanvasRename) => void;
  rename: (canvasId: Id<"canvases">, title: string) => Promise<unknown>;
  onDelete: (entry: CanvasCardEntry) => void;
  sessionId: string;
}) {
  const href = buildCanvasHref({
    canvasId: entry.canvasId,
    entryDocumentId: entry.entryDocumentId,
  });
  const hiddenDraftLabel = formatHiddenDraftCount({
    draftCount: entry.draftCount,
    shownCount: entry.draftPreviews.length,
  });
  const expiryWarning = isUnclaimed ? getExpiryWarning(entry.updatedAtMs, nowMs) : null;
  const thumbnailDocuments = useQuery(api.canvases.getCanvasThumbnailDocuments, {
    canvasId: entry.canvasId,
    sessionId,
  });
  /*
    The name a person sees, and the one the rename and delete dialogs quote.
  */
  const resolvedTitle = resolveEmailTitle({
    title: entry.title,
    isTitleDerived: entry.isTitleDerived,
    createdAtMs: entry.createdAtMs,
    leadDocument: thumbnailDocuments?.[0]?.doc ?? null,
  });
  const {
    displayName: title,
    status: renameStatus,
    commit: commitRename,
  } = useOptimisticRename({
    name: resolvedTitle,
    rename: (nextTitle) => rename(entry.canvasId, nextTitle),
  });
  const namedEntry = title === entry.title ? entry : { ...entry, title };

  return (
    <div
      className="group relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card transition-colors focus-within:border-ring hover:border-ring/60"
      data-testid="canvas-card"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 rounded-xl p-4">
        {/*
          pr-8 keeps a long title from sliding under the actions menu.
        */}
        <div className="flex flex-col gap-1 pr-8">
          <div className="flex min-w-0 items-center gap-1">
            <h2
              className="truncate text-sm font-semibold text-foreground"
              title={title}
              data-testid="canvas-card-title"
            >
              {title}
            </h2>
            <RenameSavedCheck status={renameStatus} />
          </div>
          <p className="text-xs text-muted-foreground">
            {formatDraftCount(entry.draftCount)}
            {" · "}
            {formatRelativeTime({ timestampMs: entry.updatedAtMs, nowMs })}
            {expiryWarning !== null ? (
              <>
                {" · "}
                <span className="font-medium text-destructive">{expiryWarning}</span>
              </>
            ) : null}
          </p>
        </div>

        {/*
          The lead draft is rendered through the same read-only block views
          used by Studio. The fixed card height keeps the grid steady even
          when an email gains more drafts or longer content.
        */}
        <CanvasThumbnail
          documents={thumbnailDocuments}
          draftCount={entry.draftCount}
          thumbnail={entry.thumbnail}
        />
        <p className="sr-only" data-testid="canvas-card-draft-summary">
          {entry.draftPreviews.map((draft) => draft.name).join(", ")}
          {hiddenDraftLabel !== null ? ` ${hiddenDraftLabel}` : ""}
        </p>
      </div>

      <Link
        href={href}
        aria-label={`Open ${title}`}
        className="absolute inset-0 z-10 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        data-testid="canvas-card-link"
      >
        <span className="sr-only">Open {title}</span>
      </Link>

      <div className="absolute top-3 right-3 z-20">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${title}`}
                /*
                  Hidden until hover/focus so a grid of cards stays calm, but
                  never hidden from keyboards or touch (no hover there):
                  focus-visible and the open state both force it back.
                */
                className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
                data-testid="canvas-card-menu-trigger"
              />
            }
          >
            <MoreHorizontalIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={4} className="w-44">
            <DropdownMenuItem onClick={() => onRename(namedEntry, commitRename)}>
              <PencilIcon />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => onDelete(namedEntry)}>
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

type ThumbnailDocuments = ReadonlyArray<{
  documentId: Id<"documents">;
  name: string;
  doc: Parameters<typeof ReadOnlyEmailPreview>[0]["doc"];
}>;

/*
  The chosen picture (an image, or a crop of one draft) or else the lead
  draft, always at full card width and cropped from the top so the email is
  recognizable. Splitting the tile between every draft shrank a three-draft
  email to three 60px slivers; the rest are a count badge instead. The tile
  has a fixed ratio (EMAIL_CARD_THUMBNAIL_ASPECT) so a picker can frame a crop
  exactly, and takes the email's own background so a short email never sits
  on a grey band.
*/
export function CanvasThumbnail({
  documents,
  draftCount,
  thumbnail,
}: {
  documents: ThumbnailDocuments | undefined;
  draftCount: number;
  thumbnail?: EmailCardThumbnail;
}) {
  const croppedDocument =
    thumbnail?.kind === "draftCrop"
      ? documents?.find((document) => document.documentId === thumbnail.documentId)
      : undefined;
  const lead = croppedDocument ?? documents?.[0];
  const offsetY = croppedDocument !== undefined && thumbnail?.kind === "draftCrop" ? thumbnail.offsetY : 0;
  const otherDraftCount = Math.max(draftCount, documents?.length ?? 0) - 1;
  return (
    <div
      className="relative flex w-full shrink-0 overflow-hidden rounded-lg border border-border/70 bg-muted/20"
      style={{ aspectRatio: EMAIL_CARD_THUMBNAIL_ASPECT }}
      aria-hidden="true"
      aria-busy={documents === undefined}
      inert
      data-testid="canvas-card-thumbnail"
    >
      {thumbnail?.kind === "asset" ? (
        /* eslint-disable-next-line @next/next/no-img-element -- library image at a remote URL */
        <img src={thumbnail.url} alt="" className="size-full object-cover object-top" />
      ) : documents === undefined ? (
        <span className="size-full animate-pulse bg-muted/40" />
      ) : lead === undefined ? (
        <span className="m-auto text-xs text-muted-foreground">No drafts yet.</span>
      ) : (
        <div
          className="size-full overflow-hidden [&_[data-testid=history-version-preview]]:rounded-none [&_[data-testid=history-version-preview]]:border-0"
          style={{ backgroundColor: readEmailBackground(lead.doc) }}
          data-draft-id={lead.documentId}
          data-draft-name={lead.name}
        >
          {/*
            translateY in percent is a share of this wrapper's own height,
            which is the draft's rendered height, so offsetY maps straight on.
          */}
          <div style={offsetY > 0 ? { transform: `translateY(-${offsetY * 100}%)` } : undefined}>
            <ReadOnlyEmailPreview doc={lead.doc} />
          </div>
        </div>
      )}
      {otherDraftCount > 0 ? (
        <span
          className="absolute right-2 bottom-2 rounded-full bg-foreground/85 px-2 py-0.5 text-xs font-medium text-background shadow-sm"
          data-testid="canvas-card-draft-badge"
        >
          +{otherDraftCount} {otherDraftCount === 1 ? "draft" : "drafts"}
        </span>
      ) : null}
    </div>
  );
}

function readEmailBackground(doc: Parameters<typeof ReadOnlyEmailPreview>[0]["doc"]): string | undefined {
  const root = Object.values(doc).find((block) => block.type === "root");
  if (root === undefined || root.type !== "root") {
    return undefined;
  }
  return resolveRootBlockStyles(root).emailBackgroundColor;
}

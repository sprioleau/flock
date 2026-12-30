"use client";

import { useState } from "react";
import type { EmailDocument } from "@flock/email-sdk";
import { Button } from "@/components/ui/button";
import { InlineError } from "@/components/ui/async-state";
import { Switch } from "@/components/ui/switch";
import { getIsPartLive, setPartLive, summarizeParts, type KeptPart, type PictureImportResult } from "@/lib/picture-import/report";
import { ReadOnlyEmailPreview } from "./history/ReadOnlyEmailPreview";

/*
  What a picture became: the draft beside a plain-words list of the parts
  that stayed pictures, each with a way to make its words editable.
*/

export function getPictureImportHeadline({ pictureCount, isRead }: { pictureCount: number; isRead: boolean }): string {
  if (!isRead) {
    return "We couldn't read the words in your picture";
  }
  if (pictureCount === 0) {
    return "Everything can be edited";
  }
  return pictureCount === 1 ? "1 part stayed a picture" : `${pictureCount} parts stayed pictures`;
}

function KeptPartRow({ part, isLive, onChange }: { part: KeptPart; isLive: boolean; onChange: (isLive: boolean) => void }) {
  return (
    <li className="flex gap-3 border-t py-3 first:border-t-0 first:pt-0" data-testid="picture-import-part">
      <span className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted">
        {/* eslint-disable-next-line @next/next/no-img-element -- a cut-out from storage, shown at thumbnail size */}
        <img src={part.src} alt="" className="max-h-full max-w-full object-contain" />
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium break-words">
          {part.title}
          {part.isLayered && !isLive && <span className="ml-2 inline-block rounded-full bg-primary/10 px-2 py-0.5 align-middle text-xs font-medium text-primary">Layers</span>}
        </p>
        <p className="text-xs text-muted-foreground">
          {isLive ? (part.isLayered ? "Now level text in the email. It loses its tilt." : "Now editable text. It sits level and loses the picture's special look.") : part.why}
        </p>
        {part.live.length > 0 && (
          <Button type="button" size="sm" variant="outline" onClick={() => onChange(!isLive)}>
            {isLive ? (part.isLayered ? "Bring back the layers" : "Use the picture") : part.isLayered ? "Make it level text" : "Make it editable"}
          </Button>
        )}
      </div>
    </li>
  );
}

export function PictureImportPreview({
  result,
  isSaving,
  errorMessage,
  onConfirm,
}: {
  result: PictureImportResult;
  isSaving: boolean;
  errorMessage: string | null;
  onConfirm: (doc: EmailDocument) => void;
}) {
  const [doc, setDoc] = useState(result.document);
  const [isMarking, setIsMarking] = useState(true);
  const summary = summarizeParts({ result, doc });
  const markedIds = isMarking ? result.parts.filter((part) => !getIsPartLive({ doc, part })).map((part) => part.id) : [];
  const percent = summary.allWords === 0 ? 0 : Math.round((summary.liveWords / summary.allWords) * 100);

  return (
    <div className="grid min-h-0 gap-4 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.7fr)] lg:overflow-hidden">
      <section className="min-w-0 lg:min-h-0 lg:overflow-y-auto" aria-label="Your email in Flock" data-testid="picture-import-email">
        {markedIds.length > 0 && (
          <style>{`${markedIds.map((id) => `[data-testid="picture-import-email"] [data-flock-block-id="${id}"]`).join(",")}{outline:3px dashed #d97706;outline-offset:-3px}`}</style>
        )}
        <ReadOnlyEmailPreview doc={doc} />
      </section>
      <aside className="flex min-w-0 flex-col gap-4 max-lg:order-first lg:min-h-0" aria-label="What Flock could make editable">
        <div className="space-y-2" aria-live="polite">
          <h3 className="text-base font-semibold">{getPictureImportHeadline({ pictureCount: summary.pictureCount, isRead: result.isRead })}</h3>
          <p className="text-sm text-muted-foreground">
            {result.isRead
              ? `${summary.liveWords} of ${summary.allWords} words are ready to edit. Check them against your picture before you send.`
              : "You can still import it, but every part will be a picture. Try again in a moment for editable text."}
          </p>
          {result.isRead && (
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${percent}% of the words can be edited`}>
              <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
            </div>
          )}
        </div>
        {result.parts.length > 0 && (
          <>
            <label className="flex items-center justify-between gap-3 text-sm">
              Outline the pictures
              <Switch checked={isMarking} onCheckedChange={setIsMarking} aria-label="Outline the pictures" />
            </label>
            <ul className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {result.parts.map((part) => (
                <KeptPartRow
                  key={part.id}
                  part={part}
                  isLive={getIsPartLive({ doc, part })}
                  onChange={(isLive) => setDoc((current) => setPartLive({ doc: current, part, isLive }))}
                />
              ))}
            </ul>
          </>
        )}
        {errorMessage !== null && <InlineError>{errorMessage}</InlineError>}
        <Button type="button" className="mt-auto w-full shrink-0" onClick={() => onConfirm(doc)} disabled={isSaving}>
          {isSaving ? "Importing…" : "Import as new draft"}
        </Button>
      </aside>
    </div>
  );
}

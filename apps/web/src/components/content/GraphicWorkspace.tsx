"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { ChevronLeftIcon, MailIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useSessionId } from "@/components/flows/use-session-id";
import { EmptyState, LoadingState } from "@/components/ui/async-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CONTENT_PATH } from "@/lib/auth/config";
import { parseLayeredArt } from "@/lib/graphics/layers/recipe";
import { parseGraphicRecipe } from "@/lib/graphics/recipe";
import { GraphicEditor, type SavedGraphic } from "./GraphicEditor";
import { LayerEditor } from "./layers/LayerEditor";
import { UseInEmailMenu } from "./UseInEmailMenu";

/*
  /content/graphic: the editor as a page. `edit` reopens a graphic (saving
  makes a new image, so emails that show the old one are untouched) and
  `from` starts a new one around an image from the library.
*/
export function GraphicWorkspace({ editAssetId, fromAssetId, isLayers = false }: { editAssetId: string | null; fromAssetId: string | null; isLayers?: boolean }) {
  const router = useRouter();
  const sessionId = useSessionId();
  const wantedId = editAssetId ?? fromAssetId;
  const assets = useQuery(api.assets.listForSession, sessionId === null || wantedId === null ? "skip" : { sessionId });
  const [saved, setSaved] = useState<SavedGraphic | null>(null);
  const isLoading = sessionId === null || (wantedId !== null && assets === undefined);
  const asset = assets?.find(({ _id }) => _id === wantedId);
  const recipe = editAssetId === null ? null : parseGraphicRecipe(asset?.graphicRecipe);
  const art = useMemo(() => (editAssetId === null ? null : parseLayeredArt(asset?.graphicRecipe)), [asset?.graphicRecipe, editAssetId]);
  const isNew = recipe === null && art === null;
  const isMissing = !isLoading && wantedId !== null && (asset === undefined || (editAssetId !== null && isNew));

  return (
    <div className="flex h-full min-h-0 flex-col max-lg:h-auto">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <Link href={CONTENT_PATH} className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <ChevronLeftIcon />
          Content Studio
        </Link>
        <span aria-hidden className="text-muted-foreground/50">
          /
        </span>
        <h1 className="truncate px-1 text-sm font-medium">{!isNew ? (asset?.name ?? "Graphic") : isLayers ? "New layered picture" : "New graphic"}</h1>
      </header>
      {isLoading ? (
        <LoadingState label="Opening…" className="flex-1 justify-center py-24" />
      ) : isMissing ? (
        <EmptyState title="That graphic isn't in your library" description="It may have been deleted, or it belongs to another account." className="m-10" />
      ) : art !== null || (isNew && isLayers) ? (
        <LayerEditor
          key={wantedId ?? "new"}
          sessionId={sessionId}
          initialArt={art}
          initialPhotoUrl={fromAssetId === null ? null : (asset?.url ?? null)}
          {...(asset?.alt === undefined ? {} : art === null ? { initialPhotoAlt: asset.alt } : { initialAlt: asset.alt })}
          saveLabel={art === null ? "Save picture" : "Save as new version"}
          onSaved={setSaved}
        />
      ) : (
        <GraphicEditor
          /*
            A new session for each graphic opened here.
          */
          key={wantedId ?? "new"}
          sessionId={sessionId}
          initialRecipe={recipe}
          initialProductUrl={fromAssetId === null ? null : (asset?.url ?? null)}
          saveLabel={recipe === null ? "Save graphic" : "Save as new version"}
          onSaved={setSaved}
        />
      )}
      <Dialog open={saved !== null} onOpenChange={(isOpen) => (isOpen ? undefined : setSaved(null))}>
        <DialogContent size="form" data-testid="graphic-saved">
          <DialogHeader>
            <DialogTitle>Saved to Content Studio</DialogTitle>
            <DialogDescription>You can reopen it and change anything. Emails keep the version you put in them.</DialogDescription>
          </DialogHeader>
          {saved === null || sessionId === null ? null : (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={saved.url} alt={saved.alt} className="mx-auto max-h-[50vh] max-w-full rounded-lg border" />
              <DialogFooter>
                <Button variant="outline" onClick={() => router.push(CONTENT_PATH)}>
                  See all content
                </Button>
                <UseInEmailMenu sessionId={sessionId} image={{ url: saved.url, name: saved.alt, alt: saved.alt }} trigger={<Button />}>
                  <MailIcon />
                  Use in email
                </UseInEmailMenu>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

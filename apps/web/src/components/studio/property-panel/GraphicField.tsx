"use client";

import { useMemo, useState } from "react";
import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { LayersIcon, ShapesIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEditorStore } from "@/lib/editor-store";
import { parseLayeredArt } from "@/lib/graphics/layers/recipe";
import { parseGraphicRecipe } from "@/lib/graphics/recipe";

/*
  Make a graphic from an email's image, or reopen the one it already shows.
  Saving keeps the new picture in the Content Studio and puts it in this
  block as one undoable step.

  The editor loads on first open: its font parser is not needed to edit an
  email.
*/

const GraphicEditor = dynamic(() => import("@/components/content/GraphicEditor").then((module) => module.GraphicEditor), { ssr: false });

const LayerEditor = dynamic(() => import("@/components/content/layers/LayerEditor").then((module) => module.LayerEditor), { ssr: false });

/*
  A placeholder is not a product worth showing.
*/
function isRealImage(src: string | undefined): src is string {
  return src !== undefined && /^https?:\/\//.test(src) && !src.includes("placehold.co");
}

export function GraphicField({ src, alt, onCommit }: { src: string | undefined; alt?: string; onCommit: (image: { src: string; alt: string }) => void }) {
  const sessionId = useEditorStore((state) => state.authorId);
  const documentId = useEditorStore((state) => state.documentId);
  const [openEditor, setOpenEditor] = useState<"graphic" | "layers" | null>(null);
  const savedRecipe = useQuery(api.assets.getGraphicRecipeByUrl, sessionId === null || !isRealImage(src) ? "skip" : { sessionId, url: src });
  const recipe = parseGraphicRecipe(savedRecipe);
  const art = useMemo(() => parseLayeredArt(savedRecipe), [savedRecipe]);
  const graphicLabel = recipe === null ? "Make a graphic" : "Edit graphic";
  const layersLabel = art === null ? "Tilt and layer" : "Edit layers";
  const label = openEditor === "layers" ? layersLabel : graphicLabel;
  const isDisabled = sessionId === null || (isRealImage(src) && savedRecipe === undefined);
  const editorProps = {
    documentId,
    saveLabel: "Save to email",
    secondaryAction: <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>,
    onSaved: ({ url, alt: savedAlt }: { url: string; alt: string }) => {
      onCommit({ src: url, alt: savedAlt });
      setOpenEditor(null);
    },
  };

  return (
    <>
      {art !== null ? null : (
        <Button
          type="button"
          variant={recipe === null ? "outline" : "soft"}
          size="sm"
          className={recipe === null ? "min-w-0" : "col-span-2 min-w-0"}
          disabled={isDisabled}
          title={recipe === null ? "Lay out this image with a headline and your logo" : "Change the words, layout or product"}
          data-testid="image-panel-graphic"
          onClick={() => setOpenEditor("graphic")}
        >
          <ShapesIcon />
          {graphicLabel}
        </Button>
      )}
      {recipe !== null ? null : (
        <Button
          type="button"
          variant={art === null ? "outline" : "soft"}
          size="sm"
          className={art === null ? "min-w-0" : "col-span-2 min-w-0"}
          disabled={isDisabled}
          title={art === null ? "Stack words, shapes and photos at any angle" : "Change the words, shapes and photos in this picture"}
          data-testid="image-panel-layers"
          onClick={() => setOpenEditor("layers")}
        >
          <LayersIcon />
          {layersLabel}
        </Button>
      )}
      <Dialog open={openEditor !== null} onOpenChange={(isOpen) => (isOpen ? undefined : setOpenEditor(null))}>
        <DialogContent size="workspace" className="flex h-[min(88vh,56rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(82rem,calc(100%-4rem))]" data-testid="graphic-dialog">
          <DialogHeader className="shrink-0 border-b px-4 py-3">
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription className="sr-only">{openEditor === "layers" ? "Stack words, shapes and photos, then save them as one picture." : "Pick a layout, write the words and place the product."}</DialogDescription>
          </DialogHeader>
          {sessionId === null ? null : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
              {openEditor === "layers" ? (
                <LayerEditor sessionId={sessionId} initialArt={art} initialPhotoUrl={isRealImage(src) ? src : null} {...(alt === undefined ? {} : art === null ? { initialPhotoAlt: alt } : { initialAlt: alt })} {...editorProps} />
              ) : (
                <GraphicEditor sessionId={sessionId} initialRecipe={recipe} initialProductUrl={isRealImage(src) ? src : null} {...editorProps} />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

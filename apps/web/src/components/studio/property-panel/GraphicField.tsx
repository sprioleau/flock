"use client";

import { useState } from "react";
import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { ShapesIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEditorStore } from "@/lib/editor-store";
import { parseGraphicRecipe } from "@/lib/graphics/recipe";

/*
  Make a graphic from an email's image, or reopen the one it already shows.
  Saving keeps the new picture in the Content Studio and puts it in this
  block as one undoable step.

  The editor loads on first open: its font parser is not needed to edit an
  email.
*/

const GraphicEditor = dynamic(() => import("@/components/content/GraphicEditor").then((module) => module.GraphicEditor), { ssr: false });

/*
  A placeholder is not a product worth showing.
*/
function isRealImage(src: string | undefined): src is string {
  return src !== undefined && /^https?:\/\//.test(src) && !src.includes("placehold.co");
}

export function GraphicField({ src, onCommit }: { src: string | undefined; onCommit: (image: { src: string; alt: string }) => void }) {
  const sessionId = useEditorStore((state) => state.authorId);
  const documentId = useEditorStore((state) => state.documentId);
  const [isOpen, setIsOpen] = useState(false);
  const savedRecipe = useQuery(api.assets.getGraphicRecipeByUrl, sessionId === null || !isRealImage(src) ? "skip" : { sessionId, url: src });
  const recipe = parseGraphicRecipe(savedRecipe);
  const label = recipe === null ? "Make a graphic" : "Edit graphic";

  return (
    <>
      <Button
        type="button"
        variant={recipe === null ? "outline" : "soft"}
        size="sm"
        className="col-span-2 min-w-0"
        disabled={sessionId === null || (isRealImage(src) && savedRecipe === undefined)}
        title={recipe === null ? "Lay out this image with a headline and your logo" : "Change the words, layout or product"}
        data-testid="image-panel-graphic"
        onClick={() => setIsOpen(true)}
      >
        <ShapesIcon />
        {label}
      </Button>
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent size="workspace" className="flex h-[min(88vh,56rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(82rem,calc(100%-4rem))]" data-testid="graphic-dialog">
          <DialogHeader className="shrink-0 border-b px-4 py-3">
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription className="sr-only">Pick a layout, write the words and place the product.</DialogDescription>
          </DialogHeader>
          {sessionId === null ? null : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
              <GraphicEditor
                sessionId={sessionId}
                documentId={documentId}
                initialRecipe={recipe}
                initialProductUrl={isRealImage(src) ? src : null}
                saveLabel="Save to email"
                secondaryAction={<DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>}
                onSaved={({ url, alt }) => {
                  onCommit({ src: url, alt });
                  setIsOpen(false);
                }}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

"use client";

import { XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/*
  What sits behind the image on the lightbox stage. "transparent" is the
  checkerboard the clicked tile showed; "light" and "dark" are fixed
  off-white and dark gray stages (the same in both themes), so a black or a
  white logo always has one background it reads against.
*/
export type LightboxBackdrop = "transparent" | "light" | "dark";

export const LIGHTBOX_BACKDROP_OPTIONS: { value: LightboxBackdrop; label: string }[] = [
  { value: "transparent", label: "Transparent" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/*
  The stage's background classes for a backdrop choice. `tone` is the
  checkerboard of the tile that was clicked: dark checks for a logo made for
  dark backgrounds, light checks otherwise.
*/
export function getLightboxStageClassName({
  backdrop,
  tone,
}: {
  backdrop: LightboxBackdrop | null;
  tone: "light" | "dark";
}): string {
  if (backdrop === "light") {
    return "bg-[oklch(0.96_0.003_95)]";
  }
  if (backdrop === "dark") {
    return "bg-[oklch(0.269_0_0)]";
  }
  if (backdrop === "transparent") {
    return tone === "dark" ? "transparency-checkerboard-dark" : "transparency-checkerboard";
  }
  return "bg-muted";
}

/*
  A minimal image lightbox built on the app's Dialog primitives: a dimmed
  full-viewport layer with a large contain-fit image on a muted stage, plus
  the standard dismiss affordances — click anywhere off the image, the X
  button, or Escape.

  The popup itself IS the full-screen dimmed layer (not the dialog backdrop):
  base-ui renders a single shared backdrop for nested dialogs and ignores
  presses on the parent's backdrop, so a nested lightbox must own its
  click-out surface to dismiss reliably from inside another dialog.

  Controlled by the caller — render one instance and point it at whichever
  image was selected. `title` doubles as the visible caption and the image's
  alt text.

  `transparencyTone` marks an image that may be transparent (a logo, an
  SVG/PNG): the stage then opens on the same checkerboard the clicked tile
  showed, with a Transparent / Light / Dark switcher so a dark logo can be
  checked on a light stage and a white one on a dark stage. Leave it out for
  photos: they keep the plain muted stage and no switcher.
*/
export function ImageLightbox({
  isOpen,
  onOpenChange,
  imageUrl,
  title,
  transparencyTone,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  imageUrl: string | null;
  title: string;
  transparencyTone?: "light" | "dark";
}) {
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex h-dvh max-h-none w-screen max-w-none cursor-zoom-out flex-col items-center justify-center gap-4 rounded-none bg-black/60 p-6 ring-0 sm:max-w-none"
        onClick={(event) => {
          /*
            Only clicks on the dimmed layer itself dismiss — clicks on the
            image, caption, or close button land on those elements instead.
          */
          if (event.target === event.currentTarget) {
            onOpenChange(false);
          }
        }}
        data-testid="image-lightbox"
      >
        <DialogTitle className="cursor-default rounded-full bg-background/90 px-3 py-1 text-sm font-medium shadow-sm backdrop-blur-sm">
          {title}
        </DialogTitle>
        {imageUrl !== null && (
          /*
            Keyed by the image so every open starts back on the checkerboard,
            the way the clicked tile looked.
          */
          <LightboxStage
            key={imageUrl}
            imageUrl={imageUrl}
            title={title}
            transparencyTone={transparencyTone}
          />
        )}
        <DialogClose
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-4 right-4 cursor-pointer bg-background/80 backdrop-blur-sm hover:bg-background"
            />
          }
        >
          <XIcon />
          <span className="sr-only">Close</span>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}

/*
  The image on its stage, plus the backdrop switcher when the image may be
  transparent. Exported for tests; ImageLightbox is the public component.
*/
export function LightboxStage({
  imageUrl,
  title,
  transparencyTone,
  initialBackdrop = "transparent",
}: {
  imageUrl: string;
  title: string;
  transparencyTone?: "light" | "dark";
  initialBackdrop?: LightboxBackdrop;
}) {
  const [backdrop, setBackdrop] = useState<LightboxBackdrop>(initialBackdrop);
  const hasSwitcher = transparencyTone !== undefined;
  return (
    <>
      <div
        className={cn(
          "flex max-h-[78vh] w-full max-w-3xl cursor-default items-center justify-center overflow-hidden rounded-xl shadow-lg",
          /*
            A logo gets room to breathe so it never touches the stage edge.
          */
          hasSwitcher ? "p-10" : "p-4",
          getLightboxStageClassName({
            backdrop: hasSwitcher ? backdrop : null,
            tone: transparencyTone ?? "light",
          }),
        )}
        data-testid="image-lightbox-stage"
        data-backdrop={hasSwitcher ? backdrop : undefined}
      >
        {/*
          Plain <img> on purpose: arbitrary external hosts and data:
          URIs — next/image can't optimize either.
        */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          alt={title}
          className="max-h-[70vh] w-full object-contain"
          data-testid="image-lightbox-image"
        />
      </div>
      {hasSwitcher && (
        <ToggleGroup
          aria-label="Background"
          spacing={1}
          className="cursor-default rounded-lg border bg-background/95 p-1 shadow-sm backdrop-blur-sm"
          value={[backdrop]}
          onValueChange={(groupValue: string[]) => {
            const next = LIGHTBOX_BACKDROP_OPTIONS.find((option) => option.value === groupValue[0]);
            /*
              Pressing the active segment again would empty the group; keep
              the current choice instead.
            */
            if (next !== undefined) {
              setBackdrop(next.value);
            }
          }}
        >
          {LIGHTBOX_BACKDROP_OPTIONS.map((option) => (
            <ToggleGroupItem
              key={option.value}
              value={option.value}
              size="sm"
              className="cursor-pointer px-3 text-xs text-muted-foreground aria-pressed:bg-foreground aria-pressed:text-background hover:aria-pressed:bg-foreground hover:aria-pressed:text-background"
            >
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
    </>
  );
}

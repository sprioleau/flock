"use client";

import { XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TransparentImagePreview } from "@/components/ui/transparent-image-preview";
import { cn } from "@/lib/utils";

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

  `transparencyTone` is for an image that may be transparent (a logo): the
  stage then opens on the same checkerboard as the tile that was clicked
  (light or dark checks) and a Background control below it switches to a
  plain off-white or dark gray, so a black wordmark or a white one can both
  be checked. It goes back to Transparent every time the lightbox opens.
  Without it the stage is the plain muted one (photos).
*/

export type LightboxBackground = "transparent" | "light" | "dark";

export const LIGHTBOX_BACKGROUND_OPTIONS: readonly { value: LightboxBackground; label: string }[] = [
  { value: "transparent", label: "Transparent" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/*
  Fixed colors, not theme tokens: the point is to see the image on a known
  light or dark surface whichever theme the app is in. Light is an
  off-white; Dark is the dark gray the stage used before (dark-theme muted).
*/
const STAGE_BACKGROUND_CLASSNAME: Record<Exclude<LightboxBackground, "transparent">, string> = {
  light: "bg-[#f4f4f2]",
  dark: "bg-neutral-800",
};

function isLightboxBackground(value: unknown): value is LightboxBackground {
  return LIGHTBOX_BACKGROUND_OPTIONS.some((option) => option.value === value);
}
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
  /*
    Set for an image that may be transparent: the checks the clicked tile
    used. Turns on the Background control.
  */
  transparencyTone?: "light" | "dark";
}) {
  const [background, setBackground] = useState<LightboxBackground>("transparent");
  /*
    Back to Transparent on every open (and when it is pointed at another
    image), adjusted during render rather than in an effect.
  */
  const openedImageKey = isOpen ? imageUrl : null;
  const [lastOpenedImageKey, setLastOpenedImageKey] = useState(openedImageKey);
  if (openedImageKey !== lastOpenedImageKey) {
    setLastOpenedImageKey(openedImageKey);
    setBackground("transparent");
  }
  const hasBackgroundPicker = transparencyTone !== undefined;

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
        {imageUrl !== null && !hasBackgroundPicker && (
          <div className="flex max-h-[78vh] w-full max-w-3xl cursor-default items-center justify-center overflow-hidden rounded-xl bg-muted p-4 shadow-lg">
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
        )}
        {imageUrl !== null && hasBackgroundPicker && (
          <>
            <TransparentImagePreview
              src={imageUrl}
              alt={title}
              tone={transparencyTone}
              hasCheckerboard={background === "transparent"}
              className={cn(
                "flex max-h-[72vh] w-full max-w-3xl cursor-default rounded-xl p-6 shadow-lg",
                background !== "transparent" && STAGE_BACKGROUND_CLASSNAME[background],
              )}
              imageClassName="max-h-[64vh] w-full object-contain"
              imageTestId="image-lightbox-image"
            />
            <div
              className="cursor-default rounded-lg bg-background/90 p-1 shadow-sm backdrop-blur-sm"
              data-testid="image-lightbox-background"
              data-background={background}
            >
              <ToggleGroup
                aria-label="Background"
                variant="outline"
                size="sm"
                spacing={0}
                value={[background]}
                onValueChange={(values: string[]) => {
                  const next = values[0];
                  if (isLightboxBackground(next)) {
                    setBackground(next);
                  }
                }}
              >
                {LIGHTBOX_BACKGROUND_OPTIONS.map((option) => (
                  <ToggleGroupItem
                    key={option.value}
                    value={option.value}
                    aria-label={`${option.label} background`}
                    className="cursor-pointer px-3"
                  >
                    {option.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </>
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

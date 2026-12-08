"use client";

import { ImageIcon } from "lucide-react";
import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { ThumbnailPicker } from "./ThumbnailPicker";
import { useThumbnailOwner } from "./use-thumbnail-owner";

/*
  Anything on the canvas that is not empty background: draft frames and
  every block inside them, and any control. A right-click there keeps the
  browser's own menu.
*/
const NON_BACKGROUND_SELECTOR = [
  "[data-testid='draft-frame']",
  "[data-block-id]",
  "button",
  "a",
  "input",
  "textarea",
  "select",
  "[contenteditable='true']",
  "[role='menuitem']",
  "[role='dialog']",
].join(", ");

/*
  Whether a right-click landed on the empty canvas around the drafts. Events
  from portals bubble through React into this wrapper, so the target must
  also really sit inside it in the page.
*/
function getIsCanvasBackgroundTarget(container: Element, target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    container.contains(target) &&
    target.closest(NON_BACKGROUND_SELECTOR) === null
  );
}

/*
  Wraps the studio canvas and gives its empty background a small right-click
  menu with "Set thumbnail…". Never opens over a draft or a block, and only
  for the canvas owner (everyone else keeps the browser's own menu). The
  wrapper uses display: contents, so it adds no box of its own and leaves the
  canvas's layout untouched.
*/
export function CanvasBackgroundContextMenu({ children }: { children: React.ReactNode }) {
  const { isOwner } = useThumbnailOwner();
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  function handleContextMenu(event: React.MouseEvent<HTMLDivElement>): void {
    if (!isOwner || !getIsCanvasBackgroundTarget(event.currentTarget, event.target)) {
      return;
    }
    event.preventDefault();
    setMenuPoint({ x: event.clientX, y: event.clientY });
  }

  return (
    <>
      <div className="contents" onContextMenu={handleContextMenu}>
        {children}
      </div>
      {isOwner ? (
        <>
          <DropdownMenu
            open={menuPoint !== null}
            onOpenChange={(isOpen) => {
              if (!isOpen) {
                setMenuPoint(null);
              }
            }}
          >
            <DropdownMenuContent
              anchor={
                menuPoint === null
                  ? null
                  : {
                      getBoundingClientRect: () =>
                        DOMRect.fromRect({ x: menuPoint.x, y: menuPoint.y, width: 0, height: 0 }),
                    }
              }
              side="bottom"
              align="start"
              sideOffset={2}
              className="w-48"
              data-testid="canvas-background-menu"
            >
              <DropdownMenuItem
                onClick={() => {
                  /*
                    Deferred past the menu's close and focus return so the
                    dialog keeps focus once it opens.
                  */
                  setTimeout(() => setIsPickerOpen(true), 0);
                }}
              >
                <ImageIcon /> Set thumbnail…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ThumbnailPicker isOpen={isPickerOpen} onOpenChange={setIsPickerOpen} />
        </>
      ) : null}
    </>
  );
}

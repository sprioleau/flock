"use client"

import * as React from "react"
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

/*
  shadcn Sheet on the Base UI Dialog primitive (same idiom as ui/dialog.tsx):
  a side-anchored drawer. Pass `modal={false}` on <Sheet> and
  `hasOverlay={false}` on <SheetContent> for a non-blocking panel that leaves
  the rest of the app interactive while open.
*/

function Sheet({ ...props }: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

const SHEET_SIDE_CLASSES = {
  right:
    "inset-y-0 right-0 h-full border-l data-open:slide-in-from-right data-closed:slide-out-to-right",
  left: "inset-y-0 left-0 h-full border-r data-open:slide-in-from-left data-closed:slide-out-to-left",
  top: "inset-x-0 top-0 border-b data-open:slide-in-from-top data-closed:slide-out-to-top",
  bottom:
    "inset-x-0 bottom-0 border-t data-open:slide-in-from-bottom data-closed:slide-out-to-bottom",
} as const

/*
  Two sheet widths: panel for side tools that sit next to the canvas
  (history, replay) and wide for workspaces that need room (brand kit).
  Only applies to left and right sheets.
*/
const SHEET_SIZE_CLASSES = {
  panel: "w-[26rem] max-w-[calc(100vw-2rem)]",
  wide: "w-[min(48rem,calc(100vw-2rem))]",
} as const

type SheetSize = keyof typeof SHEET_SIZE_CLASSES

/*
  Lets SheetHeader put the close button in its trailing slot; the fallback
  corner close hides itself when a header owns it.
*/
const SheetCloseSlotContext = React.createContext(false)

function SheetCloseButton({ className }: { className?: string }) {
  return (
    <SheetPrimitive.Close
      data-slot="sheet-close"
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn(
            "shrink-0 text-muted-foreground hover:text-foreground",
            className
          )}
        />
      }
    >
      <XIcon />
      <span className="sr-only">Close</span>
    </SheetPrimitive.Close>
  )
}

function SheetContent({
  className,
  children,
  side = "right",
  size,
  hasOverlay = true,
  showCloseButton = true,
  ...props
}: SheetPrimitive.Popup.Props & {
  side?: keyof typeof SHEET_SIDE_CLASSES
  size?: SheetSize
  /*
    Render the dimming backdrop (turn off for non-modal panels).
  */
  hasOverlay?: boolean
  showCloseButton?: boolean
}) {
  const isVertical = side === "left" || side === "right"
  return (
    <SheetPortal>
      {hasOverlay && <SheetOverlay />}
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        data-size={size}
        className={cn(
          "group/sheet-content fixed z-50 flex flex-col bg-background text-sm shadow-lg ring-1 ring-foreground/10 outline-none duration-200 data-open:animate-in data-closed:animate-out",
          SHEET_SIDE_CLASSES[side],
          size && isVertical ? SHEET_SIZE_CLASSES[size] : null,
          className
        )}
        {...props}
      >
        <SheetCloseSlotContext.Provider value={showCloseButton}>
          {children}
        </SheetCloseSlotContext.Provider>
        {showCloseButton && (
          <SheetCloseButton className="absolute top-3 right-3 group-has-[[data-header-close]]/sheet-content:hidden" />
        )}
      </SheetPrimitive.Popup>
    </SheetPortal>
  )
}

/*
  Same header as dialogs: title and description, then actions, then close
  in one row. Header and SheetBody share the 24px inset.
*/
function SheetHeader({
  className,
  children,
  actions,
  ...props
}: React.ComponentProps<"div"> & {
  actions?: React.ReactNode
}) {
  const shouldShowClose = React.useContext(SheetCloseSlotContext)
  return (
    <div
      data-slot="sheet-header"
      data-header-close={shouldShowClose ? "" : undefined}
      className={cn("flex shrink-0 items-start gap-3 border-b px-6 py-4", className)}
      {...props}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-1">{children}</div>
      {actions || shouldShowClose ? (
        <div className="-mr-1.5 flex shrink-0 items-center gap-1.5">
          {actions}
          {shouldShowClose ? <SheetCloseButton /> : null}
        </div>
      ) : null}
    </div>
  )
}

/*
  Scrolling body with the same inset on both sides as the header.
*/
function SheetBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-body"
      className={cn(
        "min-h-0 flex-1 overflow-y-auto px-6 py-4 [scrollbar-gutter:stable_both-edges]",
        className
      )}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn(
        "mt-auto flex shrink-0 flex-col-reverse gap-2 border-t px-6 py-4 sm:flex-row sm:items-center sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("font-heading text-base leading-none font-medium", className)}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetOverlay,
  SheetPortal,
  SheetTitle,
  SheetTrigger,
}
export type { SheetSize }

"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

/*
  Three dialog sizes so the same kind of task always opens at the same size:
  confirm for yes/no questions, form for short forms and lists, workspace for
  split views and previews. Each size bakes in its own inset (16px for
  confirms, 24px for the larger two) so header, body and footer share one edge.
*/
const DIALOG_SIZE_CLASSES = {
  confirm: "sm:max-w-md [--dialog-inset:1rem]",
  form: "sm:max-w-xl [--dialog-inset:1.5rem]",
  workspace:
    "max-h-[min(88vh,56rem)] sm:max-w-[min(64rem,calc(100%-4rem))] [--dialog-inset:1.5rem]",
} as const

type DialogSize = keyof typeof DIALOG_SIZE_CLASSES

/*
  Lets DialogHeader put the close button in its trailing slot. When a header
  renders the close, the fallback corner close on the popup hides itself.
*/
const DialogCloseSlotContext = React.createContext(false)

/*
  One close control for every dialog and sheet: same icon, same size, same
  ghost style.
*/
function OverlayCloseButton({
  className,
  ...props
}: DialogPrimitive.Close.Props) {
  return (
    <DialogPrimitive.Close
      data-slot="dialog-close"
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn("shrink-0 text-muted-foreground hover:text-foreground", className)}
        />
      }
      {...props}
    >
      <XIcon />
      <span className="sr-only">Close</span>
    </DialogPrimitive.Close>
  )
}

function DialogContent({
  className,
  children,
  size = "confirm",
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  size?: DialogSize
  showCloseButton?: boolean
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        data-size={size}
        className={cn(
          "group/dialog-content fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-(--dialog-inset) text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          DIALOG_SIZE_CLASSES[size],
          className
        )}
        {...props}
      >
        <DialogCloseSlotContext.Provider value={showCloseButton}>
          {children}
        </DialogCloseSlotContext.Provider>
        {showCloseButton && (
          <OverlayCloseButton className="absolute top-3 right-3 group-has-[[data-header-close]]/dialog-content:hidden" />
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

/*
  The one overlay header: title and description on the left, then optional
  actions, then close, all in one row at the right.
*/
function DialogHeader({
  className,
  children,
  actions,
  ...props
}: React.ComponentProps<"div"> & {
  actions?: React.ReactNode
}) {
  const shouldShowClose = React.useContext(DialogCloseSlotContext)
  if (!shouldShowClose && !actions) {
    return (
      <div
        data-slot="dialog-header"
        className={cn("flex flex-col gap-2", className)}
        {...props}
      >
        {children}
      </div>
    )
  }
  return (
    <div
      data-slot="dialog-header"
      data-header-close={shouldShowClose ? "" : undefined}
      className={cn("flex items-start gap-3", className)}
      {...props}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">{children}</div>
      <div className="-mr-1.5 flex shrink-0 items-center gap-1.5">
        {actions}
        {shouldShowClose ? <OverlayCloseButton /> : null}
      </div>
    </div>
  )
}

/*
  Actions right aligned with the primary last. Use an outline button for
  Cancel. `leading` holds a short note pinned to the left of the band.
*/
function DialogFooter({
  className,
  showCloseButton = false,
  leading,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
  leading?: React.ReactNode
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-(--dialog-inset) -mb-(--dialog-inset) flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 px-(--dialog-inset) py-4 sm:flex-row sm:items-center sm:justify-end",
        className
      )}
      {...props}
    >
      {leading ? (
        <div className="min-w-0 text-xs text-muted-foreground sm:mr-auto">
          {leading}
        </div>
      ) : null}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
      {children}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base leading-none font-medium",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  OverlayCloseButton,
}
export type { DialogSize }

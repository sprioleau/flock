"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/*
  App-wide toast system: an imperative `toast.success("…")` API callable from
  anywhere (no hook or context needed — a module-level store bridges into
  React via useSyncExternalStore), rendered by the single `<Toaster />`
  mounted in the root layout. Toasts slide down from the top centre of the
  viewport, auto-dismiss, and come in success / error / warning / info
  variants with a semantic icon + color (tokens only, so dark mode is free).
*/

export type ToastVariant = "success" | "error" | "warning" | "info";

export interface ToastOptions {
  /*
    Optional smaller second line under the message.
  */
  description?: string;
  /*
    Auto-dismiss delay. Defaults to 4 seconds.
  */
  durationMs?: number;
  /*
    One button beside the message, e.g. Undo. Pressing it runs `onClick`
    and dismisses the toast.
  */
  action?: ToastAction;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastRecord {
  id: number;
  variant: ToastVariant;
  message: string;
  description?: string;
  durationMs: number;
  action?: ToastAction;
}

const DEFAULT_TOAST_DURATION_MS = 4000;
const TOAST_EXIT_ANIMATION_MS = 200;

/*
  ---------------------------------------------------------------------------
  Module-level store (imperative API → React via useSyncExternalStore).
  ---------------------------------------------------------------------------
*/

let toastRecords: readonly ToastRecord[] = [];
let nextToastId = 1;
const storeListeners = new Set<() => void>();

function emitToastsChanged(): void {
  for (const listener of storeListeners) {
    listener();
  }
}

function subscribeToToasts(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => storeListeners.delete(listener);
}

function getToastsSnapshot(): readonly ToastRecord[] {
  return toastRecords;
}

const EMPTY_TOASTS: readonly ToastRecord[] = [];
function getServerToastsSnapshot(): readonly ToastRecord[] {
  return EMPTY_TOASTS;
}

function addToast({
  variant,
  message,
  options,
}: {
  variant: ToastVariant;
  message: string;
  options?: ToastOptions;
}): number {
  const record: ToastRecord = {
    id: nextToastId++,
    variant,
    message,
    ...(options?.description === undefined ? {} : { description: options.description }),
    ...(options?.action === undefined ? {} : { action: options.action }),
    durationMs: options?.durationMs ?? DEFAULT_TOAST_DURATION_MS,
  };
  toastRecords = [...toastRecords, record];
  emitToastsChanged();
  return record.id;
}

function removeToast(toastId: number): void {
  if (!toastRecords.some((record) => record.id === toastId)) {
    return;
  }
  toastRecords = toastRecords.filter((record) => record.id !== toastId);
  emitToastsChanged();
}

/*
  Show a toast. Returns the toast id (rarely needed — toasts auto-dismiss).

    toast.success("Section saved");
    toast.error("Couldn't send the test email", { description: reason });
*/
export const toast = {
  success: (message: string, options?: ToastOptions): number =>
    addToast({ variant: "success", message, options }),
  error: (message: string, options?: ToastOptions): number =>
    addToast({ variant: "error", message, options }),
  warning: (message: string, options?: ToastOptions): number =>
    addToast({ variant: "warning", message, options }),
  info: (message: string, options?: ToastOptions): number =>
    addToast({ variant: "info", message, options }),
};

/*
  ---------------------------------------------------------------------------
  Rendering.
  ---------------------------------------------------------------------------
*/

/*
  Each variant tints its border and sits its icon in a soft round badge of
  the same colour, so a success or an error reads at a glance from across
  the screen instead of as one more grey card.
*/
const VARIANT_PRESENTATION: Record<
  ToastVariant,
  { Icon: typeof CircleCheckIcon; iconClassName: string; borderClassName: string }
> = {
  success: { Icon: CircleCheckIcon, iconClassName: "bg-success/15 text-success", borderClassName: "border-success/40" },
  error: { Icon: CircleAlertIcon, iconClassName: "bg-destructive/15 text-destructive", borderClassName: "border-destructive/40" },
  warning: { Icon: TriangleAlertIcon, iconClassName: "bg-warning/15 text-warning", borderClassName: "border-warning/40" },
  info: { Icon: InfoIcon, iconClassName: "bg-info/15 text-info", borderClassName: "border-info/40" },
};

/*
  The single toast viewport — mount ONCE in the root layout. Pinned to the
  top centre of the viewport, clear of dialog footers and their buttons;
  stacks downward when several toasts are live. The region itself is click-through (pointer-events-none)
  so it never blocks the UI underneath.
*/
export function Toaster() {
  const liveToasts = useSyncExternalStore(
    subscribeToToasts,
    getToastsSnapshot,
    getServerToastsSnapshot,
  );

  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      role="region"
      className="pointer-events-none fixed inset-x-0 top-0 z-[100] flex flex-col items-center gap-2 px-4 pt-3"
      data-testid="toaster"
    >
      {liveToasts.map((record) => (
        <ToastItem key={record.id} record={record} />
      ))}
    </div>
  );
}

function ToastItem({ record }: { record: ToastRecord }) {
  /*
    Two-phase dismissal: mark leaving (plays the slide-out), then remove
    from the store once the exit animation has run.
  */
  const [isLeaving, setIsLeaving] = useState(false);

  useEffect(() => {
    const hideTimer = window.setTimeout(() => setIsLeaving(true), record.durationMs);
    return () => window.clearTimeout(hideTimer);
  }, [record.durationMs]);

  useEffect(() => {
    if (!isLeaving) {
      return;
    }
    const removeTimer = window.setTimeout(() => removeToast(record.id), TOAST_EXIT_ANIMATION_MS);
    return () => window.clearTimeout(removeTimer);
  }, [isLeaving, record.id]);

  const { Icon, iconClassName, borderClassName } = VARIANT_PRESENTATION[record.variant];

  return (
    <div
      role="status"
      className={cn(
        "pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-xl border bg-popover py-3 pr-3 pl-3 text-popover-foreground shadow-xl",
        borderClassName,
        isLeaving
          ? "animate-out fade-out slide-out-to-top-4 duration-200 fill-mode-forwards"
          : "animate-in fade-in slide-in-from-top-4 duration-300",
      )}
      data-testid={`toast-${record.variant}`}
    >
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", iconClassName)}>
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-snug">{record.message}</p>
        {record.description !== undefined && (
          <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{record.description}</p>
        )}
      </div>
      {record.action !== undefined && (
        <button
          type="button"
          onClick={() => {
            record.action?.onClick();
            setIsLeaving(true);
          }}
          className="shrink-0 cursor-pointer rounded-md border bg-background px-2.5 py-1 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {record.action.label}
        </button>
      )}
      <button
        type="button"
        onClick={() => setIsLeaving(true)}
        aria-label="Dismiss notification"
        className="shrink-0 cursor-pointer self-start rounded-sm p-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <XIcon className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

import type { ReactNode } from "react"
import { CircleAlert, LoaderCircle, type LucideIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/*
  One look for the three async states: an error you can retry, an empty
  section and something still loading. Loading never borrows the empty box
  style, so the two can't be confused.
*/

interface InlineErrorProps {
  title?: ReactNode
  children?: ReactNode
  onRetry?: () => void
  retryLabel?: string
  className?: string
}

function InlineError({
  title,
  children,
  onRetry,
  retryLabel = "Try again",
  className,
}: InlineErrorProps) {
  return (
    <div
      role="alert"
      data-slot="inline-error"
      className={cn(
        "flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm text-foreground",
        className
      )}
    >
      <CircleAlert
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-destructive"
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? <div>{children}</div> : null}
      </div>
      {onRetry ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="-my-0.5 shrink-0"
          onClick={() => onRetry()}
        >
          {retryLabel}
        </Button>
      ) : null}
    </div>
  )
}

interface EmptyStateProps {
  icon?: LucideIcon
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  align?: "center" | "start"
  className?: string
}

function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  align = "center",
  className,
}: EmptyStateProps) {
  const isCentered = align === "center"
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "flex flex-col gap-2 rounded-lg border border-dashed border-border px-4 py-6 text-sm",
        isCentered ? "items-center text-center" : "items-start text-left",
        className
      )}
    >
      {Icon ? (
        <Icon aria-hidden="true" className="size-5 text-muted-foreground" />
      ) : null}
      <p className="font-medium text-foreground">{title}</p>
      {description ? (
        <p className="max-w-prose text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  )
}

interface LoadingStateProps {
  label?: string
  rows?: number
  className?: string
}

function LoadingState({ label = "Loading…", rows, className }: LoadingStateProps) {
  if (rows && rows > 0) {
    return (
      <div
        role="status"
        aria-label={label}
        data-slot="loading-state"
        className={cn("space-y-2", className)}
      >
        {Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            aria-hidden="true"
            className="h-9 animate-pulse rounded-lg bg-muted"
          />
        ))}
      </div>
    )
  }
  return (
    <div
      role="status"
      data-slot="loading-state"
      className={cn(
        "flex items-center gap-2 py-2 text-sm text-muted-foreground",
        className
      )}
    >
      <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
      <span>{label}</span>
    </div>
  )
}

export { InlineError, EmptyState, LoadingState }
export type { InlineErrorProps, EmptyStateProps, LoadingStateProps }

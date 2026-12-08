"use client";

import { Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type PageStatusAction =
  | { label: string; onClick: () => void }
  | { label: string; href: string };

/*
  A whole page that is either still getting ready or could not load: a
  centered icon, a title, a muted line and at most a primary plus an outline
  button. /start, app/error.tsx and app/global-error.tsx all use it, so every
  full-page failure in Flock looks the same.
*/
export function PageStatus({
  tone,
  title,
  description,
  primaryAction,
  secondaryAction,
  className,
}: {
  tone: "loading" | "error";
  title: string;
  description?: string;
  primaryAction?: PageStatusAction;
  secondaryAction?: PageStatusAction;
  className?: string;
}) {
  const isError = tone === "error";
  return (
    <div
      className={cn(
        "flex min-h-dvh w-full flex-col items-center justify-center gap-4 px-6 text-center",
        className,
      )}
      role={isError ? "alert" : "status"}
      aria-busy={isError ? undefined : true}
    >
      {isError ? (
        <TriangleAlertIcon className="size-8 text-destructive" aria-hidden />
      ) : (
        <Loader2Icon className="size-6 animate-spin text-muted-foreground" aria-hidden />
      )}
      <div className="flex max-w-sm flex-col gap-1">
        <p className={isError ? "text-base font-semibold text-foreground" : "text-sm text-muted-foreground"}>
          {title}
        </p>
        {description === undefined ? null : (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {primaryAction === undefined && secondaryAction === undefined ? null : (
        <div className="flex flex-wrap justify-center gap-2">
          {primaryAction === undefined ? null : <ActionButton action={primaryAction} variant="default" />}
          {secondaryAction === undefined ? null : (
            <ActionButton action={secondaryAction} variant="outline" />
          )}
        </div>
      )}
    </div>
  );
}

function ActionButton({
  action,
  variant,
}: {
  action: PageStatusAction;
  variant: "default" | "outline";
}) {
  if ("href" in action) {
    /*
      A plain anchor, not next/link: this also renders from global-error,
      where a full page load is the safer way out.
    */
    return (
      <Button variant={variant} nativeButton={false} render={<a href={action.href} />}>
        {action.label}
      </Button>
    );
  }
  return (
    <Button variant={variant} onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

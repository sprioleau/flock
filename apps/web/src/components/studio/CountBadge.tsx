import { cn } from "@/lib/utils";

/*
  The one count badge for icon buttons (the chat rail's pending suggestions,
  the open comments count). It sits INSIDE the button's top-right corner, so
  it never touches the window edge next to a rail, and it uses the badge
  type role. The parent button must be `relative`. Counts above 9 read "9+".
*/
interface CountBadgeProps {
  count: number;
  className?: string;
  "data-testid"?: string;
}

export function CountBadge({ count, className, "data-testid": testId }: CountBadgeProps) {
  if (count <= 0) {
    return null;
  }
  return (
    <span
      className={cn(
        "pointer-events-none absolute top-0 right-0 flex h-4 min-w-4 items-center justify-center",
        "rounded-full bg-primary px-1 type-badge leading-none text-primary-foreground ring-2 ring-background",
        className,
      )}
      data-testid={testId}
      aria-hidden
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}

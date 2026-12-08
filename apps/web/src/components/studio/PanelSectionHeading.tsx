import { cn } from "@/lib/utils";

/*
  The one group heading for side panels: the Blocks tab palette groups, the
  Properties tab field groups (Border, Padding) and similar. It uses the
  overline role so a group reads as a step above the field labels under it,
  which stay sentence case at text-xs.
*/
interface PanelSectionHeadingProps {
  as?: "h3" | "h4" | "p";
  className?: string;
  children: React.ReactNode;
}

export function PanelSectionHeading({ as: Tag = "h3", className, children }: PanelSectionHeadingProps) {
  return <Tag className={cn("type-overline text-muted-foreground", className)}>{children}</Tag>;
}

import type { SVGProps } from "react";
import { cn } from "@/lib/utils";

/*
  The transparency checkerboard as an icon, drawn on lucide's 24px grid
  with its 2px stroke so it sits beside lucide icons: a rounded frame with
  alternate cells filled. Lucide has no checkerboard of its own.
*/
export function CheckerboardIcon({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("lucide", className)}
      {...props}
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 5a2 2 0 0 1 2-2h4v6H3zM15 3h4a2 2 0 0 1 2 2v4h-6zM9 9h6v6H9zM3 15h6v6H5a2 2 0 0 1-2-2zM15 15h6v4a2 2 0 0 1-2 2h-4z" fill="currentColor" stroke="none" />
    </svg>
  );
}

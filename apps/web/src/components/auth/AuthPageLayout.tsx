import type { CSSProperties, ReactNode } from "react";
import { InteractiveLineGrid } from "@/components/ui/interactive-line-grid";
import { Logo } from "@/components/ui/logo";

/*
  The line grid fades out behind the centered column, so its swirl never
  strikes through the title or the card. Solid at the edges, clear in the
  middle.
*/
const GRID_MASK =
  "radial-gradient(ellipse 30rem 34rem at center, transparent 45%, black 100%)";
const GRID_MASK_STYLE: CSSProperties = { maskImage: GRID_MASK, WebkitMaskImage: GRID_MASK };

/*
  One layout for the pages that stand outside the app shell: /login and
  /override. Grid backdrop, the Flock mark, a 24px title, an optional
  description, the card and an optional footer, always in that order.
*/
export function AuthPageLayout({
  title,
  description,
  children,
  footer,
  width = "default",
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /*
    "wide" for a card that holds code, such as /mcp/connect's config
    snippets. Sign-in forms keep the narrow default.
  */
  width?: "default" | "wide";
}) {
  const columnClassName = width === "wide" ? "max-w-xl" : "max-w-sm";
  return (
    <div className="absolute inset-0 overflow-hidden">
      <div className="absolute inset-0" style={GRID_MASK_STYLE} aria-hidden>
        <InteractiveLineGrid />
      </div>
      {/*
        z-10 against the grid's z-0: both layers are positioned, so without
        explicit indices the card would sit on top only by DOM order.
      */}
      {/*
        justify-center-safe, not justify-center: a card taller than the
        window (the /mcp/connect config) would otherwise overflow upward,
        past the scroll origin, where no scrolling can reach it.
      */}
      <main className="relative z-10 flex h-full w-full flex-col items-center justify-center-safe gap-6 overflow-y-auto p-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <Logo variant="logomark" className="size-10 text-foreground" />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
          {description === undefined ? null : (
            <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
          )}
        </div>

        <div className={`w-full ${columnClassName} rounded-xl border border-border bg-card p-6 shadow-sm`}>
          {children}
        </div>

        {footer === undefined ? null : (
          <div className={`${columnClassName} text-center text-xs text-muted-foreground`}>{footer}</div>
        )}
      </main>
    </div>
  );
}

/*
  A real link in an auth page footer: underlined all the time, not only on
  hover, so it reads as a link next to plain helper text.
*/
export const AUTH_FOOTER_LINK_CLASS_NAME =
  "text-sm font-medium text-foreground underline underline-offset-4 decoration-foreground/40 hover:decoration-foreground";

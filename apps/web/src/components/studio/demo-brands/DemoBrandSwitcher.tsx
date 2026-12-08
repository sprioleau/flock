"use client";

import { useQuery } from "convex/react";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { api } from "@convex/_generated/api";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { START_PATH } from "@/lib/auth/config";
import { DEMO_BRANDS, findDemoBrand } from "@/lib/demo-brands";
import { useEditorStore } from "@/lib/editor-store";
import { cn } from "@/lib/utils";
import {
  CANVAS_PILL_SURFACE_CLASS_NAME,
  CanvasPillText,
  CanvasPillTile,
} from "../canvas-pill/CanvasPill";

/*
  "Viewing: Patagonia ▾" — swap the demo brand.

  Docked bottom-left of the canvas (CanvasCornerDock), and only on a
  demo-brand canvas: an ordinary canvas has no demo brand to swap. Same
  CanvasPill and the same title-over-detail order as the save card ("Patagonia"
  over "Demo brand"); on a narrow canvas it collapses to the brand mark. Picking another brand goes
  through /start?brand=…, which remembers the choice in the cookie, saves
  that brand's kit and reopens (or creates) that brand's canvas. Coming back
  to a brand returns to the same canvas, edits included.
*/
export function DemoBrandSwitcher() {
  const router = useRouter();
  const canvasId = useEditorStore((state) => state.canvasId);
  const demoBrandSlug = useQuery(
    api.demoBrands.getCanvasDemoBrand,
    canvasId !== null ? { canvasId } : "skip",
  );
  const activeBrand = typeof demoBrandSlug === "string" ? findDemoBrand(demoBrandSlug) : undefined;
  if (activeBrand === undefined) {
    return null;
  }

  return (
    <div className="animate-in fade-in-0 duration-300">
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            CANVAS_PILL_SURFACE_CLASS_NAME,
            "flex h-12 items-center gap-2.5 pr-2.5 pl-2 whitespace-nowrap transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none @max-[40rem]/dock:gap-1 @max-[40rem]/dock:pr-1.5",
          )}
          title={`Demo brand: ${activeBrand.name}`}
          data-testid="demo-brand-switcher"
        >
          <BrandMark brand={activeBrand} />
          <CanvasPillText
            className="@max-[40rem]/dock:sr-only"
            title={activeBrand.name}
            detail="Demo brand"
          />
          <ChevronsUpDownIcon
            className="size-3.5 text-muted-foreground @max-[28rem]/dock:hidden"
            aria-hidden
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-64 p-1.5">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              See Flock with another brand
            </DropdownMenuLabel>
            {DEMO_BRANDS.map((brand) => {
              const isActive = brand.slug === activeBrand.slug;
              return (
                <DropdownMenuItem
                  key={brand.slug}
                  className="gap-2.5 py-1.5"
                  onClick={() => {
                    if (!isActive) {
                      router.push(`${START_PATH}?brand=${encodeURIComponent(brand.slug)}`);
                    }
                  }}
                >
                  <BrandMark brand={brand} />
                  <span className="flex min-w-0 flex-1 flex-col leading-tight">
                    <span className="text-sm font-medium">{brand.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{brand.tagline}</span>
                  </span>
                  {isActive ? <CheckIcon className="size-4" aria-hidden /> : null}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function BrandMark({ brand }: { brand: (typeof DEMO_BRANDS)[number] }) {
  const swatch = brand.kit.colors?.[0]?.hex ?? "#111111";
  return (
    <CanvasPillTile className="bg-white">
      {brand.kit.logoUrl !== undefined ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={brand.kit.logoUrl} alt="" className="max-h-5 max-w-6 object-contain" />
      ) : (
        <span className="size-4 rounded-full" style={{ backgroundColor: swatch }} />
      )}
    </CanvasPillTile>
  );
}

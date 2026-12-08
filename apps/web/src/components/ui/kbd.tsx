import { cn } from "@/lib/utils"

/*
  Keycap chip for shortcut hints (the shadcn Kbd pattern). Carries
  `data-slot="kbd"` so TooltipContent's built-in kbd styling applies when one
  sits inside a tooltip; standalone it renders a bordered keycap on the
  background so the glyph clears AA contrast (muted text on a muted fill did
  not).
*/
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "pointer-events-none inline-flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-sm border border-border bg-background px-1 font-sans type-badge text-foreground/80 select-none",
        className
      )}
      {...props}
    />
  )
}

export { Kbd }

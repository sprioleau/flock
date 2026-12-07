/*
  The selected page takes the theme's primary color on its icon, label and a
  soft tint behind them. In dark mode the label is a lighter mix of that same
  primary so it stays readable on the dark sidebar.
*/
export function rowStateClassName(isActive: boolean) {
  return isActive
    ? "bg-primary/10 font-medium text-primary dark:bg-primary/20 dark:text-[color-mix(in_oklch,var(--primary)_55%,white)]"
    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground";
}

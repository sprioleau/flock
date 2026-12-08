/*
  Brand kits list helpers (brand-kits audit item). React-free so the label
  rule is unit-testable in node.
*/

export const STARTER_KIT_LABEL = "Flock starter";

/*
  What a kit is called in a list or switcher. The untouched starter kit reads
  "Flock starter" rather than its brand name ("Flock"), so a person can tell
  it is the editable starting point and not someone's brand.
*/
export function getBrandKitListLabel(kit: { name: string; isStarterKit: boolean }): string {
  if (kit.isStarterKit) {
    return STARTER_KIT_LABEL;
  }
  const trimmedName = kit.name.trim();
  return trimmedName.length > 0 ? trimmedName : "Untitled kit";
}

/*
  Which demo brand this browser sees, and which canvas already shows it.

  The brand is picked at random on the first visit and then kept in a
  cookie, so the same person keeps opening the same brand (owner request:
  "it consistently opens with that brand"). A cookie rather than
  localStorage because the choice is about the visitor, not the tab, and it
  is cheap to read on the server later if the landing ever needs it there.

  The canvas memory is per brand and lives in localStorage: switching to
  Starbucks and back to Patagonia returns to the Patagonia canvas the
  visitor already edited, rather than minting a fresh copy every time.
*/

export const DEMO_BRAND_COOKIE = "flock_demo_brand";
const DEMO_BRAND_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
const DEMO_CANVAS_MEMORY_KEY = "flock:demo-brand-canvases";

export type RememberedDemoCanvas = { canvasId: string; documentId: string };

/*
  The brand to open: an explicit request wins (the switcher), then the
  remembered choice, then a random pick. Unknown slugs are ignored so a
  renamed or retired brand can never strand a visitor.
*/
export function chooseDemoBrandSlug({
  requestedSlug,
  rememberedSlug,
  availableSlugs,
  random,
}: {
  requestedSlug: string | null;
  rememberedSlug: string | null;
  availableSlugs: readonly string[];
  random: () => number;
}): string {
  if (availableSlugs.length === 0) {
    throw new Error("There are no demo brands to choose from.");
  }
  if (requestedSlug !== null && availableSlugs.includes(requestedSlug)) {
    return requestedSlug;
  }
  if (rememberedSlug !== null && availableSlugs.includes(rememberedSlug)) {
    return rememberedSlug;
  }
  const index = Math.min(Math.floor(random() * availableSlugs.length), availableSlugs.length - 1);
  return availableSlugs[index];
}

export function readDemoBrandCookie(cookieHeader: string): string | null {
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName === DEMO_BRAND_COOKIE) {
      const value = decodeURIComponent(rest.join("="));
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

export function writeDemoBrandCookie(slug: string): void {
  document.cookie = `${DEMO_BRAND_COOKIE}=${encodeURIComponent(slug)}; Max-Age=${DEMO_BRAND_COOKIE_MAX_AGE_SECONDS}; Path=/; SameSite=Lax`;
}

function readCanvasMemory(): Record<string, RememberedDemoCanvas> {
  try {
    const raw = window.localStorage.getItem(DEMO_CANVAS_MEMORY_KEY);
    const parsed: unknown = raw === null ? {} : JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, RememberedDemoCanvas>)
      : {};
  } catch {
    return {};
  }
}

export function readRememberedDemoCanvas(slug: string): RememberedDemoCanvas | null {
  const remembered = readCanvasMemory()[slug];
  if (
    remembered === undefined ||
    typeof remembered.canvasId !== "string" ||
    typeof remembered.documentId !== "string"
  ) {
    return null;
  }
  return remembered;
}

export function rememberDemoCanvas(slug: string, canvas: RememberedDemoCanvas): void {
  try {
    window.localStorage.setItem(
      DEMO_CANVAS_MEMORY_KEY,
      JSON.stringify({ ...readCanvasMemory(), [slug]: canvas }),
    );
  } catch {
    /*
      Without storage the next visit provisions a fresh canvas; nothing breaks.
    */
  }
}

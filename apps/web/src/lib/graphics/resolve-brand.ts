import "server-only";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { fetchAuthQuery } from "@/lib/auth/auth-server";
import { listBrandLogoCandidatesForDocuments, type BrandKit } from "@/lib/brand-kit";
import { buildGraphicBrand } from "./brand";
import { loadGraphicImage, toGraphicLogo } from "./load-image";
import type { GraphicBrand } from "./recipe";

const MAX_LOGOS = 3;

export type GraphicBrandKit = Pick<BrandKit, "name" | "fonts" | "colors" | "webFonts" | "logoUrl" | "logoConfirmedAtMs" | "logoVariants">;

/*
  A kit's logos are read and measured here once, then travel with the
  recipe. One that cannot be read is left out, not an error.
*/
export async function buildGraphicBrandFromKit(kit: GraphicBrandKit): Promise<GraphicBrand> {
  const candidates = listBrandLogoCandidatesForDocuments({ brandKit: kit }).slice(0, MAX_LOGOS);
  const loaded = await Promise.all(candidates.map(({ url }) => loadGraphicImage({ url, isLogo: true })));
  return buildGraphicBrand({
    name: kit.name,
    colors: kit.colors ?? [],
    headingStack: kit.fonts.heading,
    ...(kit.webFonts === undefined ? {} : { webFonts: kit.webFonts }),
    logos: loaded.flatMap((result) => (result.isOk ? [toGraphicLogo(result.image)] : [])),
  });
}

const NO_BRAND_KIT: GraphicBrandKit = { name: "Your brand", fonts: { heading: "Inter", body: "Inter" }, colors: [] };

/*
  The canvas's own kit when there is a draft, else the person's active one.
  Someone with no kit yet still gets a graphic, without a logo.
*/
export async function resolveGraphicBrand({ sessionId, documentId = null }: { sessionId: string | null; documentId?: string | null }): Promise<GraphicBrand> {
  const kit = await readKit({ sessionId, documentId }).catch(() => null);
  return buildGraphicBrandFromKit(kit ?? NO_BRAND_KIT);
}

async function readKit({ sessionId, documentId }: { sessionId: string | null; documentId: string | null }): Promise<GraphicBrandKit | null> {
  if (documentId !== null) {
    const document = await fetchAuthQuery(api.documents.getDocumentByKey, { documentKey: documentId });
    if (document !== null) {
      const bound = await fetchAuthQuery(api.brandKits.getBrandKitForCanvas, { canvasId: document.canvasId as Id<"canvases"> });
      if (bound !== null) {
        return bound.kit as unknown as GraphicBrandKit;
      }
    }
  }
  if (sessionId === null) {
    return null;
  }
  return (await fetchAuthQuery(api.brandKits.getActiveBrandKit, { sessionId })) as unknown as GraphicBrandKit | null;
}

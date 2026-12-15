import { describe, expect, it } from "vitest";
import {
  applyOperations,
  buildComposedDrafts,
  createEmptyDocument,
  resolveCreateDraftCommand,
  type EmailDocument,
  type ImageBlock,
} from "@flock/email-sdk";
import { MOCK_BRAND_KIT, type BrandKit } from "@/lib/brand-kit";
import { fillBrandLogoInOps, resolveBrandLogoUrl } from "./brand-logo";

const LOGO = "https://cdn.acme.test/brand/logo.png";

function kitWith(overrides: Partial<BrandKit>): BrandKit {
  const kit: BrandKit = { ...MOCK_BRAND_KIT, name: "Acme", ...overrides };
  if (!("logoUrl" in overrides)) {
    delete kit.logoUrl;
  }
  if (!("logoConfirmedAtMs" in overrides)) {
    delete kit.logoConfirmedAtMs;
  }
  return kit;
}

/*
  Compose a header-led draft the way create_email_drafts does and apply the
  logo fill, then read the finished document back.
*/
function composeWithKit({
  brandKit,
  headerId = "header",
}: {
  brandKit: BrandKit | null;
  headerId?: string;
}): EmailDocument {
  const command = resolveCreateDraftCommand({
    drafts: [
      {
        sections: [
          { templateId: headerId, params: { brandName: "Acme" } },
          { templateId: "hero" },
          { templateId: "footer" },
        ],
      },
    ],
  });
  const [composed] = buildComposedDrafts({
    sourceDoc: createEmptyDocument(),
    command,
    shouldCarryOverSourceCopy: false,
  });
  const result = applyOperations(
    createEmptyDocument(),
    fillBrandLogoInOps({ ops: composed!.ops, brandKit }),
  );
  if (!result.isOk) {
    throw new Error(`compose failed: ${JSON.stringify(result)}`);
  }
  return result.doc;
}

function imageSources(doc: EmailDocument): string[] {
  return Object.values(doc)
    .filter((block): block is ImageBlock => block.type === "image")
    .map((block) => block.properties.src);
}

function textOf(doc: EmailDocument): string {
  return JSON.stringify(Object.values(doc).filter((block) => block.type === "text"));
}

describe("fillBrandLogoInOps", () => {
  it.each(["header", "header-centered"])("fills the %s logo from a kit's logoUrl", (headerId) => {
    const doc = composeWithKit({ brandKit: kitWith({ logoUrl: LOGO, logoConfirmedAtMs: 1 }), headerId });
    const logo = Object.values(doc).find(
      (block): block is ImageBlock => block.type === "image" && block.properties.src === LOGO,
    );
    expect(logo).toBeDefined();
    expect(logo!.properties.role).toBe("logo");
    expect(logo!.properties.alt).toBe("Acme logo");
    expect(imageSources(doc).some((src) => src.includes("280x80"))).toBe(false);
  });

  it("uses a scanned public https logo that was never rehosted (no confirmed timestamp)", () => {
    const doc = composeWithKit({ brandKit: kitWith({ logoUrl: LOGO }) });
    expect(imageSources(doc)).toContain(LOGO);
  });

  it("treats an inline data: SVG logo as unusable and falls back to text", () => {
    const brandKit = kitWith({ logoUrl: "data:image/svg+xml;utf8,<svg/>" });
    expect(resolveBrandLogoUrl(brandKit)).toBeNull();
    const doc = composeWithKit({ brandKit });
    expect(imageSources(doc).some((src) => src.includes("placehold.co/280x80"))).toBe(false);
    expect(textOf(doc)).toContain("Acme");
  });

  it("renders the brand name as text, not a placeholder image, when the kit has no logo", () => {
    const doc = composeWithKit({ brandKit: kitWith({}) });
    expect(imageSources(doc).some((src) => src.includes("placehold.co/280x80"))).toBe(false);
    expect(textOf(doc)).toContain("Acme");
    expect(textOf(doc)).toContain("bold");
  });

  it("falls back to the brand name when there is no kit at all", () => {
    const doc = composeWithKit({ brandKit: null });
    expect(imageSources(doc).some((src) => src.includes("placehold.co/280x80"))).toBe(false);
    expect(textOf(doc)).toContain("Acme");
  });

  it("leaves the footer free of logo images", () => {
    const doc = composeWithKit({ brandKit: kitWith({ logoUrl: LOGO }) });
    expect(imageSources(doc).filter((src) => src === LOGO)).toHaveLength(1);
  });
});

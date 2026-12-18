// @vitest-environment edge-runtime
import { register as registerProsemirrorSync } from "@convex-dev/prosemirror-sync/test";
import { emailDocumentSchema } from "@flock/email-sdk";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import schema from "@convex/schema";
import { MOCK_BRAND_KIT, buildSaveBrandKitPayload, type BrandKit } from "@/lib/brand-kit";
import type { BrandWebFont } from "@/lib/brand-kit-web-fonts";

/*
  The kit's webFonts field through the real Convex code: the validator
  takes a kit with and without it, a save stores it and puts the web stacks
  on the kit's themes, a broken entry is refused, and a font edit keeps the
  web font in front of the new backup.
*/

const modules = import.meta.glob([
  "../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

const OWNER = "session-web-fonts-owner";
const POPPINS: BrandWebFont = {
  family: "Poppins",
  url: "https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap",
  roles: ["heading"],
};

function kit(overrides: Partial<BrandKit> = {}): BrandKit {
  return { ...MOCK_BRAND_KIT, name: "Acme", ...overrides };
}

describe("brand kit web fonts", () => {
  it("saves a kit without web fonts exactly as before", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: buildSaveBrandKitPayload(kit()) });
    const saved = await t.query(api.brandKits.getActiveBrandKit, { sessionId: OWNER });
    expect(saved?.webFonts).toBeUndefined();
    expect(saved?.variations[0]?.globals.heading1FontFamily).toBe(MOCK_BRAND_KIT.variations[0]?.globals.heading1FontFamily);
  });

  it("stores web fonts and puts the web stacks on the kit's themes while fonts stay email-safe", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: buildSaveBrandKitPayload(kit({ webFonts: [POPPINS] })) });
    const saved = await t.query(api.brandKits.getActiveBrandKit, { sessionId: OWNER });
    expect(saved?.webFonts).toEqual([POPPINS]);
    expect(saved?.fonts).toEqual(MOCK_BRAND_KIT.fonts);
    expect(saved?.variations[0]?.globals.heading1FontFamily).toBe(`Poppins, ${MOCK_BRAND_KIT.fonts.heading}`);
    expect(saved?.variations[0]?.globals.paragraphFontFamily).toBe(MOCK_BRAND_KIT.variations[0]?.globals.paragraphFontFamily);
  });

  it("refuses a web font that is not https", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(api.brandKits.saveBrandKit, {
        sessionId: OWNER,
        brandKit: buildSaveBrandKitPayload(kit({ webFonts: [{ ...POPPINS, url: "http://fonts.googleapis.com/css2?family=Poppins" }] })),
      }),
    ).rejects.toThrow(/web font/);
  });

  it("keeps the web font in front of a newly picked backup font", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: buildSaveBrandKitPayload(kit({ webFonts: [POPPINS] })) });
    await t.mutation(api.brandKits.updateBrandFonts, {
      sessionId: OWNER,
      fonts: { heading: "Arial, Helvetica, sans-serif", body: MOCK_BRAND_KIT.fonts.body },
    });
    const saved = await t.query(api.brandKits.getActiveBrandKit, { sessionId: OWNER });
    expect(saved?.fonts.heading).toBe("Arial, Helvetica, sans-serif");
    expect(saved?.variations[0]?.globals.heading2FontFamily).toBe("Poppins, Arial, Helvetica, sans-serif");
  });
});

describe("applying a kit with a web font to a draft", () => {
  it("loads the web font on the draft along with the theme", async () => {
    const t = convexTest(schema, modules);
    registerProsemirrorSync(t);
    await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: buildSaveBrandKitPayload(kit({ webFonts: [POPPINS] })) });
    const kits = await t.query(api.brandKits.listBrandKits, { sessionId: OWNER });
    const { canvasId, documentId } = await t.mutation(api.documents.createDocument, { sessionId: OWNER, name: "Draft 1" });
    await t.mutation(api.brandKits.bindKitToCanvas, { canvasId, sessionId: OWNER, kitId: kits[0]!.kitId });
    await t.mutation(api.brandKits.applyBrandToDocuments, { canvasId, documentIds: [documentId], sessionId: OWNER });
    const payload = await t.query(api.documents.getDocument, { documentId });
    const root = emailDocumentSchema.parse(payload!.doc).root;
    expect(root.type === "root" ? root.properties.webFonts : null).toEqual([{ family: "Poppins", url: POPPINS.url }]);
    expect(root.type === "root" ? root.properties.globals?.heading1FontFamily : null).toBe(`Poppins, ${MOCK_BRAND_KIT.fonts.heading}`);
  });
});


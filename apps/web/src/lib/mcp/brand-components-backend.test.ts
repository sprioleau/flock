// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import schema from "@convex/schema";
import { liftComponent } from "@/lib/brand-components/brand-component";
import { MOCK_BRAND_KIT, buildSaveBrandKitPayload } from "@/lib/brand-kit";
import { importHtmlEmail } from "@/lib/html-email-import";

/*
  saveBrandComponent and listBrandComponents through the real Convex code:
  components hang off a kit the caller owns, carry their useWhen and come
  back only to the owner.
*/

const modules = import.meta.glob([
  "../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

const OWNER = "session-components-owner";
const STRANGER = "session-components-stranger";

/*
  A real component: a section the HTML importer produced, lifted the way
  save_brand_component lifts it.
*/
const IMPORTED = importHtmlEmail({
  html: `<html><body><table width="600"><tr><td><a href="https://x.test" style="background-color:#1f3d2b;color:#ffffff;padding:12px 24px;display:inline-block">Shop Sizzle</a></td></tr></table></body></html>`,
}).document;
const SECTION_BLOCKS = liftComponent({
  doc: IMPORTED,
  sectionIds: IMPORTED.root?.type === "root" ? [IMPORTED.root.childrenIds[0]!] : [],
});

async function createKit() {
  const t = convexTest(schema, modules);
  await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: buildSaveBrandKitPayload({ ...MOCK_BRAND_KIT, name: "Acme" }) });
  const kits = await t.query(api.brandKits.listBrandKits, { sessionId: OWNER });
  return { t, kitId: kits[0]!.kitId };
}

describe("brand components", () => {
  it("saves a component on the owner's kit and lists it back with its useWhen", async () => {
    const { t, kitId } = await createKit();
    const { savedSectionId } = await t.mutation(api.savedSections.saveBrandComponent, {
      sessionId: OWNER,
      kitId,
      name: "Product spotlight",
      useWhen: "One product with a photo, a line and a button",
      blocks: SECTION_BLOCKS,
    });
    const rows = await t.query(api.savedSections.listBrandComponents, { sessionId: OWNER, kitId });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ _id: savedSectionId, name: "Product spotlight", brandKitId: kitId, blockCount: SECTION_BLOCKS.length });
    expect(rows[0]!.useWhen).toBe("One product with a photo, a line and a button");
  });

  it("refuses someone else's kit and hides the kit's components from them", async () => {
    const { t, kitId } = await createKit();
    await t.mutation(api.savedSections.saveBrandComponent, { sessionId: OWNER, kitId, name: "Hero", blocks: SECTION_BLOCKS });
    await expect(
      t.mutation(api.savedSections.saveBrandComponent, { sessionId: STRANGER, kitId, name: "Hijack", blocks: SECTION_BLOCKS }),
    ).rejects.toThrow();
    expect(await t.query(api.savedSections.listBrandComponents, { sessionId: STRANGER, kitId })).toEqual([]);
  });

  it("refuses a subtree that is not a section", async () => {
    const { t, kitId } = await createKit();
    await expect(
      t.mutation(api.savedSections.saveBrandComponent, { sessionId: OWNER, kitId, name: "Loose button", blocks: SECTION_BLOCKS.slice(-1) }),
    ).rejects.toThrow();
  });
});

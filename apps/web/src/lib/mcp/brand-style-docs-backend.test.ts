// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@convex/_generated/api";
import schema from "@convex/schema";
import { MOCK_BRAND_KIT, buildSaveBrandKitPayload } from "@/lib/brand-kit";

/*
  updateBrandKitStyleDocs through the real Convex code: owner-only, kit by
  id, each doc optional, saved as the person's own so a re-scrape keeps it,
  and nothing half-saves when one of the two docs is refused.
*/

const modules = import.meta.glob([
  "../../../../../convex/**/*.{ts,js}",
  "!**/*.d.ts",
  "!**/*.test.ts",
]);

const OWNER = "session-style-owner";
const STRANGER = "session-style-stranger";

async function createKit() {
  const t = convexTest(schema, modules);
  await t.mutation(api.brandKits.saveBrandKit, { sessionId: OWNER, brandKit: buildSaveBrandKitPayload({ ...MOCK_BRAND_KIT, name: "Acme" }) });
  const kits = await t.query(api.brandKits.listBrandKits, { sessionId: OWNER });
  return { t, kitId: kits[0]!.kitId };
}

describe("updateBrandKitStyleDocs", () => {
  it("refuses someone else's kit", async () => {
    const { t, kitId } = await createKit();
    await expect(
      t.mutation(api.brandKits.updateBrandKitStyleDocs, { sessionId: STRANGER, kitId, emailDesignMarkdown: "## Hijack" }),
    ).rejects.toThrow("isn't in your list");
  });

  it("saves either doc alone as the person's own and leaves the other untouched", async () => {
    const { t, kitId } = await createKit();
    await t.mutation(api.brandKits.updateBrandKitStyleDocs, { sessionId: OWNER, kitId, imageStyleMarkdown: "## Photos\nWarm daylight." });
    await t.mutation(api.brandKits.updateBrandKitStyleDocs, { sessionId: OWNER, kitId, emailDesignMarkdown: "## Campaign Patterns\nOpens on a photo." });
    const kit = await t.query(api.brandKits.getBrandKitById, { sessionId: OWNER, kitId });
    expect(kit?.emailDesignDoc).toMatchObject({ markdown: "## Campaign Patterns\nOpens on a photo.", origin: "user" });
    expect(kit?.emailDesignDoc?.userEditedAtMs).toBeTypeOf("number");
    expect(kit?.imageStyleDoc).toMatchObject({ markdown: "## Photos\nWarm daylight.", origin: "user" });
  });

  it("keeps the learned docs through a re-scrape of the site", async () => {
    const { t, kitId } = await createKit();
    await t.mutation(api.brandKits.updateBrandKitStyleDocs, {
      sessionId: OWNER,
      kitId,
      emailDesignMarkdown: "## Learned",
      imageStyleMarkdown: "## Learned photos",
    });
    await t.mutation(api.brandKits.saveBrandKit, {
      sessionId: OWNER,
      brandKit: buildSaveBrandKitPayload({
        ...MOCK_BRAND_KIT,
        name: "Acme",
        emailDesignDoc: { markdown: "## Scraped", origin: "scraped" },
        imageStyleDoc: { markdown: "## Scraped photos", origin: "scraped" },
      }),
    });
    const kit = await t.query(api.brandKits.getBrandKitById, { sessionId: OWNER, kitId });
    expect(kit?.emailDesignDoc?.markdown).toBe("## Learned");
    expect(kit?.imageStyleDoc?.markdown).toBe("## Learned photos");
  });

  it("clears a doc with an empty string or null", async () => {
    const { t, kitId } = await createKit();
    await t.mutation(api.brandKits.updateBrandKitStyleDocs, { sessionId: OWNER, kitId, emailDesignMarkdown: "## A", imageStyleMarkdown: "## B" });
    await t.mutation(api.brandKits.updateBrandKitStyleDocs, { sessionId: OWNER, kitId, emailDesignMarkdown: "", imageStyleMarkdown: null });
    const kit = await t.query(api.brandKits.getBrandKitById, { sessionId: OWNER, kitId });
    expect(kit?.emailDesignDoc).toBeUndefined();
    expect(kit?.imageStyleDoc).toBeUndefined();
  });

  it("writes nothing when one doc is too long", async () => {
    const { t, kitId } = await createKit();
    await t.mutation(api.brandKits.updateBrandKitStyleDocs, { sessionId: OWNER, kitId, emailDesignMarkdown: "## Before" });
    await expect(
      t.mutation(api.brandKits.updateBrandKitStyleDocs, {
        sessionId: OWNER,
        kitId,
        emailDesignMarkdown: "## After",
        imageStyleMarkdown: "x".repeat(12_001),
      }),
    ).rejects.toThrow("up to 12000");
    const kit = await t.query(api.brandKits.getBrandKitById, { sessionId: OWNER, kitId });
    expect(kit?.emailDesignDoc?.markdown).toBe("## Before");
  });

  it("refuses a call that changes nothing", async () => {
    const { t, kitId } = await createKit();
    await expect(t.mutation(api.brandKits.updateBrandKitStyleDocs, { sessionId: OWNER, kitId })).rejects.toThrow("Pass email-design.md");
  });
});

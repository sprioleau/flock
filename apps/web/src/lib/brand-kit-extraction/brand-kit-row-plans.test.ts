/*
  Stage S row-plan logic (convex/model/brandKitAssets.ts) + the read that
  decides which brand assets documents may use: pure functions, tested here because the web app owns
  the vitest runner (the convex dir has none).
*/
import { describe, expect, it } from "vitest";
import {
  collectRowStorageIds,
  getEffectiveRevision,
  planAssetConfirmationPatch,
  planAssetRemovalPatch,
  planBrandKitSavePatch,
} from "@convex/model/brandKitAssets";
import { getBrandAssetUrlForDocuments, isBrandAssetSaved, MOCK_BRAND_KIT } from "@/lib/brand-kit";

const confirmedLogoRow = {
  revision: 3,
  logoUrl: "https://storage.convex.cloud/abc", /* durable — the confirmed state */
  logoStorageId: "st_logo_1",
  logoSourceUrl: "https://acme.test/logo.png",
  logoConfirmedAtMs: 1_000,
  socialImageUrl: "https://acme.test/og.png", /* still just a suggestion */
};

describe("getEffectiveRevision", () => {
  it("treats pre-Stage-S rows (no revision) as revision 1", () => {
    expect(getEffectiveRevision({})).toBe(1);
    expect(getEffectiveRevision({ revision: 7 })).toBe(7);
  });
});

describe("planBrandKitSavePatch", () => {
  it("bumps revision when the variations changed (from the normalized floor)", () => {
    const { patch } = planBrandKitSavePatch({
      existing: {},
      incomingLogoUrl: undefined,
      incomingSocialImageUrl: undefined,
      hasRenderableChange: true,
    });
    expect(patch.revision).toBe(2); /* absent = 1 → 2 */
  });

  /*
    brand-kit-user-control §8.3 / risk 3. `revision` re-arms the "Updated
    brand available" pill on every draft of every bound canvas. Once colors,
    names and tone of voice are human-editable, kit writes become frequent
    and small — so only changes a DRAFT COULD RENDER may bump it.
  */
  it("does NOT bump revision for a metadata-only save (no pill churn)", () => {
    const { patch } = planBrandKitSavePatch({
      existing: { revision: 3 },
      incomingLogoUrl: undefined,
      incomingSocialImageUrl: undefined,
      hasRenderableChange: false,
    });
    expect(patch).not.toHaveProperty("revision");
  });

  it("bumps revision for an asset swap even when the variations are untouched", () => {
    const { patch } = planBrandKitSavePatch({
      existing: { revision: 3 },
      incomingLogoUrl: "https://acme.test/logo.png",
      incomingSocialImageUrl: undefined,
      hasRenderableChange: false,
    });
    expect(patch.revision).toBe(4); /* drafts re-source logos from this */
  });

  it("keeps a confirmation when the incoming URL is unchanged", () => {
    const { patch, storageIdsToDelete } = planBrandKitSavePatch({
      existing: confirmedLogoRow,
      incomingLogoUrl: confirmedLogoRow.logoUrl,
      incomingSocialImageUrl: confirmedLogoRow.socialImageUrl,
      hasRenderableChange: true,
    });
    expect(patch).toEqual({ revision: 4 }); /* nothing but the bump */
    expect(storageIdsToDelete).toEqual([]);
  });

  it("clears a confirmation (and surrenders its file) when a new suggestion arrives", () => {
    const { patch, storageIdsToDelete } = planBrandKitSavePatch({
      existing: confirmedLogoRow,
      incomingLogoUrl: "https://acme.test/new-logo.svg", /* a re-scrape */
      incomingSocialImageUrl: confirmedLogoRow.socialImageUrl,
      hasRenderableChange: false,
    });
    expect(patch.logoUrl).toBe("https://acme.test/new-logo.svg");
    expect(patch).toHaveProperty("logoStorageId", undefined); /* field removals */
    expect(patch).toHaveProperty("logoConfirmedAtMs", undefined);
    expect(patch).toHaveProperty("logoSourceUrl", undefined);
    expect(storageIdsToDelete).toEqual(["st_logo_1"]);
    /*
      The unchanged social suggestion is untouched.
    */
    expect(patch).not.toHaveProperty("socialImageUrl");
  });

  it("removes an asset the incoming kit no longer carries", () => {
    const { patch } = planBrandKitSavePatch({
      existing: { socialImageUrl: "https://acme.test/og.png" },
      incomingLogoUrl: undefined,
      incomingSocialImageUrl: undefined,
      hasRenderableChange: false,
    });
    expect(patch).toHaveProperty("socialImageUrl", undefined);
    expect(patch).not.toHaveProperty("logoUrl"); /* was absent, stays absent */
  });
});

describe("planAssetConfirmationPatch", () => {
  it("writes the durable URL, provenance, timestamp, and bumps revision", () => {
    const { patch, storageIdsToDelete } = planAssetConfirmationPatch({
      existing: { revision: 1, logoUrl: "https://acme.test/logo.png" },
      kind: "logo",
      storageId: "st_new",
      servingUrl: "https://storage.convex.cloud/new",
      sourceUrl: "https://acme.test/logo.png",
      nowMs: 5_000,
    });
    expect(patch).toEqual({
      revision: 2,
      logoUrl: "https://storage.convex.cloud/new",
      logoStorageId: "st_new",
      logoSourceUrl: "https://acme.test/logo.png",
      logoConfirmedAtMs: 5_000,
    });
    expect(storageIdsToDelete).toEqual([]);
  });

  it("surrenders the previously confirmed file when re-confirming", () => {
    const { storageIdsToDelete } = planAssetConfirmationPatch({
      existing: confirmedLogoRow,
      kind: "logo",
      storageId: "st_logo_2",
      servingUrl: "https://storage.convex.cloud/def",
      sourceUrl: confirmedLogoRow.logoUrl,
      nowMs: 6_000,
    });
    expect(storageIdsToDelete).toEqual(["st_logo_1"]);
  });

  it("addresses the social-card fields for kind socialCard", () => {
    const { patch } = planAssetConfirmationPatch({
      existing: confirmedLogoRow,
      kind: "socialCard",
      storageId: "st_social",
      servingUrl: "https://storage.convex.cloud/soc",
      sourceUrl: confirmedLogoRow.socialImageUrl,
      nowMs: 7_000,
    });
    expect(patch.socialImageUrl).toBe("https://storage.convex.cloud/soc");
    expect(patch.socialImageConfirmedAtMs).toBe(7_000);
    expect(patch).not.toHaveProperty("logoUrl"); /* the logo is untouched */
  });
});

describe("planAssetRemovalPatch", () => {
  it("clears every field for the kind and surrenders the file", () => {
    const { patch, storageIdsToDelete } = planAssetRemovalPatch({
      existing: confirmedLogoRow,
      kind: "logo",
    });
    expect(patch.revision).toBe(4);
    expect(patch).toHaveProperty("logoUrl", undefined);
    expect(patch).toHaveProperty("logoStorageId", undefined);
    expect(storageIdsToDelete).toEqual(["st_logo_1"]);
  });

  it("removing an unconfirmed suggestion surrenders nothing", () => {
    const { storageIdsToDelete } = planAssetRemovalPatch({
      existing: { socialImageUrl: "https://acme.test/og.png" },
      kind: "socialCard",
    });
    expect(storageIdsToDelete).toEqual([]);
  });
});

describe("collectRowStorageIds", () => {
  it("collects only the storage ids the row holds", () => {
    expect(collectRowStorageIds(confirmedLogoRow)).toEqual(["st_logo_1"]);
    expect(collectRowStorageIds({})).toEqual([]);
  });
});

describe("getBrandAssetUrlForDocuments (no confirm step)", () => {
  it("uses a scanned https logo and social card before anyone confirms them", () => {
    const scannedKit = {
      ...MOCK_BRAND_KIT,
      logoUrl: "https://acme.test/logo.png",
      socialImageUrl: "https://acme.test/og.png",
    };
    expect(getBrandAssetUrlForDocuments({ brandKit: scannedKit, kind: "logo" })).toBe(
      "https://acme.test/logo.png",
    );
    expect(getBrandAssetUrlForDocuments({ brandKit: scannedKit, kind: "socialCard" })).toBe(
      "https://acme.test/og.png",
    );
    expect(isBrandAssetSaved({ brandKit: scannedKit, kind: "logo" })).toBe(false);
  });

  it("returns the durable URL once rehosted", () => {
    const rehostedKit = {
      ...MOCK_BRAND_KIT,
      logoUrl: "https://storage.convex.cloud/abc",
      logoConfirmedAtMs: 1_000,
    };
    expect(getBrandAssetUrlForDocuments({ brandKit: rehostedKit, kind: "logo" })).toBe(
      "https://storage.convex.cloud/abc",
    );
    expect(isBrandAssetSaved({ brandKit: rehostedKit, kind: "logo" })).toBe(true);
  });

  it("keeps out what is not an email-safe public address until it is rehosted", () => {
    for (const logoUrl of [
      "data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E",
      "http://acme.test/logo.png",
      "https://localhost/logo.png",
      "https://10.0.0.5/logo.png",
      "https://intranet.internal/logo.png",
    ]) {
      expect(getBrandAssetUrlForDocuments({ brandKit: { ...MOCK_BRAND_KIT, logoUrl }, kind: "logo" })).toBeNull();
    }
  });

  it("uses a rehosted inline SVG (its URL is then our storage URL)", () => {
    const kit = { ...MOCK_BRAND_KIT, logoUrl: "https://storage.convex.cloud/svg", logoConfirmedAtMs: 5 };
    expect(getBrandAssetUrlForDocuments({ brandKit: kit, kind: "logo" })).toBe("https://storage.convex.cloud/svg");
  });

  it("answers null when the kit has no asset of that kind", () => {
    expect(getBrandAssetUrlForDocuments({ brandKit: MOCK_BRAND_KIT, kind: "logo" })).toBeNull();
    expect(getBrandAssetUrlForDocuments({ brandKit: MOCK_BRAND_KIT, kind: "socialCard" })).toBeNull();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyDocument } from "@flock/email-sdk";
import { toBrandGenerationContext } from "@/app/api/chat/brand-context";
import { MOCK_BRAND_KIT, type BrandKit } from "@/lib/brand-kit";
import { buildPreviewImagePool } from "../add-blocks/preview-image-fill";
import { buildAgentImagePool, EMPTY_AGENT_IMAGE_SOURCES } from "../chat/agent-image-fill";

/*
  The confirm step is gone (owner, 2026-12): a kit whose scan saved a logo
  uses it everywhere a document is written, without anybody pressing
  "Confirm & save". These were all null for an unconfirmed logo before.
*/

const activeKit = vi.hoisted(() => ({
  current: { hasSavedKit: true, brandKit: {} as Record<string, unknown> },
}));

vi.mock("./useActiveBrandKit", () => ({
  useActiveBrandKit: () => ({
    brandKit: activeKit.current.brandKit,
    hasSavedKit: activeKit.current.hasSavedKit,
    isBoundToCanvas: true,
    kitId: "kit_1",
  }),
}));

import { useBrandLogo } from "./useBrandLogo";

const SCANNED_LOGO_URL = "https://www.allbirds.com/logo.svg";

const scannedKit: BrandKit = {
  ...MOCK_BRAND_KIT,
  name: "Allbirds",
  logoUrl: SCANNED_LOGO_URL,
  socialImageUrl: "https://www.allbirds.com/og.jpg",
};

beforeEach(() => {
  activeKit.current = { hasSavedKit: true, brandKit: scannedKit as unknown as Record<string, unknown> };
});

describe("useBrandLogo — a scanned logo nobody confirmed", () => {
  it("is the logo click-to-add, drag and drop insert", () => {
    expect(useBrandLogo()).toEqual({ src: SCANNED_LOGO_URL, alt: "Allbirds logo" });
  });

  it("is the logo the section gallery's image pool fills logo slots with", () => {
    const pool = buildPreviewImagePool({
      draftDoc: createEmptyDocument(),
      libraryImages: [],
      brandLogoUrl: useBrandLogo()?.src ?? null,
    });
    expect(pool.logo).toBe(SCANNED_LOGO_URL);
  });

  it("is the logo the agent puts into the sections and drafts it builds", () => {
    const pool = buildAgentImagePool({
      draftDoc: createEmptyDocument(),
      sources: { ...EMPTY_AGENT_IMAGE_SOURCES, brandLogoUrl: useBrandLogo()?.src ?? null },
    });
    expect(pool.logo).toBe(SCANNED_LOGO_URL);
  });

  it("is in the agent's brand context, with the social card", () => {
    const context = toBrandGenerationContext(scannedKit);
    expect(context.assets).toContainEqual({ name: "Brand logo", kind: "logo", url: SCANNED_LOGO_URL });
    expect(context.assets).toContainEqual({
      name: "Social card",
      kind: "social-card",
      url: "https://www.allbirds.com/og.jpg",
    });
  });

  it("prefers the rehosted copy once it lands", () => {
    activeKit.current.brandKit = {
      ...scannedKit,
      logoUrl: "https://storage.convex.cloud/allbirds",
      logoConfirmedAtMs: 1,
    };
    expect(useBrandLogo()?.src).toBe("https://storage.convex.cloud/allbirds");
  });

  it("is null with no saved kit, and for an inline SVG still being rehosted", () => {
    activeKit.current.hasSavedKit = false;
    expect(useBrandLogo()).toBeNull();
    activeKit.current = {
      hasSavedKit: true,
      brandKit: { ...scannedKit, logoUrl: "data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E" },
    };
    expect(useBrandLogo()).toBeNull();
    expect(
      toBrandGenerationContext({ ...scannedKit, logoUrl: "data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E" }).assets.some(
        (asset) => asset.kind === "logo",
      ),
    ).toBe(false);
  });
});

import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import { rehostBrandAsset, type RehostConvexCaller } from "./rehost-brand-asset";

/*
  The rehost that replaced the "Confirm & save" click. It runs with nobody
  watching (right after a scan, or when the studio opens), so what matters is
  that every check the click used to front still runs, that a failure leaves
  the row alone, and that re-scans don't fill the library with copies.
*/

interface FakeKit {
  name: string;
  logoUrl?: string;
  logoConfirmedAtMs?: number;
  socialImageUrl?: string;
  socialImageConfirmedAtMs?: number;
}

function buildConvex({
  kit,
  library = [],
  confirmError,
}: {
  kit: FakeKit | null;
  library?: { storageId: string; kind: string; sourceUrl?: string }[];
  confirmError?: Error;
}) {
  const mutations: { name: string; args: Record<string, unknown> }[] = [];
  const convex = {
    query: vi.fn(async (reference: unknown) => {
      const name = getFunctionName(reference as never);
      if (name === "brandKits:getActiveBrandKit") return kit;
      if (name === "assets:listForSession") return library;
      throw new Error(`unexpected query ${name}`);
    }),
    mutation: vi.fn(async (reference: unknown, args: Record<string, unknown>) => {
      const name = getFunctionName(reference as never);
      mutations.push({ name, args });
      if (name === "files:generateUploadUrl") return "https://upload.test/post";
      if (name === "brandKits:confirmAsset") {
        if (confirmError !== undefined) throw confirmError;
        return { url: `https://storage.test/${String(args.storageId)}` };
      }
      if (name === "assets:register") return { assetId: "asset_1", url: "https://storage.test/x" };
      throw new Error(`unexpected mutation ${name}`);
    }),
  };
  return { convex: convex as unknown as RehostConvexCaller, mutations };
}

const svgBinary = { bytes: new TextEncoder().encode("<svg/>"), contentType: "image/svg+xml" };

describe("rehostBrandAsset", () => {
  it("copies a scanned logo into storage, points the row at it and adds it to the library", async () => {
    const { convex, mutations } = buildConvex({
      kit: { name: "Acme", logoUrl: "https://acme.test/logo.svg" },
    });
    const obtainBinary = vi.fn(async () => ({ isOk: true as const, binary: svgBinary }));
    const uploadBinary = vi.fn(async () => "storage_new" as never);
    const outcome = await rehostBrandAsset({ convex, sessionId: "s1", kind: "logo", obtainBinary, uploadBinary });

    expect(outcome).toEqual({ isOk: true, url: "https://storage.test/storage_new" });
    expect(obtainBinary).toHaveBeenCalledWith("https://acme.test/logo.svg");
    expect(mutations.map((mutation) => mutation.name)).toEqual([
      "files:generateUploadUrl",
      "brandKits:confirmAsset",
      "assets:register",
    ]);
    expect(mutations[1]!.args).toMatchObject({
      kind: "logo",
      storageId: "storage_new",
      expectedSourceUrl: "https://acme.test/logo.svg",
    });
    expect(mutations[2]!.args).toMatchObject({ kind: "logo", sourceUrl: "https://acme.test/logo.svg" });
  });

  it("is a no-op for an asset already in storage", async () => {
    const { convex, mutations } = buildConvex({
      kit: { name: "Acme", logoUrl: "https://storage.test/old", logoConfirmedAtMs: 1 },
    });
    const obtainBinary = vi.fn();
    expect(await rehostBrandAsset({ convex, sessionId: "s1", kind: "logo", obtainBinary })).toEqual({
      isOk: true,
      url: "https://storage.test/old",
    });
    expect(obtainBinary).not.toHaveBeenCalled();
    expect(mutations).toEqual([]);
  });

  it("reuses the library copy a previous scan of the same address made", async () => {
    const { convex, mutations } = buildConvex({
      kit: { name: "Acme", socialImageUrl: "https://acme.test/og.png" },
      library: [{ storageId: "storage_prev", kind: "social-card", sourceUrl: "https://acme.test/og.png" }],
    });
    const obtainBinary = vi.fn();
    const outcome = await rehostBrandAsset({ convex, sessionId: "s1", kind: "socialCard", obtainBinary });
    expect(outcome).toEqual({ isOk: true, url: "https://storage.test/storage_prev" });
    expect(obtainBinary).not.toHaveBeenCalled();
    expect(mutations.map((mutation) => mutation.name)).toEqual(["brandKits:confirmAsset"]);
  });

  it("leaves the row untouched when the image fails the fetch or safety checks", async () => {
    const { convex, mutations } = buildConvex({
      kit: { name: "Acme", logoUrl: "data:image/svg+xml,%3Csvg%20onload%3D%22x()%22%3E%3C%2Fsvg%3E" },
    });
    const outcome = await rehostBrandAsset({ convex, sessionId: "s1", kind: "logo" });
    expect(outcome).toMatchObject({ isOk: false, status: 422 });
    expect(mutations).toEqual([]);
  });

  it("reports a concurrent re-scan in the server's own words", async () => {
    const { convex } = buildConvex({
      kit: { name: "Acme", logoUrl: "https://acme.test/logo.svg" },
      confirmError: new ConvexError("That suggestion changed while we were saving it — please try confirming again."),
    });
    const outcome = await rehostBrandAsset({
      convex,
      sessionId: "s1",
      kind: "logo",
      obtainBinary: async () => ({ isOk: true, binary: svgBinary }),
      uploadBinary: async () => "storage_new" as never,
    });
    expect(outcome).toMatchObject({ isOk: false, status: 409 });
  });

  it("answers plainly when there is no kit or no asset", async () => {
    expect(await rehostBrandAsset({ convex: buildConvex({ kit: null }).convex, sessionId: "s1", kind: "logo" })).toMatchObject({
      isOk: false,
      status: 404,
    });
    expect(
      await rehostBrandAsset({ convex: buildConvex({ kit: { name: "Acme" } }).convex, sessionId: "s1", kind: "socialCard" }),
    ).toMatchObject({ isOk: false, status: 422 });
  });
});

describe("obtainAssetBinary", () => {
  it("refuses a 200 response with an empty body instead of saving a file that renders as nothing", async () => {
    const fetchPage = await import("./fetch-page");
    vi.spyOn(fetchPage, "fetchBinaryResource").mockResolvedValueOnce({
      isOk: true,
      bytes: new Uint8Array(0),
      contentType: "image/x-icon",
    });
    const { obtainAssetBinary } = await import("./rehost-brand-asset");
    const outcome = await obtainAssetBinary("https://www.example.test/favicon.ico");
    expect(outcome.isOk).toBe(false);
  });
});

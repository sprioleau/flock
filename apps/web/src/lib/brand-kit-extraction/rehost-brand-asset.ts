import { ConvexError } from "convex/values";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { BrandKitAssetKind } from "@/lib/brand-kit";
import {
  decodeSvgDataUri,
  MAX_ASSET_BYTES,
  normalizeImageContentType,
  prepareSvgBinary,
  type AssetBinary,
} from "./confirm-asset";
import { isLogoFileUsable } from "@/lib/brand-logo-selection";
import { fetchBinaryResource } from "./fetch-page";

/*
  Rehost the kit's scanned logo or social card into Convex storage — the core
  of the confirm-asset route, shared with the scan itself (brand-kit
  architecture §8).

  WHY IT RUNS WITHOUT A CLICK NOW. This used to run only when a person pressed
  "Confirm & save" on a suggestion. The owner dropped that step (2026-12): every
  new draft showed a grey "Your logo" placeholder until somebody found the
  button. So the scan calls this as soon as it saves the kit, and the studio
  calls it (through the route) for kits saved any other way. Every check the
  click used to front still runs, here, on every rehost:

  - The URL is re-read from the session's kit row, never taken from a client:
    the row's URL already passed the scan's URL guard and render check (or the
    syntax guard, for a typed address).
  - `data:image/svg+xml` URIs decode locally; external URLs go through the
    SSRF rails (url-guard per redirect hop, deadline, hard 2MB cap) with an
    image content-type allowlist.
  - SVGs are rejected when they carry scripts, event handlers or javascript:
    URLs.
  - `confirmAsset` refuses when the row's URL changed while we worked (a
    concurrent re-scan), and deletes the upload.

  A failure leaves the row as it was: the asset stays at its scanned address
  (lib/brand-kit getBrandAssetUrlForDocuments decides whether documents may
  use that) and nothing is half-written.
*/

/*
  The two Convex call shapes this needs — ConvexHttpClient (the scan's
  background job) and fetchAuthQuery/fetchAuthMutation (the route) both fit.
*/
export interface RehostConvexCaller {
  query: <Query extends FunctionReference<"query">>(
    query: Query,
    args: FunctionArgs<Query>,
  ) => Promise<FunctionReturnType<Query>>;
  mutation: <Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    args: FunctionArgs<Mutation>,
  ) => Promise<FunctionReturnType<Mutation>>;
}

export type RehostBrandAssetOutcome =
  | { isOk: true; url: string }
  | { isOk: false; message: string; status: number };

const ASSET_NOUNS: Record<BrandKitAssetKind, string> = {
  logo: "logo",
  socialCard: "social card image",
};

const LIBRARY_KINDS = {
  logo: "logo",
  socialCard: "social-card",
} as const;

type ObtainBinaryOutcome =
  | { isOk: true; binary: AssetBinary }
  | { isOk: false; message: string; status: number };

/*
  Turn the row's asset URL (data URI or external URL) into upload bytes.
*/
export async function obtainAssetBinary(assetUrl: string): Promise<ObtainBinaryOutcome> {
  if (assetUrl.startsWith("data:")) {
    const decoded = decodeSvgDataUri(assetUrl);
    if (decoded === null) {
      return {
        isOk: false,
        status: 422,
        message: "That image isn't one we can save.",
      };
    }
    const prepared = prepareSvgBinary(decoded.svgText);
    return prepared.isOk
      ? { isOk: true, binary: prepared.binary }
      : { isOk: false, status: 422, message: prepared.message };
  }
  const fetched = await fetchBinaryResource({ url: assetUrl, maxBytes: MAX_ASSET_BYTES });
  if (!fetched.isOk) {
    return { isOk: false, status: 422, message: fetched.message };
  }
  if (!isLogoFileUsable({ byteLength: fetched.bytes.byteLength })) {
    /*
      A 200 with an empty body (an outage page's 0-byte favicon) would be
      saved as a file that renders as nothing and then replace the scan's URL.
    */
    return { isOk: false, status: 422, message: "That file is empty, so there is no image to save." };
  }
  const contentType = normalizeImageContentType(fetched.contentType);
  if (contentType === null) {
    return {
      isOk: false,
      status: 422,
      message: "That address didn't give us an image we can save.",
    };
  }
  if (contentType === "image/svg+xml") {
    /*
      SVGs are text — run the same safety gate as inline ones.
    */
    const prepared = prepareSvgBinary(new TextDecoder("utf-8").decode(fetched.bytes));
    return prepared.isOk
      ? { isOk: true, binary: prepared.binary }
      : { isOk: false, status: 422, message: prepared.message };
  }
  return { isOk: true, binary: { bytes: fetched.bytes, contentType } };
}

/*
  Rehost one asset kind of the session's active kit. Resolves either way;
  every failure carries a message written for the person.
*/
export async function rehostBrandAsset({
  convex,
  sessionId,
  kind,
  obtainBinary = obtainAssetBinary,
  uploadBinary = uploadToConvexStorage,
}: {
  convex: RehostConvexCaller;
  sessionId: string;
  kind: BrandKitAssetKind;
  /*
    Injectable so tests never touch the network.
  */
  obtainBinary?: (assetUrl: string) => Promise<ObtainBinaryOutcome>;
  uploadBinary?: (args: { postUrl: string; binary: AssetBinary }) => Promise<Id<"_storage">>;
}): Promise<RehostBrandAssetOutcome> {
  const assetNoun = ASSET_NOUNS[kind];
  try {
    /*
      1. Re-read the asset from the row — the source of truth.
    */
    const brandKit = await convex.query(api.brandKits.getActiveBrandKit, { sessionId });
    if (brandKit === null) {
      return { isOk: false, status: 404, message: "No saved brand kit found — save a kit first." };
    }
    const assetUrl = kind === "logo" ? brandKit.logoUrl : brandKit.socialImageUrl;
    if (assetUrl === undefined) {
      return { isOk: false, status: 422, message: `This kit has no ${assetNoun} to save.` };
    }
    const isAlreadySaved =
      kind === "logo"
        ? brandKit.logoConfirmedAtMs !== undefined
        : brandKit.socialImageConfirmedAtMs !== undefined;
    if (isAlreadySaved) {
      /*
        Idempotent: the row already holds the durable URL.
      */
      return { isOk: true, url: assetUrl };
    }

    /*
      2. A re-scan of the same site finds the same address. Reuse the copy
      already in the library instead of filling it with duplicates of one
      logo, now that every scan rehosts without being asked.
    */
    const isExternal = !assetUrl.startsWith("data:");
    if (isExternal) {
      const libraryAssets = await convex.query(api.assets.listForSession, { sessionId });
      const existing = libraryAssets.find(
        (asset) => asset.kind === LIBRARY_KINDS[kind] && asset.sourceUrl === assetUrl,
      );
      if (existing !== undefined) {
        const { url } = await convex.mutation(api.brandKits.confirmAsset, {
          sessionId,
          kind,
          storageId: existing.storageId,
          expectedSourceUrl: assetUrl,
        });
        return { isOk: true, url };
      }
    }

    /*
      3. Bytes: decode inline SVG locally, or fetch through the SSRF rails.
    */
    const obtained = await obtainBinary(assetUrl);
    if (!obtained.isOk) {
      return obtained;
    }

    /*
      4. Upload — the shipped server-side pattern (generate-image route).
    */
    const postUrl = await convex.mutation(api.files.generateUploadUrl, {});
    const storageId = await uploadBinary({ postUrl, binary: obtained.binary });

    /*
      5. Patch the row (durable URL, provenance, revision bump).
    */
    const { url } = await convex.mutation(api.brandKits.confirmAsset, {
      sessionId,
      kind,
      storageId,
      expectedSourceUrl: assetUrl,
    });

    /*
      6. Register the binary in the session's asset library (AFTER
      confirmAsset: a concurrent-re-scan rejection deletes the upload, and a
      just-deleted file must never gain a registry row). Failure here never
      fails the rehost — the kit row already holds the durable URL.
    */
    try {
      await convex.mutation(api.assets.register, {
        sessionId,
        storageId,
        kind: LIBRARY_KINDS[kind],
        name: brandKit.name,
        /*
          Scrape origin — inline data: URIs aren't an origin worth recording.
        */
        ...(isExternal ? { sourceUrl: assetUrl } : {}),
      });
    } catch (registerError) {
      console.error("[brand-kit] rehost library registration failed:", registerError);
    }
    return { isOk: true, url };
  } catch (error) {
    if (error instanceof ConvexError) {
      return { isOk: false, status: 409, message: String(error.data) };
    }
    console.error("[brand-kit] rehost failed:", error);
    return {
      isOk: false,
      status: 502,
      message: `We couldn't save the ${assetNoun} right now. Please try again.`,
    };
  }
}

/*
  Rehost every scanned asset the kit holds (logo, then social card). Used by
  the scan right after it saves, so the kit's images are durable before the
  scan reports done. Never throws.
*/
export async function rehostBrandKitAssets({
  convex,
  sessionId,
}: {
  convex: RehostConvexCaller;
  sessionId: string;
}): Promise<Record<BrandKitAssetKind, RehostBrandAssetOutcome>> {
  const logo = await rehostBrandAsset({ convex, sessionId, kind: "logo" });
  const socialCard = await rehostBrandAsset({ convex, sessionId, kind: "socialCard" });
  return { logo, socialCard };
}

async function uploadToConvexStorage({
  postUrl,
  binary,
}: {
  postUrl: string;
  binary: AssetBinary;
}): Promise<Id<"_storage">> {
  const uploadResponse = await fetch(postUrl, {
    method: "POST",
    headers: { "Content-Type": binary.contentType },
    body: new Blob([binary.bytes.buffer as ArrayBuffer], { type: binary.contentType }),
  });
  if (!uploadResponse.ok) {
    throw new Error(`Storage upload failed with status ${uploadResponse.status}`);
  }
  const { storageId } = (await uploadResponse.json()) as { storageId: Id<"_storage"> };
  return storageId;
}

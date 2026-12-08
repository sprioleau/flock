import path from "node:path";
import type { NextConfig } from "next";

// PostHog reverse proxy targets, following the region in NEXT_PUBLIC_POSTHOG_HOST (us.i.posthog.com or eu.i.posthog.com).
const posthogApiHost = new URL(
  process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
).hostname;
const posthogAssetHost = posthogApiHost.replace(".i.posthog.com", "-assets.i.posthog.com");

const nextConfig: NextConfig = {
  /*
    Build output directory, overridable per process.

    Two `next dev` servers sharing one `.next` corrupt each other's manifests
    and chunks — the second one to write wins, and the first starts serving
    404s for modules it just compiled. The e2e suite starts its own dev server
    (playwright.config.ts) alongside whatever the owner already has running on
    :3000, so it sets NEXT_DIST_DIR and gets its own tree. Unset — every
    ordinary `pnpm dev`, `next build`, and the Vercel build — is `.next`
    exactly as before.
  */
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  turbopack: {
    root: path.join(__dirname, "../.."),
  },
  // Dev-only Next.js tools launcher: bottom-left overlaps the chat composer.
  devIndicators: {
    position: "bottom-right",
  },
  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: `https://${posthogAssetHost}/static/:path*`,
      },
      {
        source: "/ingest/array/:path*",
        destination: `https://${posthogAssetHost}/array/:path*`,
      },
      {
        source: "/ingest/:path*",
        destination: `https://${posthogApiHost}/:path*`,
      },
    ];
  },
  // Required to support PostHog trailing slash API requests
  skipTrailingSlashRedirect: true,
};

export default nextConfig;

import path from "node:path";
import type { NextConfig } from "next";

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
  /*
    PostHog reverse proxy (src/instrumentation-client.ts sends to `/ph`).
    First-party requests survive ad blockers that drop *.posthog.com, which
    would otherwise leave web analytics and replays quietly empty.
  */
  async rewrites() {
    return [
      { source: "/ph/static/:path*", destination: "https://us-assets.i.posthog.com/static/:path*" },
      { source: "/ph/array/:path*", destination: "https://us-assets.i.posthog.com/array/:path*" },
      { source: "/ph/:path*", destination: "https://us.i.posthog.com/:path*" },
    ];
  },
  // PostHog's API paths end in a slash; redirecting them would drop the body.
  skipTrailingSlashRedirect: true,
};

export default nextConfig;

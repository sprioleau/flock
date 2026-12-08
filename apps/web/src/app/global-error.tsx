"use client";

import { useEffect } from "react";
import posthog from "posthog-js";
import "./globals.css";
import { PageStatus } from "@/components/app-shell/PageStatus";

/*
  The last resort when the root layout itself fails. It replaces the whole
  document, so it brings its own <html>, <body> and styles, and shows the
  same centered failure as app/error.tsx.
*/
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error("[app] Flock failed to load", error);
    /*
      React catches a root layout error before PostHog's exception
      autocapture can, so it is reported here.
    */
    posthog.captureException(error, { digest: error.digest, boundary: "global-error" });
  }, [error]);

  return (
    <html lang="en">
      <body className="min-h-full bg-background font-sans text-foreground antialiased">
        <PageStatus
          tone="error"
          title="Flock didn't load"
          description="Something went wrong on our side. Try again in a moment."
          primaryAction={{ label: "Try again", onClick: retry }}
          secondaryAction={{ label: "Go home", href: "/" }}
        />
      </body>
    </html>
  );
}

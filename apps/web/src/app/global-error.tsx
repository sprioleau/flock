"use client";

import posthog from "posthog-js";
import { useEffect } from "react";

/*
  Last-resort boundary for an error in the root layout. React catches it
  before PostHog's exception autocapture can, so it is reported here.
*/
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    posthog.captureException(error, { digest: error.digest, boundary: "global-error" });
  }, [error]);

  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: 32 }}>
        <h1 style={{ fontSize: 20, fontWeight: 600 }}>Something went wrong.</h1>
        <p style={{ marginTop: 8, color: "#555" }}>Flock hit an unexpected error. Try again.</p>
        <button type="button" onClick={reset} style={{ marginTop: 16 }}>
          Try again
        </button>
      </body>
    </html>
  );
}

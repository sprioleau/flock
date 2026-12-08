"use client";

import { useEffect } from "react";
import { PageStatus } from "@/components/app-shell/PageStatus";
import { DASHBOARD_PATH } from "@/lib/auth/config";

/*
  Any page that throws while loading (a Convex query that timed out, a
  server render that failed) lands here instead of Next's stock page, in the
  same centered layout as /start's failure.
*/
export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error("[app] page failed to load", error);
  }, [error]);

  return (
    <PageStatus
      tone="error"
      title="This page didn't load"
      description="Flock is having trouble right now. Try again, or head back home."
      primaryAction={{ label: "Try again", onClick: retry }}
      secondaryAction={{ label: "Go home", href: DASHBOARD_PATH }}
    />
  );
}

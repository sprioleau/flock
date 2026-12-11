"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import posthog from "posthog-js";
import { MagicLinkForm } from "@/components/auth/MagicLinkForm";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth/auth-client";
import { STUDIO_PATH } from "@/lib/auth/config";
import { SAVE_WORK_RETURNING } from "@/lib/auth/magic-link-copy";

/*
  The front door's two ways in.

  Better Auth ships no prebuilt UI, so this is the shared MagicLinkForm (the
  same "Save your work" form as the save card and the account menus) plus
  the anonymous path:

    Email me a link          → a magic link. Also how people COME BACK, on
                               any device, including one that has never seen
                               this app before.
    Continue without an      → an anonymous session, right now, no fields.
    account                    The demo's zero-friction path, kept first-class.

  The reassurance line under the anonymous option is load-bearing, not
  decoration: the single reason someone hesitates at "without an account" is
  fear of losing what they make.
*/
export function LoginPanel() {
  const router = useRouter();
  const [isEntering, setIsEntering] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);

  async function handleAnonymousEntry() {
    setIsEntering(true);
    setEntryError(null);
    try {
      const { error } = await authClient.signIn.anonymous();
      if (error) {
        setEntryError("We couldn't start a session just now. Try again in a moment.");
        setIsEntering(false);
        return;
      }
      posthog.capture("anonymous_session_started");
      router.push(STUDIO_PATH);
    } catch {
      setEntryError("We couldn't reach Flock. Check your connection and try again.");
      setIsEntering(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-5">
      <MagicLinkForm
        idPrefix="login"
        helper={SAVE_WORK_RETURNING}
        sentDescription="Open it on any device and your emails, brand kit and images will be waiting."
      />

      <div className="flex items-center gap-3" aria-hidden>
        <span className="h-px flex-1 bg-border" />
        <span className="text-xs text-muted-foreground">or</span>
        <span className="h-px flex-1 bg-border" />
      </div>

      <div className="flex flex-col gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={isEntering}
          onClick={() => void handleAnonymousEntry()}
        >
          {isEntering ? "Starting…" : "Continue without an account"}
        </Button>
        {entryError === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {entryError}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Start building right away. Add your email whenever you like and
          everything you&rsquo;ve made comes with you.
        </p>
      </div>
    </div>
  );
}

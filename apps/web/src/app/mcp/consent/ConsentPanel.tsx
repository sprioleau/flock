"use client";

import { CheckIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth/auth-client";
import { buildAuthorizeResumeUrl } from "@/lib/mcp/authorize-request";

/*
  The consent card. The client's name comes from its own registration, so
  anyone can call an app "Claude". The card therefore also shows where the
  approval is sent (the redirect host), which is the part a look-alike
  cannot fake.

  Allow and Cancel both go through Better Auth's /oauth2/consent (the
  oauthProviderClient plugin attaches the signed request from this page's
  URL) and then follow the redirect it returns: to the app with a code, or
  with access_denied.
*/

const PERMISSIONS = [
  "Create, read and edit your Flock emails",
  "Use your brand kits and images",
  "Send test emails to your own address",
];

type ClientInfo = { name: string | null; iconUrl: string | null };

export function ConsentPanel({
  clientId,
  redirectHost,
  email,
}: {
  clientId: string;
  redirectHost: string | null;
  email: string;
}) {
  const [client, setClient] = useState<ClientInfo | null>(null);
  const [pendingChoice, setPendingChoice] = useState<"allow" | "deny" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void authClient.oauth2
      .publicClient({ query: { client_id: clientId } })
      .then(({ data }) => {
        if (!isCurrent) {
          return;
        }
        const name = typeof data?.client_name === "string" && data.client_name.length > 0 ? data.client_name : null;
        const iconUrl = typeof data?.logo_uri === "string" && data.logo_uri.startsWith("https://") ? data.logo_uri : null;
        setClient({ name, iconUrl });
      })
      .catch(() => {
        if (isCurrent) {
          setClient({ name: null, iconUrl: null });
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [clientId]);

  async function choose(isAllowed: boolean) {
    setPendingChoice(isAllowed ? "allow" : "deny");
    setErrorMessage(null);
    const { data, error } = await authClient.oauth2.consent({ accept: isAllowed });
    if (error !== null || typeof data?.url !== "string") {
      /*
        The signed request on this page lasts 10 minutes. When it has run
        out, start the same request again: the authorization server checks
        it afresh and comes back here with a new signature.
      */
      if (error?.status === 400) {
        window.location.assign(buildAuthorizeResumeUrl(new URLSearchParams(window.location.search)));
        return;
      }
      setPendingChoice(null);
      setErrorMessage(error?.message ?? "We couldn't finish connecting. Start again from Claude.");
      return;
    }
    window.location.assign(data.url);
  }

  const appName = client?.name ?? "This app";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        {client?.iconUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={client.iconUrl} alt="" className="size-10 rounded-lg border border-border" />
        ) : null}
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-sm font-semibold text-foreground break-words">
            {client === null ? "Loading…" : `${appName} wants to use Flock as you`}
          </h2>
          <p className="text-sm text-muted-foreground">
            Signed in as <strong className="font-semibold break-all text-foreground">{email}</strong>
          </p>
        </div>
      </div>

      <ul className="flex flex-col gap-2">
        {PERMISSIONS.map((permission) => (
          <li key={permission} className="flex gap-2 text-sm text-muted-foreground">
            <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span>{permission}</span>
          </li>
        ))}
      </ul>

      {redirectHost === null ? null : (
        <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          Allowing sends you back to <strong className="font-semibold break-all text-foreground">{redirectHost}</strong>.
          Only allow it if you just asked Claude or another app you trust to connect to Flock.
        </p>
      )}

      {errorMessage === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <Button type="button" disabled={pendingChoice !== null} onClick={() => void choose(true)}>
          {pendingChoice === "allow" ? "Allowing…" : "Allow"}
        </Button>
        <Button type="button" variant="outline" disabled={pendingChoice !== null} onClick={() => void choose(false)}>
          {pendingChoice === "deny" ? "Cancelling…" : "Cancel"}
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">
        You can disconnect it at any time from Flock&rsquo;s Connect Claude page. Signing out of Flock in this browser
        disconnects it too.
      </p>
    </div>
  );
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthPageLayout } from "@/components/auth/AuthPageLayout";
import { MagicLinkForm } from "@/components/auth/MagicLinkForm";
import { fetchAuthQuery } from "@/lib/auth/auth-server";
import { hasAuthorizeRequest, readAuthorizeSummary, toQueryString } from "@/lib/mcp/authorize-request";
import { isMcpEnabled } from "@/lib/mcp/config";
import { api } from "@convex/_generated/api";
import { ConsentPanel } from "./ConsentPanel";

/*
  /mcp/consent: Flock's OAuth consent page for MCP clients (convex/authMcp.ts
  names it as `consentPage`). Better Auth sends a signed-in person here, with
  the client's signed authorization request in the query, the first time a
  client asks to act for them.

  A guest session cannot approve (convex/auth.ts refuses it server-side), so
  a guest is asked to sign in with email first. That link returns to
  /mcp/sign-in, which restarts the request with a fresh signature: the one
  on this page lasts 10 minutes, a magic link round trip can take longer.
*/

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Allow access — Flock",
  description: "Choose whether an app may use Flock as you.",
};

async function readCurrentUser(): Promise<{ email: string; isAnonymous: boolean } | null> {
  try {
    const user = await fetchAuthQuery(api.auth.getCurrentUser, {});
    return user === null ? null : { email: user.email, isAnonymous: user.isAnonymous };
  } catch {
    return null;
  }
}

export default async function McpConsentPage({ searchParams }: PageProps<"/mcp/consent">) {
  if (!isMcpEnabled()) {
    notFound();
  }
  const params = await searchParams;
  if (!hasAuthorizeRequest(params)) {
    return (
      <AuthPageLayout title="Allow access" description="This page opens from Claude when you connect Flock.">
        <p className="text-sm text-muted-foreground">
          Start from Claude: add Flock as a connector there and it will bring you back here.
        </p>
      </AuthPageLayout>
    );
  }
  const user = await readCurrentUser();
  if (user === null || user.isAnonymous) {
    return (
      <AuthPageLayout
        title="Sign in to connect"
        description="Only a Flock account with an email can connect an app. Sign in, then you choose whether to allow it."
      >
        <MagicLinkForm
          idPrefix="mcp-consent"
          returnTo={`/mcp/sign-in?${toQueryString(params)}`}
          title="Sign in to Flock"
          description="We email you a link, no password."
          sentDescription="Open it on this device to carry on connecting."
        />
      </AuthPageLayout>
    );
  }
  const summary = readAuthorizeSummary(params);
  return (
    <AuthPageLayout title="Allow access" description="Choose whether this app may use Flock as you.">
      <ConsentPanel clientId={summary.clientId} redirectHost={summary.redirectHost} email={user.email} />
    </AuthPageLayout>
  );
}

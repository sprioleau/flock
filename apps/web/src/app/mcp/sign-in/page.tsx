import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AuthPageLayout } from "@/components/auth/AuthPageLayout";
import { MagicLinkForm } from "@/components/auth/MagicLinkForm";
import { readVisitorStateSafely } from "@/lib/auth/auth-server";
import { isAuthEnabled } from "@/lib/auth/config";
import { buildAuthorizeResumeUrl, hasAuthorizeRequest, toQueryString } from "@/lib/mcp/authorize-request";
import { isMcpEnabled } from "@/lib/mcp/config";

/*
  /mcp/sign-in: Flock's OAuth login page for MCP clients (convex/authMcp.ts
  names it as `loginPage`). Better Auth sends the person here, with the
  client's signed authorization request in the query, when they are not
  signed in.

  Only an account with an email can connect Claude, so a guest session is
  asked to sign in too. The magic link comes back to this same URL, and a
  signed-in visitor is sent straight on to the authorization endpoint with
  the client's original request (lib/mcp/authorize-request.ts explains why
  that is safe), which then shows the consent screen.
*/

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in to connect — Flock",
  description: "Sign in to Flock to connect an app.",
};

const TITLE = "Sign in to connect";

export default async function McpSignInPage({ searchParams }: PageProps<"/mcp/sign-in">) {
  if (!isMcpEnabled()) {
    notFound();
  }
  const params = await searchParams;
  if (!hasAuthorizeRequest(params)) {
    return (
      <AuthPageLayout title={TITLE} description="This page opens from Claude when you connect Flock.">
        <p className="text-sm text-muted-foreground">
          Start from Claude: add Flock as a connector there and it will bring you back here to sign in.
        </p>
      </AuthPageLayout>
    );
  }
  if (isAuthEnabled() && (await readVisitorStateSafely()) === "claimed") {
    redirect(buildAuthorizeResumeUrl(params));
  }
  return (
    <AuthPageLayout
      title={TITLE}
      description="An app wants to use Flock as you. Sign in with your email first, then you choose whether to allow it."
      footer={<p>Opened the link on another device? Come back to this tab once you have signed in.</p>}
    >
      <MagicLinkForm
        idPrefix="mcp-sign-in"
        returnTo={`/mcp/sign-in?${toQueryString(params)}`}
        title="Sign in to Flock"
        description="We email you a link, no password."
        sentDescription="Open it on this device to carry on connecting."
      />
    </AuthPageLayout>
  );
}

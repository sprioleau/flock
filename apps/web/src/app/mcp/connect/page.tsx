import type { Metadata } from "next";
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import path from "node:path";
import { AuthPageLayout } from "@/components/auth/AuthPageLayout";
import { Button } from "@/components/ui/button";
import { resolveMcpCaller } from "@/lib/mcp/caller";
import { isMcpEnabled, SESSION_COOKIE_NAMES } from "@/lib/mcp/config";
import { ConnectedApps, ConnectorSetup, TokenSetup } from "./ConnectPanel";

/*
  /mcp/connect: how someone connects Claude to Flock. 404 when
  FLOCK_MCP_ENABLED is "false".

  The way to connect is the endpoint URL as a custom connector: Claude then
  signs the person in through Flock (OAuth, convex/authMcp.ts), so this page
  needs no sign-in to show it. A signed-in person also sees the apps they
  have connected, with Disconnect, and the older pasted-token setup folded
  away for configurations made before OAuth.
*/

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Connect Claude — Flock",
  description: "Draft, edit and preview Flock emails from Claude.",
};

const TITLE = "Connect Claude to Flock";
const DESCRIPTION = "Draft, edit and preview your emails from Claude, Claude Desktop or Claude Code.";

async function readSessionToken(): Promise<string | null> {
  const store = await cookies();
  for (const name of SESSION_COOKIE_NAMES) {
    const value = store.get(name)?.value;
    if (value !== undefined && value.length > 0) {
      return value;
    }
  }
  return null;
}

async function readOrigin(): Promise<string> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${protocol}://${host}`;
}

export default async function McpConnectPage() {
  if (!isMcpEnabled()) {
    notFound();
  }
  const token = await readSessionToken();
  const resolved =
    token === null
      ? null
      : await resolveMcpCaller(
          new Request("http://localhost/api/mcp", { headers: { authorization: `Bearer ${token}` } }),
        );

  const origin = await readOrigin();
  const isSignedIn = token !== null && resolved !== null && resolved.isOk;

  return (
    <AuthPageLayout
      title={TITLE}
      description={DESCRIPTION}
      width="wide"
      footer={<p>Ask Claude to scrape a brand, draft from a web page, show previews and send you a test.</p>}
    >
      <div className="flex flex-col gap-6">
        <ConnectorSetup origin={origin} />
        {isSignedIn ? (
          <>
            <ConnectedApps />
            <TokenSetup
              token={token}
              email={resolved.caller.email}
              origin={origin}
              bridgePath={path.join(process.cwd(), "scripts", "flock-mcp-bridge.mjs")}
            />
          </>
        ) : (
          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-sm text-muted-foreground">Sign in to see the apps you have connected.</p>
            <Button variant="outline" size="sm" render={<Link href="/login" />}>
              Sign in
            </Button>
          </div>
        )}
      </div>
    </AuthPageLayout>
  );
}

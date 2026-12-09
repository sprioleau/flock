import type { Metadata } from "next";
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import path from "node:path";
import { AuthPageLayout } from "@/components/auth/AuthPageLayout";
import { Button } from "@/components/ui/button";
import { resolveMcpCaller } from "@/lib/mcp/caller";
import { isMcpEnabled, SESSION_COOKIE_NAMES } from "@/lib/mcp/config";
import { ConnectPanel } from "./ConnectPanel";

/*
  /mcp/connect: how a signed-in person connects Claude to Flock in the
  development slice. 404 when FLOCK_MCP_ENABLED is "false".

  It gives the person setup for Claude Desktop and Claude Code built around
  their own session token, the same one their browser already holds. OAuth
  replaces this page before the server is offered to anyone else.
*/

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Connect Claude — Flock",
  description: "Draft, edit and preview Flock emails from Claude.",
};

const TITLE = "Connect Claude to Flock";
const DESCRIPTION = "Draft, edit and preview your emails from Claude Desktop or Claude Code.";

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

  if (token === null || resolved === null || !resolved.isOk) {
    return (
      <AuthPageLayout title={TITLE} description={DESCRIPTION}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">Sign in first, then come back to this page.</p>
          <Button render={<Link href="/login" />}>Sign in to Flock</Button>
        </div>
      </AuthPageLayout>
    );
  }

  return (
    <AuthPageLayout
      title={TITLE}
      description={DESCRIPTION}
      width="wide"
      footer={<p>Ask Claude to scrape a brand, draft from a web page, show previews and send you a test.</p>}
    >
      <ConnectPanel
        token={token}
        email={resolved.caller.email}
        origin={await readOrigin()}
        bridgePath={path.join(process.cwd(), "scripts", "flock-mcp-bridge.mjs")}
      />
    </AuthPageLayout>
  );
}

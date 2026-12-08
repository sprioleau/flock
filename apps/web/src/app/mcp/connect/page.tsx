import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { resolveMcpCaller } from "@/lib/mcp/caller";
import { isMcpEnabled, SESSION_COOKIE_NAMES } from "@/lib/mcp/config";

/*
  /mcp/connect: how a signed-in person connects Claude to Flock in the
  development slice. 404 unless FLOCK_MCP_ENABLED is on.

  It shows the person their own session token, folded away until they open
  it, inside ready-to-paste config for Claude Desktop and Claude Code. The
  token is the same one their browser already holds; OAuth replaces this
  page before the server is offered to anyone else.
*/

export const dynamic = "force-dynamic";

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

export default async function McpConnectPage() {
  if (!isMcpEnabled()) {
    notFound();
  }
  const token = await readSessionToken();
  const caller =
    token === null
      ? null
      : await resolveMcpCaller(
          new Request("http://localhost/api/mcp", { headers: { authorization: `Bearer ${token}` } }),
        );
  const isSignedIn = caller !== null && caller.isOk;
  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${protocol}://${host}`;

  return (
    <main style={{ maxWidth: 720, margin: "48px auto", padding: "0 24px", fontFamily: "system-ui, sans-serif", lineHeight: 1.5 }}>
      <h1>Connect Claude to Flock</h1>
      {!isSignedIn || token === null ? (
        <p>
          <a href="/login">Sign in to Flock</a> first, then come back to this page.
        </p>
      ) : (
        <ConnectInstructions token={token} email={caller.caller.email} origin={origin} />
      )}
    </main>
  );
}

function ConnectInstructions({ token, email, origin }: { token: string; email: string | null; origin: string }) {
  const desktopConfig = JSON.stringify(
    {
      mcpServers: {
        flock: {
          command: "node",
          args: ["<path to flock>/apps/web/scripts/flock-mcp-bridge.mjs"],
          env: { FLOCK_MCP_URL: `${origin}/api/mcp`, FLOCK_MCP_TOKEN: token },
        },
      },
    },
    null,
    2,
  );
  const claudeCodeCommand = `claude mcp add --transport http flock ${origin}/api/mcp --header "Authorization: Bearer ${token}"`;
  return (
    <>
      <p>Signed in as {email ?? "a guest"}. Tools act as you and can see only your emails and brands.</p>
      <p>This token is your Flock sign-in. Treat it like a password and keep it out of shared files.</p>
      <details>
        <summary>Show my token and config</summary>
        <h2>Claude Code</h2>
        <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{claudeCodeCommand}</pre>
        <h2>Claude Desktop</h2>
        <p>Add this to claude_desktop_config.json, then restart Claude Desktop.</p>
        <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{desktopConfig}</pre>
        <h2>Token</h2>
        <pre data-testid="mcp-token" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{token}</pre>
      </details>
    </>
  );
}

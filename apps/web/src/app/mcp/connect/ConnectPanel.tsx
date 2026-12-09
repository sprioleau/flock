"use client";

import { CheckIcon, ChevronDownIcon, CopyIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { UnderlineTab } from "@/components/ui/underline-tab";
import { authClient } from "@/lib/auth/auth-client";

/*
  /mcp/connect. The main path is the endpoint URL itself: every Claude app
  can add it as a custom connector and then signs the person in through
  Flock (OAuth), so there is nothing secret to copy. The pasted-token setup
  from before OAuth stays available, folded away, for people who already use
  it or whose client cannot do OAuth.
*/

type ClientKind = "claude" | "code";

const TOKEN_MASK = "••••••••••••••••";

function buildDesktopConfig({ token, origin, bridgePath }: { token: string; origin: string; bridgePath: string }) {
  return JSON.stringify(
    {
      mcpServers: {
        flock: {
          command: "node",
          args: [bridgePath],
          env: { FLOCK_MCP_URL: `${origin}/api/mcp`, FLOCK_MCP_TOKEN: token },
        },
      },
    },
    null,
    2,
  );
}

function buildClaudeCodeTokenCommand({ token, origin }: { token: string; origin: string }) {
  return `claude mcp add --transport http --scope user flock ${origin}/api/mcp --header "Authorization: Bearer ${token}"`;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [hasCopied, setHasCopied] = useState(false);
  async function handleCopy() {
    await navigator.clipboard.writeText(value);
    setHasCopied(true);
    window.setTimeout(() => setHasCopied(false), 1600);
  }
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()}>
      {hasCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {hasCopied ? "Copied" : label}
    </Button>
  );
}

function CodeBlock({ shown, copied, copyLabel }: { shown: string; copied: string; copyLabel: string }) {
  return (
    <div className="flex flex-col gap-2">
      <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre text-foreground">
        {shown}
      </pre>
      <div className="flex justify-end">
        <CopyButton value={copied} label={copyLabel} />
      </div>
    </div>
  );
}

function Step({ number, children }: { number: number; children: ReactNode }) {
  return (
    <li className="flex gap-3 text-sm text-muted-foreground">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
        {number}
      </span>
      <span>{children}</span>
    </li>
  );
}

function InlineCode({ children }: { children: ReactNode }) {
  return <code className="font-mono text-xs text-foreground">{children}</code>;
}

/*
  The connector URL and how to add it, for anyone, signed in or not.
*/
export function ConnectorSetup({ origin }: { origin: string }) {
  const [client, setClient] = useState<ClientKind>("claude");
  const url = `${origin}/api/mcp`;
  const codeCommand = `claude mcp add --transport http --scope user flock ${url}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-foreground">Add Flock as a custom connector</p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-muted/50 px-3 py-2 font-mono text-xs text-foreground">
            {url}
          </code>
          <CopyButton value={url} label="Copy URL" />
        </div>
      </div>

      <div role="tablist" aria-label="Claude app" className="flex h-9 border-b border-border">
        <UnderlineTab
          label="Claude and Claude Desktop"
          isActive={client === "claude"}
          onSelect={() => setClient("claude")}
        />
        <UnderlineTab label="Claude Code" isActive={client === "code"} onSelect={() => setClient("code")} />
      </div>

      {client === "claude" ? (
        <ol className="flex flex-col gap-2">
          <Step number={1}>In Claude, open Settings, then Connectors, and choose Add custom connector.</Step>
          <Step number={2}>Name it Flock and paste the URL above.</Step>
          <Step number={3}>Choose Connect. Claude opens Flock so you can sign in and allow access.</Step>
        </ol>
      ) : (
        <div className="flex flex-col gap-4">
          <ol className="flex flex-col gap-2">
            <Step number={1}>Run this in a terminal.</Step>
            <Step number={2}>
              Start <InlineCode>claude</InlineCode>, run <InlineCode>/mcp</InlineCode>, pick flock and choose
              Authenticate. Your browser opens Flock so you can sign in and allow access. Keep Claude Code open on
              that screen until it says it is connected; if you see &ldquo;localhost refused to connect&rdquo;, choose
              Authenticate again.
            </Step>
          </ol>
          <CodeBlock shown={codeCommand} copied={codeCommand} copyLabel="Copy command" />
        </div>
      )}
    </div>
  );
}

type ConnectedApp = { consentId: string; name: string; connectedAtMs: number | null };

function readConsentList(data: unknown): Array<{ id: string; clientId: string; createdAt: unknown }> {
  if (!Array.isArray(data)) {
    return [];
  }
  return data.flatMap((item) => {
    const record = item as { id?: unknown; clientId?: unknown; createdAt?: unknown };
    return typeof record.id === "string" && typeof record.clientId === "string"
      ? [{ id: record.id, clientId: record.clientId, createdAt: record.createdAt }]
      : [];
  });
}

function readTimeMs(value: unknown): number | null {
  const timeMs = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timeMs) ? timeMs : null;
}

/*
  Apps this person has allowed, each with Disconnect. Disconnecting deletes
  the consent, and Flock's token bridge refuses any token whose app has no
  consent (convex/authMcp.ts), so the app loses access on its next call.
*/
export function ConnectedApps() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;
    async function loadConnectedApps() {
      const { data, error } = await authClient.oauth2.getConsents();
      const consents = error === null ? readConsentList(data) : [];
      const named = await Promise.all(
        consents.map(async (consent) => {
          const { data: client } = await authClient.oauth2
            .publicClient({ query: { client_id: consent.clientId } })
            .catch(() => ({ data: null }));
          const name =
            typeof client?.client_name === "string" && client.client_name.length > 0 ? client.client_name : "An app";
          return { consentId: consent.id, name, connectedAtMs: readTimeMs(consent.createdAt) };
        }),
      );
      if (!isCancelled) {
        setApps(named);
      }
    }
    void loadConnectedApps();
    return () => {
      isCancelled = true;
    };
  }, []);

  async function disconnect(consentId: string) {
    setDisconnectingId(consentId);
    setErrorMessage(null);
    const { error } = await authClient.oauth2.deleteConsent({ id: consentId });
    setDisconnectingId(null);
    if (error !== null) {
      setErrorMessage("We couldn't disconnect that app. Try again in a moment.");
      return;
    }
    setApps((current) => current?.filter((app) => app.consentId !== consentId) ?? null);
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-semibold text-foreground">Connected apps</p>
      {apps === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : apps.length === 0 ? (
        <p className="text-sm text-muted-foreground">No apps are connected yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {apps.map((app) => (
            <li key={app.consentId} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm text-foreground">{app.name}</span>
                {app.connectedAtMs === null ? null : (
                  <span className="text-xs text-muted-foreground">
                    Connected {new Date(app.connectedAtMs).toLocaleDateString()}
                  </span>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disconnectingId !== null}
                onClick={() => void disconnect(app.consentId)}
              >
                {disconnectingId === app.consentId ? "Disconnecting…" : "Disconnect"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {errorMessage === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage}
        </p>
      )}
    </div>
  );
}

/*
  The pre-OAuth setup: the person's own session token pasted into a config.
  Still works, folded away so the connector URL reads as the way to do it.
*/
export function TokenSetup({
  token,
  email,
  origin,
  bridgePath,
}: {
  token: string;
  email: string | null;
  origin: string;
  bridgePath: string;
}) {
  const [client, setClient] = useState<"desktop" | "code">("desktop");
  const [isTokenShown, setIsTokenShown] = useState(false);
  const shownToken = isTokenShown ? token : TOKEN_MASK;

  return (
    <Collapsible className="flex flex-col gap-4">
      <CollapsibleTrigger className="group flex items-center justify-between gap-2 text-left text-sm font-medium text-muted-foreground hover:text-foreground">
        Use a token instead
        <ChevronDownIcon className="size-4 transition-transform group-data-[panel-open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-sm text-muted-foreground">
            For setups made before sign-in through Claude. Connecting as{" "}
            <strong className="font-semibold break-all text-foreground">{email ?? "a guest"}</strong>
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setIsTokenShown((isShown) => !isShown)}
            aria-pressed={isTokenShown}
          >
            {isTokenShown ? <EyeOffIcon aria-hidden /> : <EyeIcon aria-hidden />}
            {isTokenShown ? "Hide token" : "Show token"}
          </Button>
        </div>

        <div role="tablist" aria-label="Claude app for token setup" className="flex h-9 border-b border-border">
          <UnderlineTab label="Claude Desktop" isActive={client === "desktop"} onSelect={() => setClient("desktop")} />
          <UnderlineTab label="Claude Code" isActive={client === "code"} onSelect={() => setClient("code")} />
        </div>

        {client === "desktop" ? (
          <div className="flex flex-col gap-4">
            <ol className="flex flex-col gap-2">
              <Step number={1}>Copy the config below.</Step>
              <Step number={2}>
                In Claude Desktop, open Settings, then Developer, then Edit Config, and add it to{" "}
                <InlineCode>claude_desktop_config.json</InlineCode>.
              </Step>
              <Step number={3}>Quit Claude Desktop fully and reopen it. Flock appears in the tools menu.</Step>
            </ol>
            <CodeBlock
              shown={buildDesktopConfig({ token: shownToken, origin, bridgePath })}
              copied={buildDesktopConfig({ token, origin, bridgePath })}
              copyLabel="Copy config"
            />
          </div>
        ) : (
          <CodeBlock
            shown={buildClaudeCodeTokenCommand({ token: shownToken, origin })}
            copied={buildClaudeCodeTokenCommand({ token, origin })}
            copyLabel="Copy command"
          />
        )}

        <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          The token is your Flock sign-in. Claude acts as you and sees only your emails and brands. Keep it out of
          shared files; signing out of Flock revokes it.
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}

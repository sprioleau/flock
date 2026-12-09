"use client";

import { CheckIcon, CopyIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { UnderlineTab } from "@/components/ui/underline-tab";

/*
  The signed-in half of /mcp/connect: ready-to-paste setup for each Claude
  client. The token is masked on screen until the person asks to see it;
  Copy always copies the real value, so most people never need to reveal it.
*/

type ClientKind = "desktop" | "code";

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

function buildClaudeCodeCommand({ token, origin }: { token: string; origin: string }) {
  return `claude mcp add --transport http flock ${origin}/api/mcp --header "Authorization: Bearer ${token}"`;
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

function Step({ number, children }: { number: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 text-sm text-muted-foreground">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
        {number}
      </span>
      <span>{children}</span>
    </li>
  );
}

export function ConnectPanel({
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
  const [client, setClient] = useState<ClientKind>("desktop");
  const [isTokenShown, setIsTokenShown] = useState(false);
  const shownToken = isTokenShown ? token : TOKEN_MASK;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-sm text-muted-foreground">
          Connecting as{" "}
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

      <div role="tablist" aria-label="Claude app" className="flex h-9 border-b border-border">
        <UnderlineTab label="Claude Desktop" isActive={client === "desktop"} onSelect={() => setClient("desktop")} />
        <UnderlineTab label="Claude Code" isActive={client === "code"} onSelect={() => setClient("code")} />
      </div>

      {client === "desktop" ? (
        <div className="flex flex-col gap-4">
          <ol className="flex flex-col gap-2">
            <Step number={1}>Copy the config below.</Step>
            <Step number={2}>
              In Claude Desktop, open Settings, then Developer, then Edit Config, and add it to{" "}
              <code className="font-mono text-xs text-foreground">claude_desktop_config.json</code>.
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
        <div className="flex flex-col gap-4">
          <ol className="flex flex-col gap-2">
            <Step number={1}>Run this in a terminal.</Step>
            <Step number={2}>
              Start <code className="font-mono text-xs text-foreground">claude</code> and ask it to draft an email
              with Flock.
            </Step>
          </ol>
          <CodeBlock
            shown={buildClaudeCodeCommand({ token: shownToken, origin })}
            copied={buildClaudeCodeCommand({ token, origin })}
            copyLabel="Copy command"
          />
        </div>
      )}

      <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        The token is your Flock sign-in. Claude acts as you and sees only your emails and brands. Keep it out of
        shared files; signing out of Flock revokes it.
      </p>
    </div>
  );
}

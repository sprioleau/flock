"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { ArrowRightIcon, MailIcon, PaletteIcon, WorkflowIcon, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { buildCanvasHref, formatRelativeTime } from "@/components/dashboard/canvas-summary";
import { resolveDashboardAttribution } from "@/components/dashboard/dashboard-attribution";
import { EmailTitle } from "@/components/dashboard/EmailTitle";
import { useSessionId } from "@/components/flows/use-session-id";
import { Button } from "@/components/ui/button";
import { BRAND_PATH, EMAILS_PATH, FLOWS_PATH, STUDIO_PATH } from "@/lib/auth/config";
import { useFlockAuth } from "@/lib/auth/use-flock-auth";

const RECENT_LIMIT = 5;

/*
  Home: a start page for finding your way around. Three ways to begin at the
  top, then what you touched most recently in emails and flows, so coming
  back to work is one click.
*/
export function HomePage() {
  const { credits, identity, isEnabled, isSessionPending } = useFlockAuth();
  const sessionId = useSessionId();
  const attribution = resolveDashboardAttribution({
    isAuthEnabled: isEnabled,
    isAuthSessionPending: isSessionPending,
    identity,
    credits,
  });
  const canvases = useQuery(
    api.canvases.listMyCanvases,
    attribution === "resolving" || sessionId === null ? "skip" : { sessionId },
  );
  const flows = useQuery(api.flows.listMyFlows, sessionId === null ? "skip" : { sessionId });
  const brandKit = useQuery(api.brandKits.getActiveBrandKit, sessionId === null ? "skip" : { sessionId });
  const [nowMs] = useState(() => Date.now());

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-6 py-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Home</h1>
        <p className="text-sm text-muted-foreground">Start something new or pick up where you left off.</p>
      </header>

      <section aria-label="Start something" className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <StartCard
          href={STUDIO_PATH}
          icon={MailIcon}
          title="New email"
          description="Describe the email you want and edit it on the canvas."
        />
        <StartCard
          href={FLOWS_PATH}
          icon={WorkflowIcon}
          title="Make assets with a flow"
          description="Wire prompts, images and your brand together."
        />
        <StartCard
          href={BRAND_PATH}
          icon={PaletteIcon}
          title={brandKit?.name ?? "Your brand"}
          description="Email design, colors, fonts and voice."
        >
          {(brandKit?.colors?.length ?? 0) > 0 && (
            <span className="flex gap-1" aria-hidden>
              {brandKit?.colors?.slice(0, 6).map((color) => (
                <span key={color.id} className="size-4 rounded-full border" style={{ background: color.hex }} />
              ))}
            </span>
          )}
        </StartCard>
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <RecentList
          title="Recent emails"
          seeAllHref={EMAILS_PATH}
          isLoading={canvases === undefined && attribution !== "unattributed"}
          emptyText="No emails yet."
          items={(canvases ?? []).slice(0, RECENT_LIMIT).map((entry) => ({
            key: entry.canvasId,
            href: buildCanvasHref({ canvasId: entry.canvasId, entryDocumentId: entry.entryDocumentId }),
            title: (
              <EmailTitle
                canvasId={entry.canvasId}
                title={entry.title}
                isTitleDerived={entry.isTitleDerived}
                createdAtMs={entry.createdAtMs}
                sessionId={sessionId}
              />
            ),
            detail: formatRelativeTime({ timestampMs: entry.updatedAtMs, nowMs }),
          }))}
        />
        <RecentList
          title="Recent flows"
          seeAllHref={FLOWS_PATH}
          isLoading={flows === undefined}
          emptyText="No flows yet."
          items={(flows ?? []).slice(0, RECENT_LIMIT).map((flow) => ({
            key: flow.flowId,
            href: `${FLOWS_PATH}/${flow.flowId}`,
            title: flow.title,
            detail: formatRelativeTime({ timestampMs: flow.updatedAtMs, nowMs }),
          }))}
        />
      </div>
    </div>
  );
}

function StartCard({
  href,
  icon: Icon,
  title,
  description,
  children,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col gap-3 rounded-xl border bg-card p-4 outline-none transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <span className="flex items-center justify-between">
        <span className="flex size-9 items-center justify-center rounded-lg bg-muted">
          <Icon className="size-4" aria-hidden />
        </span>
        {children}
      </span>
      <span className="flex flex-col gap-1">
        <span className="flex items-center gap-1 text-sm font-medium">
          {title}
          <ArrowRightIcon className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
        </span>
        <span className="text-sm text-muted-foreground">{description}</span>
      </span>
    </Link>
  );
}

type RecentItem = { key: string; href: string; title: ReactNode; detail: string };

function RecentList({
  title,
  seeAllHref,
  isLoading,
  emptyText,
  items,
}: {
  title: string;
  seeAllHref: string;
  isLoading: boolean;
  emptyText: string;
  items: RecentItem[];
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">{title}</h2>
        <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={seeAllHref} />}>
          See all
        </Button>
      </div>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {items.map((item) => (
            <li key={item.key}>
              <Link
                href={item.href}
                className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm outline-none hover:bg-muted/60 focus-visible:bg-muted"
              >
                <span className="truncate">{item.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{item.detail}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

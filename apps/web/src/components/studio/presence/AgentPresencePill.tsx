"use client";

import { useSyncExternalStore } from "react";
import { AgentAvatar, type AgentAvatarValue } from "@/components/studio/personas/AgentAvatar";
import { cn } from "@/lib/utils";

/*
  Audit proposal (2026-12): agent presence as an always-on name pill, after
  the shared-canvas grammar in the ThinkingAI launch video. A fully rounded
  pill in the agent's solid color, the AgentAvatar thumbnail on the left with
  a thin white ring and the name in white semibold text on the right.

  Behind a local preference so the owner can compare it with the current
  hover-revealed chip before deciding: localStorage "flock:presence-style"
  set to "pill" turns it on. Anything else keeps today's look.
*/

export const PRESENCE_STYLE_STORAGE_KEY = "flock:presence-style";

function readIsPillStyle(): boolean {
  try {
    return window.localStorage.getItem(PRESENCE_STYLE_STORAGE_KEY) === "pill";
  } catch {
    return false;
  }
}

function subscribeToPresenceStyle(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

export function useIsPillPresenceStyle(): boolean {
  return useSyncExternalStore(subscribeToPresenceStyle, readIsPillStyle, () => false);
}

export function AgentPresencePill({
  name,
  color,
  avatar,
  label,
  className,
  isMuted = false,
}: {
  name: string;
  color: string;
  avatar?: AgentAvatarValue | null;
  label?: string;
  className?: string;
  isMuted?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-44 shrink-0 items-center gap-1 rounded-full py-0.5 pr-2 pl-0.5 text-[11px] leading-4 font-semibold text-white",
        "shadow-[0_1px_2px_rgb(0_0_0/0.18),0_2px_6px_rgb(0_0_0/0.12)]",
        isMuted && "opacity-70",
        className,
      )}
      style={{ backgroundColor: color }}
      data-testid="agent-presence-pill"
    >
      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-white/95 ring-1 ring-white">
        <AgentAvatar name={name} color={color} avatar={avatar ?? undefined} size={14} />
      </span>
      <span className="truncate">{label ?? name}</span>
    </span>
  );
}

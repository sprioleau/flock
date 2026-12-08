"use client";

import { useId } from "react";
import { useQuery } from "convex/react";
import {
  CalendarCheckIcon,
  ListChecksIcon,
  MessageSquareQuoteIcon,
  PaletteIcon,
  type LucideIcon,
} from "lucide-react";
import { api } from "@convex/_generated/api";
import { buildRoundedPentagonPath } from "@/components/studio/presence/AgentAvatarPentagon";
import { cn } from "@/lib/utils";

/*
  The one avatar for an AI agent (persona), used everywhere an agent shows
  up: the presence facepile, block presence chips, the review prompt, the
  agent editor and the recommendations list.

  Shape still encodes kind (owner spec 2026-07-31): agents are a point-up
  rounded pentagon, humans keep the circle. Inside the pentagon, in order of
  preference: the agent's uploaded image, its Lucide icon, or the first
  letter of its name on the agent color.
*/

export type AgentAvatarValue = { kind: "icon"; name: string } | { kind: "image"; url: string };

/*
  Icon names the server accepts (convex/personas.ts PERSONA_AVATAR_ICON_NAMES)
  mapped to components. A test keeps the two lists in step.
*/
export const AGENT_AVATAR_ICONS: Record<string, LucideIcon> = {
  MessageSquareQuote: MessageSquareQuoteIcon,
  Palette: PaletteIcon,
  ListChecks: ListChecksIcon,
  CalendarCheck: CalendarCheckIcon,
};

export type AgentAvatarSize = "xs" | "sm" | "md" | "lg";

/*
  Pixel box per size. Icons and initials scale with it.
*/
const SIZE_PIXELS: Record<AgentAvatarSize, number> = {
  xs: 16,
  sm: 24,
  md: 32,
  lg: 56,
};

const VIEWBOX_SIZE = 28;
const CENTER_X = 14;
const CENTER_Y = 14.6;

/*
  With a ring the colored pentagon shrinks to leave a background-colored
  band, which separates overlapping avatars in a stack the way the circles'
  ring-2 does.
*/
const FRONT_RADIUS_WITH_RING = 12.2;
const FRONT_RADIUS_BARE = 13.6;
const RING_RADIUS = 14.2;

const FRONT_PATH_WITH_RING = buildRoundedPentagonPath({
  centerX: CENTER_X,
  centerY: CENTER_Y,
  radius: FRONT_RADIUS_WITH_RING,
  cornerTrim: 3,
});

const FRONT_PATH_BARE = buildRoundedPentagonPath({
  centerX: CENTER_X,
  centerY: CENTER_Y,
  radius: FRONT_RADIUS_BARE,
  cornerTrim: 3.3,
});

/*
  Image avatars sit inside a slightly smaller pentagon so the agent's color
  stays visible as a thin frame around the photo, keeping one silhouette for
  image and glyph avatars (white areas of a photo no longer read as a gap).
*/
const IMAGE_FRAME_INSET = 1.8;

const IMAGE_PATH_WITH_RING = buildRoundedPentagonPath({
  centerX: CENTER_X,
  centerY: CENTER_Y,
  radius: FRONT_RADIUS_WITH_RING - IMAGE_FRAME_INSET,
  cornerTrim: 2.6,
});

const IMAGE_PATH_BARE = buildRoundedPentagonPath({
  centerX: CENTER_X,
  centerY: CENTER_Y,
  radius: FRONT_RADIUS_BARE - IMAGE_FRAME_INSET,
  cornerTrim: 2.9,
});

const RING_PATH = buildRoundedPentagonPath({
  centerX: CENTER_X,
  centerY: CENTER_Y,
  radius: RING_RADIUS,
  cornerTrim: 3.6,
});

export function getAgentInitial(name: string): string {
  return name.trim().charAt(0).toUpperCase();
}

/*
  Which glyph sits inside the pentagon. Pure, so a test can pin the
  fallback order without rendering.
*/
export function resolveAgentAvatarGlyph(
  avatar: AgentAvatarValue | undefined,
): { kind: "image"; url: string } | { kind: "icon"; Icon: LucideIcon } | { kind: "initial" } {
  if (avatar?.kind === "image") {
    return { kind: "image", url: avatar.url };
  }
  if (avatar?.kind === "icon") {
    const Icon = AGENT_AVATAR_ICONS[avatar.name];
    if (Icon !== undefined) {
      return { kind: "icon", Icon };
    }
  }
  return { kind: "initial" };
}

interface AgentAvatarProps {
  name: string;
  color: string;
  avatar?: AgentAvatarValue;
  /*
    A named size, or a pixel box for the rare surface that needs its own.
  */
  size?: AgentAvatarSize | number;
  /*
    Draw the background-colored band around the pentagon (stacked facepiles).
  */
  hasRing?: boolean;
  className?: string;
  /*
    Decorative by default: the agent's name is almost always printed next to
    it. Pass a label when the avatar stands alone.
  */
  label?: string;
}

export function AgentAvatar({
  name,
  color,
  avatar,
  size = "sm",
  hasRing = false,
  className,
  label,
}: AgentAvatarProps) {
  const clipPathId = useId();
  const pixels = typeof size === "number" ? size : SIZE_PIXELS[size];
  const glyph = resolveAgentAvatarGlyph(avatar);
  const frontPath = hasRing ? FRONT_PATH_WITH_RING : FRONT_PATH_BARE;
  const imagePath = hasRing ? IMAGE_PATH_WITH_RING : IMAGE_PATH_BARE;
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center text-white select-none",
        className,
      )}
      style={{ width: pixels, height: pixels }}
      role={label !== undefined ? "img" : undefined}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      data-testid="agent-avatar"
      data-avatar-kind={glyph.kind}
    >
      <svg
        viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
        className="absolute inset-0 size-full"
        aria-hidden
      >
        {hasRing && <path d={RING_PATH} className="fill-background" />}
        <path d={frontPath} fill={color} />
        {glyph.kind === "image" && (
          <>
            <clipPath id={clipPathId}>
              <path d={imagePath} />
            </clipPath>
            <image
              href={glyph.url}
              x={0}
              y={0}
              width={VIEWBOX_SIZE}
              height={VIEWBOX_SIZE}
              preserveAspectRatio="xMidYMid slice"
              clipPath={`url(#${clipPathId})`}
            />
          </>
        )}
      </svg>
      {glyph.kind === "icon" && (
        <glyph.Icon
          className="relative"
          style={{ width: pixels * 0.5, height: pixels * 0.5, marginTop: pixels * 0.04 }}
          strokeWidth={2.25}
          aria-hidden
        />
      )}
      {glyph.kind === "initial" && (
        <span
          className="relative leading-none font-semibold"
          style={{ fontSize: Math.max(8, Math.round(pixels * 0.42)), marginTop: pixels * 0.06 }}
        >
          {getAgentInitial(name)}
        </span>
      )}
    </span>
  );
}

/*
  Thumbnails for the given persona slugs, for surfaces whose data (presence
  rows) carries only a name and color. One reactive query; missing slugs and
  the loading state both read as "no thumbnail", so callers fall back to the
  initial without flicker handling of their own.
*/
export function usePersonaAvatars(slugs: readonly string[]): Map<string, AgentAvatarValue> {
  const sortedSlugs = [...new Set(slugs)].sort();
  const rows = useQuery(
    api.personas.getPersonasBySlugs,
    sortedSlugs.length > 0 ? { slugs: sortedSlugs } : "skip",
  );
  const avatarsBySlug = new Map<string, AgentAvatarValue>();
  for (const row of rows ?? []) {
    if (row.avatar !== undefined) {
      avatarsBySlug.set(row.slug, row.avatar);
    }
  }
  return avatarsBySlug;
}

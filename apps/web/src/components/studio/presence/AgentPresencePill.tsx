import type { ReactNode } from "react";
import { AgentAvatar, type AgentAvatarValue } from "@/components/studio/personas/AgentAvatar";

/*
  The label that rides an agent's pointer (approved presence direction,
  2026-12, after the ThinkingAI shared-canvas reference): a fully rounded
  pill in the agent's solid color with no border, the agent's thumbnail in
  a white circle, its name in bold and what it is doing right now. A small
  white dot pulses while the agent is working and stops once it is done.

  Styling lives in pointer-presence.css (.flock-agent-pill) so the reduced
  motion rule can switch the pulse off in one place.
*/

const AVATAR_SIZE_PX = 14;

export function AgentPresencePill({
  name,
  color,
  avatar,
  icon,
  status,
  isWorking,
}: {
  name: string;
  color: string;
  avatar?: AgentAvatarValue | null;
  /*
    Drawn instead of the avatar: Flock itself has a mark, not a persona.
  */
  icon?: ReactNode;
  status: string;
  isWorking: boolean;
}) {
  return (
    <span
      className="flock-agent-pill"
      style={{ backgroundColor: color }}
      data-testid="agent-presence-pill"
      data-is-working={isWorking}
    >
      <span className="flock-agent-pill__avatar">
        {icon ?? <AgentAvatar name={name} color={color} avatar={avatar ?? undefined} size={AVATAR_SIZE_PX} />}
      </span>
      <span className="flock-agent-pill__name">{name}</span>
      <span className="flock-agent-pill__status" data-testid="agent-presence-status">
        {status}
      </span>
      {isWorking && <span className="flock-agent-pill__dot" aria-hidden />}
    </span>
  );
}

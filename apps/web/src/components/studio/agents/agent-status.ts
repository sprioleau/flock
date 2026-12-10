/*
  One agent's state in the Agents panel, from the three things that decide
  it: whether this browser has it switched on, whether all agents are
  paused, and its live presence status. Pure so the panel's dots, roster
  lines and tests agree.
*/
export type AgentPanelStatus = "off" | "paused" | "checking" | "on";

export function getAgentPanelStatus({
  isEnabled,
  arePersonasPaused,
  presenceStatus,
}: {
  isEnabled: boolean;
  arePersonasPaused: boolean;
  presenceStatus: "idle" | "reading" | "thinking" | undefined;
}): AgentPanelStatus {
  if (!isEnabled) {
    return "off";
  }
  if (presenceStatus === "reading" || presenceStatus === "thinking") {
    return "checking";
  }
  return arePersonasPaused ? "paused" : "on";
}

export const AGENT_STATUS_LABELS: Record<AgentPanelStatus, string> = {
  off: "Off",
  paused: "Paused",
  checking: "Checking now",
  on: "On",
};

/*
  The status dot's fill. Off has no dot: its avatar gets a dashed outline.
*/
export const AGENT_STATUS_DOT_CLASSES: Record<AgentPanelStatus, string> = {
  off: "",
  paused: "bg-amber-500",
  checking: "animate-pulse bg-violet-500",
  on: "bg-emerald-500",
};

/*
  The slugs a scoped "Check now" sweeps: the filtered agent when it is on,
  otherwise every enabled agent. A filtered agent that is off sweeps
  nothing (the button disables) rather than quietly checking the others.
*/
export function getCheckNowScope({
  filterSlug,
  enabledSlugs,
}: {
  filterSlug: string | null;
  enabledSlugs: readonly string[];
}): string[] {
  if (filterSlug === null) {
    return [...enabledSlugs];
  }
  return enabledSlugs.includes(filterSlug) ? [filterSlug] : [];
}

"use client";

import { CrosshairIcon } from "lucide-react";
import type { BlockId } from "@flock/email-sdk";
import { getActiveEditorStore } from "@/lib/editor-store";
import type { InboxSuggestion } from "@/lib/suggestions/suggestion-inbox-store";
import { useSuggestionInboxStore } from "@/lib/suggestions/suggestion-inbox-store";
import { scrollBlockIntoView } from "../add-blocks/scroll-block-into-view";
import { SuggestionActionButton } from "../chat/SuggestionAction";
import { AgentAvatar, type AgentAvatarValue } from "../personas/AgentAvatar";

/*
  Keyboard focus: a solid 2px ring, not the shared Button's soft halo.
*/
const FOCUS_RING_CLASS = "focus-visible:ring-2 focus-visible:ring-ring";

/*
  Select the block a suggestion is about and bring it on screen. Returns
  false when none of its targets exist any more.
*/
export function revealSuggestionTarget(item: InboxSuggestion): boolean {
  const store = getActiveEditorStore().getState();
  const doc = store.doc as Record<string, unknown>;
  const blockId = item.targetBlockIds.find((candidate) => candidate in doc);
  if (blockId === undefined) {
    return false;
  }
  store.selectBlock(blockId as BlockId);
  scrollBlockIntoView(blockId as BlockId);
  return true;
}

/*
  One suggestion with its three actions. Shared by the pin popover and the
  inbox so the two places always look and act the same.
*/
export function SuggestionInboxCard({
  item,
  avatar,
  isAgentShown,
  onAfterAction,
}: {
  item: InboxSuggestion;
  avatar: AgentAvatarValue | undefined;
  /*
    The pin popover names the agent on each card; the inbox names it once
    per group instead.
  */
  isAgentShown: boolean;
  /*
    Close the surrounding popover once the user acted.
  */
  onAfterAction: () => void;
}) {
  const actions = useSuggestionInboxStore((state) => state.actions);
  return (
    <div className="flex flex-col gap-1" data-testid="suggestion-inbox-card">
      {isAgentShown && (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium">
          <AgentAvatar name={item.personaName} color={item.personaColor} avatar={avatar} size="xs" />
          {item.personaName}
        </span>
      )}
      <p className="text-sm font-medium">{item.title}</p>
      <p className="text-xs text-muted-foreground">{item.description}</p>
      <div className="flex flex-wrap gap-2 pt-1.5">
        {item.canApply && (
          <SuggestionActionButton
            isPrimary
            className={FOCUS_RING_CLASS}
            onClick={() => {
              actions.apply(item.id);
              onAfterAction();
            }}
          >
            Apply
          </SuggestionActionButton>
        )}
        <SuggestionActionButton
          className={FOCUS_RING_CLASS}
          onClick={() => {
            onAfterAction();
            revealSuggestionTarget(item);
          }}
        >
          <CrosshairIcon />
          Show me
        </SuggestionActionButton>
        <SuggestionActionButton
          variant="ghost"
          className={FOCUS_RING_CLASS}
          aria-label={`Dismiss ${item.personaName} suggestion`}
          onClick={() => actions.dismiss(item.id)}
        >
          Dismiss
        </SuggestionActionButton>
      </div>
    </div>
  );
}

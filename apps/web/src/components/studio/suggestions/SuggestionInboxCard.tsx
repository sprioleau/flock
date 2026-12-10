"use client";

import { CrosshairIcon, MessageSquarePlusIcon } from "lucide-react";
import type { BlockId } from "@flock/email-sdk";
import { getActiveEditorStore } from "@/lib/editor-store";
import type { InboxSuggestion } from "@/lib/suggestions/suggestion-inbox-store";
import { useSuggestionInboxStore } from "@/lib/suggestions/suggestion-inbox-store";
import { scrollBlockIntoView } from "../add-blocks/scroll-block-into-view";
import { handOffPromptToComposer } from "../chat/composer-handoff";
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
  One suggestion with its actions: Apply (when it carries an edit), Show
  me, Dismiss, and Ask in chat for op-less advice that came with a prompt.
  Shared by the pin popover and the Agents panel so the two places always
  look and act the same.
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
    Name the agent on the card (the pin popover and the unfiltered panel
    list); a list already filtered to one agent leaves it off.
  */
  isAgentShown: boolean;
  /*
    Close the surrounding popover once the user acted. The Agents panel
    passes nothing: it stays open so the next card is one glance away, and
    Show me highlights the block beside it.
  */
  onAfterAction?: () => void;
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
              onAfterAction?.();
            }}
          >
            Apply
          </SuggestionActionButton>
        )}
        <SuggestionActionButton
          className={FOCUS_RING_CLASS}
          onClick={() => {
            onAfterAction?.();
            revealSuggestionTarget(item);
          }}
        >
          <CrosshairIcon />
          Show me
        </SuggestionActionButton>
        {!item.canApply && item.suggestedPrompt !== undefined && (
          <SuggestionActionButton
            className={FOCUS_RING_CLASS}
            onClick={() => {
              onAfterAction?.();
              handOffPromptToComposer(item.suggestedPrompt!);
            }}
            data-testid="suggestion-inbox-ask-in-chat"
          >
            <MessageSquarePlusIcon />
            Ask in chat
          </SuggestionActionButton>
        )}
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

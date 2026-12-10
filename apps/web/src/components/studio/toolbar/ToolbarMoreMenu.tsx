"use client";

import { BotIcon, ClockIcon, EllipsisIcon, PaletteIcon } from "lucide-react";
import type { RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MenuLabel,
  MenuRow,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useOptionalPresenceRoster, type PresenceRosterEntry } from "@/lib/presence";
import { useSuggestionInboxStore } from "@/lib/suggestions/suggestion-inbox-store";
import { requestUiSurfaceOpen } from "@/lib/ui-surfaces";
import { openAgentsPanel } from "../agents/agents-panel-store";
import { getPresenceMemberLabel } from "../presence/PresenceFacepile";
import type { ToolbarOverflowItem } from "./toolbar-layout";

/*
  Where the toolbar's lower-priority controls go when it is too narrow for
  them (see toolbar-layout.ts). Renders nothing while everything fits.

  Each row opens the same surface its toolbar control would: Brand reopens
  the real Brand menu (anchored to this button, since its own trigger is
  hidden), History opens the History sheet. Those go through the named
  open requests the copilot already uses, so there is one way in, not two.

  Agents never folds (its button carries the count and the hand-off
  target), but once the toolbar is compact that button is an icon alone,
  so the menu also lists Agents by name. It opens the Agents panel.
*/
export function ToolbarMoreMenu({
  foldedItems,
  isAgentsRowShown = false,
  triggerRef,
}: {
  foldedItems: ToolbarOverflowItem[];
  isAgentsRowShown?: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  /*
    Cards plus the ones the cap holds back: the same count as the Agents
    button badge and the panel's Suggestions tab.
  */
  const pendingCount = useSuggestionInboxStore(
    (state) => state.items.length + state.waitingSlugs.length,
  );
  const roster = useOptionalPresenceRoster();
  const onlineMembers = (roster ?? []).filter((entry) => entry.isOnline);
  const isPresenceShown = foldedItems.includes("presence") && onlineMembers.length > 0;
  const isBrandShown = foldedItems.includes("brand");
  const isHistoryShown = foldedItems.includes("history");
  const isAgentsShown = isAgentsRowShown;
  const hasActionRows = isBrandShown || isAgentsShown || isHistoryShown;

  if (!hasActionRows && !isPresenceShown) {
    return null;
  }

  return (
    <DropdownMenu>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                ref={triggerRef}
                render={<Button variant="ghost" size="icon-sm" aria-label="More" />}
                data-testid="toolbar-more-trigger"
              >
                <EllipsisIcon />
              </DropdownMenuTrigger>
            }
          />
          <TooltipContent side="bottom">More</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <DropdownMenuContent align="end" sideOffset={6} className="w-60">
        {isBrandShown && (
          <DropdownMenuGroup>
            {/*
              Deferred a tick: this menu has to finish closing (and hand
              focus back) before the Brand menu opens from the same button,
              or the close would dismiss the menu that just opened.
            */}
            <MenuRow
              icon={<PaletteIcon />}
              onClick={() => window.setTimeout(() => requestUiSurfaceOpen("theme"), 0)}
            >
              Brand and theme
            </MenuRow>
          </DropdownMenuGroup>
        )}
        {isAgentsShown && (
          <DropdownMenuGroup>
            <MenuRow
              icon={<BotIcon />}
              detail={pendingCount > 0 ? `${pendingCount} to review` : undefined}
              onClick={() => openAgentsPanel({ tab: "suggestions" })}
              data-testid="toolbar-more-agents"
            >
              Agents
            </MenuRow>
          </DropdownMenuGroup>
        )}
        {isHistoryShown && (
          <DropdownMenuGroup>
            <MenuRow icon={<ClockIcon />} onClick={() => requestUiSurfaceOpen("history")}>
              History
            </MenuRow>
          </DropdownMenuGroup>
        )}
        {isPresenceShown && (
          <>
            {hasActionRows && <DropdownMenuSeparator />}
            <DropdownMenuGroup>
              <MenuLabel>Here now</MenuLabel>
              {onlineMembers.map((entry) => (
                /*
                  A list of who is here, not actions: disabled so they cannot
                  be chosen, kept at full strength so they still read.
                */
                <MenuRow
                  key={entry.userId}
                  disabled
                  className="data-disabled:opacity-100"
                  aria-label={getPresenceMemberLabel(entry)}
                  detail={describeMemberKind(entry)}
                  icon={
                    <span
                      className="size-2.5 rounded-full"
                      style={{ backgroundColor: entry.data.color }}
                    />
                  }
                >
                  {entry.data.name}
                </MenuRow>
              ))}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/*
  The short second line under each name: who this is, in a word.
*/
function describeMemberKind(entry: PresenceRosterEntry): string | undefined {
  if (entry.isSelf) {
    return "You";
  }
  if (entry.userId.startsWith("persona:") || entry.data.isAgent === true) {
    return "AI agent";
  }
  return undefined;
}

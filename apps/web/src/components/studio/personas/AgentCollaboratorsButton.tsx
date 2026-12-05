"use client";

import { useState } from "react";
import { BotIcon, BotOffIcon, ChevronDownIcon, HistoryIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useArePersonasPaused } from "@/lib/personas/enabled-personas";
import { useUiSurfaceOpenRequest } from "@/lib/ui-surfaces";
import { cn } from "@/lib/utils";
import { PersonaPickerDialog } from "./PersonaPickerDialog";
import { PersonaRecommendationsDialog } from "./PersonaRecommendationsDialog";

/*
  First-class entry point for the AI collaborators (owner decision: personas
  are collaborators, not a debug setting — this moved OUT of the settings
  FAB). Renders next to the presence facepile in the studio header, so
  "who's here" and "add an AI teammate" read as one cluster; opens the
  agent collaborators modal (PersonaPickerDialog). The same menu's second
  item opens the recommendations-history modal on its "All" tab (the same
  modal a persona avatar click opens pre-filtered).
*/
export function AgentCollaboratorsButton() {
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isRecommendationsOpen, setIsRecommendationsOpen] = useState(false);
  /*
    Paused recommendations (credit conservation) read at the entry point:
    a slashed, dimmed bot with an explanatory tooltip — the pause/resume
    control itself lives in the modal's header.
  */
  const arePersonasPaused = useArePersonasPaused();

  /*
    Agent-parity: openPanel("agents") opens the persona picker and
    openPanel("recommendations") opens the history modal — same state the
    two header buttons set.
  */
  useUiSurfaceOpenRequest("agents", () => setIsPickerOpen(true));
  useUiSurfaceOpenRequest("recommendations", () => setIsRecommendationsOpen(true));

  return (
    <>
      {/*
        One "Agents" menu instead of two icon buttons (owner, toolbar option
        A): choosing agents and reading what they recommended are the same
        subject, so they share a trigger beside the avatars.
      */}
      <DropdownMenu>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger
              render={
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="sm"
                      className={cn("gap-0.5 px-1.5", arePersonasPaused && "text-muted-foreground opacity-60")}
                      aria-label={
                        arePersonasPaused ? "Agents (recommendations paused)" : "Agents"
                      }
                      data-testid="agent-collaborators-button"
                      data-paused={arePersonasPaused || undefined}
                    />
                  }
                >
                  {arePersonasPaused ? <BotOffIcon /> : <BotIcon />}
                  <ChevronDownIcon className="size-3 text-muted-foreground" />
                </DropdownMenuTrigger>
              }
            />
            <TooltipContent side="bottom">
              {arePersonasPaused ? "Agents (recommendations paused)" : "Agents"}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <DropdownMenuContent align="end" sideOffset={6} className="w-60 p-1.5">
          <DropdownMenuItem onClick={() => setIsPickerOpen(true)}>
            <BotIcon />
            Choose agents
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => setIsRecommendationsOpen(true)}
            data-testid="recommendations-history-button"
          >
            <HistoryIcon />
            Recommendation history
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PersonaPickerDialog isOpen={isPickerOpen} onOpenChange={setIsPickerOpen} />
      <PersonaRecommendationsDialog
        isOpen={isRecommendationsOpen}
        onOpenChange={setIsRecommendationsOpen}
        initialPersonaSlug={null}
      />
    </>
  );
}

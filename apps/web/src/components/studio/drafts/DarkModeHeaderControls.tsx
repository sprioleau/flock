"use client";

import { InfoIcon, MoonIcon } from "lucide-react";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Toggle } from "@/components/ui/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DARK_MODE_CLIENTS,
  getDarkModeClient,
  type DarkModeClientId,
} from "@/lib/email-dark-mode/clients";

/*
  The draft header's dark mode controls. The moon sits beside the ⋯ menu;
  while it is on, the header reads "Draft name · Dark mode in <inbox> ⓘ"
  in muted type, and the detail (what that inbox does, and that every dark
  mode preview is an approximation) waits behind the info icon.
*/

export function DarkModeToggle({
  isDarkPreview,
  onDarkPreviewChange,
}: {
  isDarkPreview: boolean;
  onDarkPreviewChange: (isDarkPreview: boolean) => void;
}) {
  return (
    <IconButtonTooltip label={isDarkPreview ? "Turn off dark mode to edit" : "Preview in dark mode"}>
      <Toggle
        size="sm"
        pressed={isDarkPreview}
        onPressedChange={onDarkPreviewChange}
        aria-label="Dark mode preview"
        className="h-6 min-w-6 px-1 aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90 aria-pressed:hover:text-background"
        data-testid="dark-mode-toggle"
      >
        <MoonIcon className="size-3.5" />
      </Toggle>
    </IconButtonTooltip>
  );
}

export function DarkModeInboxLabel({
  clientId,
  onClientChange,
  isMissingAuthoredStyles,
}: {
  clientId: DarkModeClientId;
  onClientChange: (clientId: DarkModeClientId) => void;
  isMissingAuthoredStyles: boolean;
}) {
  const client = getDarkModeClient(clientId);
  const behaviorText =
    client.behavior === "authored-only" && isMissingAuthoredStyles
      ? "This draft has no dark mode styles of its own, so these inboxes show it as designed."
      : client.summary;

  return (
    <span
      className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
      data-testid="dark-mode-inbox-label"
    >
      <span aria-hidden>·</span>
      <span className="shrink-0 whitespace-nowrap">Dark mode in</span>
      <Select
        value={clientId}
        onValueChange={(next) => {
          if (typeof next === "string") {
            onClientChange(next as DarkModeClientId);
          }
        }}
      >
        <SelectTrigger
          size="sm"
          className="h-6 min-w-0 gap-0.5 border-0 px-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground data-[size=sm]:h-6 [&_svg:not([class*='size-'])]:size-3"
          aria-label="Inbox to preview"
          data-testid="dark-mode-client-select"
        >
          <SelectValue>
            {(value: string) => getDarkModeClient(value as DarkModeClientId).label}
          </SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} align="start" className="w-80">
          {DARK_MODE_CLIENTS.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              <span className="flex flex-col whitespace-normal">
                <span>{option.label}</span>
                <span className="text-[11px] text-muted-foreground">{option.clients}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <TooltipProvider delay={150}>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="inline-flex size-5 shrink-0 cursor-help items-center justify-center rounded-sm hover:bg-muted hover:text-foreground"
                aria-label="About this dark mode preview"
                data-testid="dark-mode-info"
              />
            }
          >
            <InfoIcon className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-72 flex-col items-start gap-1 text-left">
            <span className="font-medium">{client.clients}</span>
            <span>{behaviorText}</span>
            <span className="opacity-80">
              An approximation. Inboxes change their dark mode without notice, so send a test to
              check a real one. Turn off dark mode to edit.
            </span>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </span>
  );
}

"use client";

import { HistoryIcon, SettingsIcon, SquareTerminalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MenuCheckboxRow,
  MenuLabel,
  MenuRadioRow,
} from "@/components/ui/dropdown-menu";
import { useOwnerOverride } from "@/lib/auth/use-owner-override";
import {
  CHAT_PROVIDER_IDS,
  CHAT_PROVIDER_LABELS,
  chatProviderIdSchema,
  type ChatProviderId,
} from "@/lib/chat-provider";
import { IS_DEV_TOOLS_ENABLED, updateAppSettings, useAppSettings } from "./app-settings";

/*
  The editor settings entry point: a small floating action button in the
  bottom-right corner (fixed to the viewport, above the canvas chrome but
  below dialogs/sheets at z-50) opening a compact settings menu.

  Settings:
  - "Time-travel replay": reveals the replay toolbar button. Hidden by
    default.
  - "Op inspector" (development builds only): reveals the live change log.
  - "Chat service" (owner override only): which provider answers chat turns.
    See ChatProviderSetting below for why it is absent rather than disabled.

  Appearance lives in the app Settings dialog (the shortcut still cycles it)
  and related-edit suggestions are always on, so neither has a row here.
*/
export function SettingsFab() {
  const { isTimeTravelReplayEnabled, isOpInspectorEnabled, chatProviderId } =
    useAppSettings();
  /*
    UI convenience only — the server re-checks the cookie on every chat turn
    and ignores a provider request from a caller without one.
  */
  const { isUnlocked: hasOwnerOverride } = useOwnerOverride();

  return (
    /*
      bottom-16 keeps clear of the Next.js dev-tools badge, which owns the
      exact bottom-right corner during `next dev`.
    */
    <div className="fixed right-4 bottom-16 z-40">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="icon"
              aria-label="Editor settings"
              className="rounded-full bg-background shadow-lg"
            />
          }
          data-testid="settings-fab"
        >
          <SettingsIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" sideOffset={8} className="w-72">
          <DropdownMenuGroup>
            <MenuLabel>Editor settings</MenuLabel>
            <MenuCheckboxRow
              icon={<HistoryIcon />}
              detail="Adds a toolbar button that replays every change"
              checked={isTimeTravelReplayEnabled}
              onCheckedChange={(isChecked) =>
                updateAppSettings({ isTimeTravelReplayEnabled: isChecked })
              }
              closeOnClick={false}
              data-testid="settings-replay-toggle"
            >
              Time-travel replay
            </MenuCheckboxRow>
            {IS_DEV_TOOLS_ENABLED ? (
              <MenuCheckboxRow
                icon={<SquareTerminalIcon />}
                detail="Development only. Shows the live change log."
                checked={isOpInspectorEnabled}
                onCheckedChange={(isChecked) =>
                  updateAppSettings({ isOpInspectorEnabled: isChecked })
                }
                closeOnClick={false}
                data-testid="settings-inspector-toggle"
              >
                Op inspector
              </MenuCheckboxRow>
            ) : null}
          </DropdownMenuGroup>
          <ChatProviderSetting
            isUnlocked={hasOwnerOverride}
            chatProviderId={chatProviderId}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/*
  The value standing for `chatProviderId: null`. A radio group needs a value
  per option and `null` is not one — it is the ABSENCE of a choice, which is
  exactly the third state this control has to offer. The sentinel lives only
  between the group and its handler; what gets persisted is still `null`.
*/
const DEPLOYMENT_DEFAULT_VALUE = "deployment-default";

/*
  Which service answers chat messages — the owner's provider switch.

  ABSENT, NOT DISABLED, for everyone without the override. A greyed-out row
  announces that a hidden capability exists and invites people to go looking
  for the way in; there is nothing here for them to enable, so there is
  nothing here to show. Returning `null` takes the separator with it, so the
  menu below "Op inspector" simply ends where it always did.

  This is presentation, not enforcement. Anyone can set the underlying value
  (it is localStorage), and it changes nothing: the server honours a provider
  request only from a caller holding a valid override, and quietly uses the
  deployment's own provider otherwise. Hiding the control keeps a
  non-functional choice out of the way — it is not what makes it safe.

  Three options because `null` is meaningful. "Automatic" is not a synonym for
  Gemini: it means "don't pin anything", so if the deployment's provider
  changes, a browser on Automatic follows it and a browser pinned to Gemini
  does not.
*/
export function ChatProviderSetting(props: {
  isUnlocked: boolean;
  chatProviderId: ChatProviderId | null;
}) {
  if (!props.isUnlocked) {
    return null;
  }
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        {/*
          "Yours only" rather than "owner override" / "admin": it says why
          this row is here and nobody else's menu has it, without naming a
          mechanism the reader has no use for.
        */}
        <MenuLabel>
          Chat service (yours only)
          <span className="block font-normal">
            Which service answers your chat messages
          </span>
        </MenuLabel>
        <DropdownMenuRadioGroup
          value={props.chatProviderId ?? DEPLOYMENT_DEFAULT_VALUE}
          onValueChange={(value) => {
            const parsed = chatProviderIdSchema.safeParse(value);
            updateAppSettings({ chatProviderId: parsed.success ? parsed.data : null });
          }}
        >
          <MenuRadioRow
            value={DEPLOYMENT_DEFAULT_VALUE}
            closeOnClick={false}
            data-testid="settings-chat-provider-default"
          >
            Automatic
          </MenuRadioRow>
          {CHAT_PROVIDER_IDS.map((providerId) => (
            <MenuRadioRow
              key={providerId}
              value={providerId}
              closeOnClick={false}
              data-testid={`settings-chat-provider-${providerId}`}
            >
              {CHAT_PROVIDER_LABELS[providerId]}
            </MenuRadioRow>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    </>
  );
}

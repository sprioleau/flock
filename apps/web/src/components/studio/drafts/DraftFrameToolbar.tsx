"use client";

import { MonitorIcon, MonitorSmartphoneIcon, SmartphoneIcon } from "lucide-react";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditorStore } from "@/lib/editor-store";
import { HtmlPreviewDialog } from "../HtmlPreviewDialog";
import { SendTestEmailDialog } from "../SendTestEmailDialog";

/*
  §10.2 frames UX — the small floating vertical toolbar attached alongside
  the ACTIVE frame (rendered only there, so it follows activation). Holds
  the per-draft surfaces that used to live in the studio header: the
  desktop/mobile/both view toggle, the HTML export dialog, and the test-send
  dialog (a test sends ONE draft — the active one — so it belongs on the
  frame). All read the editor store — the store is bound to the active
  draft, so activating draft B makes these B's controls by construction.
  History stays in the header (its drawer already follows the active
  document).
*/
type ViewChoice = "desktop" | "mobile" | "both";

export function DraftFrameToolbar() {
  const viewChoice = useEditorStore((state): ViewChoice =>
    state.isDualView ? "both" : state.viewport,
  );
  const setViewport = useEditorStore((state) => state.setViewport);
  const setDualView = useEditorStore((state) => state.setDualView);

  return (
    <div
      className="flex flex-col items-center gap-1 rounded-lg border bg-background p-1 shadow-sm"
      data-testid="draft-frame-toolbar"
    >
      <ToggleGroup
        value={[viewChoice]}
        onValueChange={(groupValue) => {
          const next = groupValue[0] as ViewChoice | undefined;
          if (next === "both") {
            setDualView();
          } else if (next !== undefined) {
            setViewport(next);
          }
        }}
        orientation="vertical"
        size="sm"
        spacing={1}
        aria-label="Canvas viewport"
      >
        <IconButtonTooltip label="Desktop" side="right">
          <ToggleGroupItem value="desktop" aria-label="Desktop viewport">
            <MonitorIcon />
          </ToggleGroupItem>
        </IconButtonTooltip>
        <IconButtonTooltip label="Mobile" side="right">
          <ToggleGroupItem value="mobile" aria-label="Mobile viewport">
            <SmartphoneIcon />
          </ToggleGroupItem>
        </IconButtonTooltip>
        <IconButtonTooltip label="Desktop and mobile side by side" side="right">
          <ToggleGroupItem value="both" aria-label="Desktop and mobile viewports">
            <MonitorSmartphoneIcon />
          </ToggleGroupItem>
        </IconButtonTooltip>
      </ToggleGroup>
      <div className="h-px w-5 bg-border" aria-hidden />
      <IconButtonTooltip label="Preview the HTML" side="right">
        <HtmlPreviewDialog isIconTrigger />
      </IconButtonTooltip>
      <div className="h-px w-5 bg-border" aria-hidden />
      <IconButtonTooltip label="Send a test email" side="right">
        <SendTestEmailDialog isIconTrigger />
      </IconButtonTooltip>
    </div>
  );
}

"use client";

import { BACKGROUND_OVERLAY_MAX_OPACITY, type BackgroundOverlay } from "@flock/email-sdk";
import { PanelSectionHeading } from "@/components/studio/PanelSectionHeading";
import { ColorField, PercentSliderField } from "./fields";

/*
  The scrim between a section's background photo and its content. The panel
  shows it only while the section has a background image (the renderer
  ignores an overlay without one). Touching either control on a section with
  no overlay yet starts one from the dark default, the common white-headline
  treatment; resetting the strength removes the overlay.
*/

const DEFAULT_OVERLAY: BackgroundOverlay = { color: "#000000", opacity: 0.55 };

const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export interface BackgroundOverlayFieldsProps {
  overlay: BackgroundOverlay | undefined;
  helpText?: string;
  onCommit: (overlay: BackgroundOverlay | undefined) => void;
}

export function BackgroundOverlayFields({ overlay, helpText, onCommit }: BackgroundOverlayFieldsProps) {
  const current = overlay ?? DEFAULT_OVERLAY;

  return (
    <div className="space-y-2">
      <PanelSectionHeading as="p">Overlay</PanelSectionHeading>
      <ColorField
        label="Overlay color"
        value={overlay?.color}
        fallbackColor={DEFAULT_OVERLAY.color}
        helpText={helpText}
        onCommit={(value) => {
          /*
            The schema takes hex only; partial or named colors typed mid-edit
            wait until they become hex.
          */
          if (value !== undefined && HEX_COLOR_PATTERN.test(value)) {
            onCommit({ ...current, color: value });
          }
        }}
      />
      <PercentSliderField
        label="Overlay opacity"
        valuePercent={overlay === undefined ? undefined : Math.round(overlay.opacity * 100)}
        min={0}
        max={Math.round(BACKGROUND_OVERLAY_MAX_OPACITY * 100)}
        step={1}
        clearedLabel="off"
        clearedSliderPercent={0}
        onClear={() => onCommit(undefined)}
        helpText={helpText}
        onCommit={(percent) => onCommit({ ...current, opacity: percent / 100 })}
      />
    </div>
  );
}

"use client";

import {
  BADGE_ATTACHMENTS,
  BADGE_POSITIONS,
  BOX_BORDER_STYLES,
  boxGradientSchema,
  boxShadowSchema,
  type Badge,
  type BadgeAttachment,
  type BadgePosition,
  type BoxBorderStyle,
  type BoxGradient,
  type BoxShadow,
  type ResolvedColumnStyles,
  type ResolvedRowStyles,
} from "@flock/email-sdk";
import { PanelSectionHeading } from "@/components/studio/PanelSectionHeading";
import { ColorField, DropdownField, NumberField, SelectField, SwitchField, TextField } from "./fields";

/*
  The box style rows and columns share (see boxStyleFields in the SDK
  schema): fill, gradient, border, corners, shadow and minimum height, then
  the badge. Gradient, shadow and badge are optional objects, each turned on
  with a switch that writes a sensible starting value and off by clearing
  the property. Every edit writes the whole object back (the update is a
  shallow merge), so changing one part keeps the rest.
*/

export interface BoxStyleProperties {
  backgroundColor?: string;
  backgroundGradient?: BoxGradient;
  borderSize?: number;
  borderColor?: string;
  borderStyle?: BoxBorderStyle;
  borderRadius?: number;
  shadow?: BoxShadow;
  minHeight?: number;
  badge?: Badge;
}

export interface BoxStyleFieldsProps {
  properties: BoxStyleProperties;
  resolved: ResolvedRowStyles | ResolvedColumnStyles;
  /*
    What an unset background shows: the content background behind the box.
  */
  backgroundFallbackColor: string;
  helpFor: (propertyKey: string) => string | undefined;
  onCommit: (patch: Partial<BoxStyleProperties>) => void;
}

const BOX_BORDER_STYLE_OPTIONS = BOX_BORDER_STYLES.map((style) => ({
  value: style,
  label: `${style[0]!.toUpperCase()}${style.slice(1)}`,
}));

const DEFAULT_SHADOW: BoxShadow = { x: 0, y: 4, blur: 12, color: "#00000026" };

const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/*
  A gradient starts from the box's own fill when that is a plain hex, so
  turning it on does not change the top of the box.
*/
function getStartingGradient(backgroundColor: string | undefined): BoxGradient {
  const from = backgroundColor !== undefined && HEX_COLOR_PATTERN.test(backgroundColor) ? backgroundColor : "#f3f4f6";
  return { from, to: "#ffffff", angle: 180 };
}

/*
  Gradient and shadow colors are validated by the schema (hex only, or hex
  and rgba for shadows). A half-typed color would be refused by the
  operation, so it is held back until it parses.
*/
function getIsValidGradientColor(value: string | undefined): value is string {
  return value !== undefined && boxGradientSchema.shape.from.safeParse(value).success;
}

function getIsValidShadowColor(value: string | undefined): value is string {
  return value !== undefined && boxShadowSchema.shape.color.safeParse(value).success;
}

export function BoxStyleFields({
  properties,
  resolved,
  backgroundFallbackColor,
  helpFor,
  onCommit,
}: BoxStyleFieldsProps) {
  const gradient = properties.backgroundGradient;
  const shadow = properties.shadow;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <PanelSectionHeading as="p">Fill</PanelSectionHeading>
        <ColorField
          label="Background"
          value={properties.backgroundColor}
          /*
            Unset backgrounds are transparent: what is behind the box shows
            through, so it is the value the user actually sees.
          */
          fallbackColor={backgroundFallbackColor}
          isClearable
          transparentWhenUnset
          helpText={helpFor("backgroundColor")}
          onCommit={(value) => onCommit({ backgroundColor: value })}
        />
        <SwitchField
          label="Gradient"
          isChecked={gradient !== undefined}
          helpText={helpFor("backgroundGradient")}
          onCommit={(isChecked) =>
            onCommit({ backgroundGradient: isChecked ? getStartingGradient(properties.backgroundColor) : undefined })
          }
        />
        {gradient !== undefined && (
          <>
            <ColorField
              label="From"
              value={gradient.from}
              helpText={helpFor("backgroundGradient")}
              onCommit={(value) => {
                if (getIsValidGradientColor(value)) {
                  onCommit({ backgroundGradient: { ...gradient, from: value } });
                }
              }}
            />
            <ColorField
              label="To"
              value={gradient.to}
              onCommit={(value) => {
                if (getIsValidGradientColor(value)) {
                  onCommit({ backgroundGradient: { ...gradient, to: value } });
                }
              }}
            />
            <NumberField
              label="Angle"
              value={gradient.angle}
              min={0}
              max={360}
              step={15}
              unit="°"
              onCommit={(value) => {
                if (value !== undefined) {
                  onCommit({ backgroundGradient: { ...gradient, angle: value } });
                }
              }}
            />
          </>
        )}
      </div>
      <div className="space-y-2">
        <PanelSectionHeading as="p">Border</PanelSectionHeading>
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            label="Corner radius"
            value={properties.borderRadius}
            isClearable
            min={0}
            max={999}
            placeholder="0"
            helpText={helpFor("borderRadius")}
            onCommit={(value) => onCommit({ borderRadius: value })}
          />
          <NumberField
            label="Size"
            value={properties.borderSize}
            isClearable
            min={0}
            max={20}
            placeholder="0"
            helpText={helpFor("borderSize")}
            onCommit={(value) => onCommit({ borderSize: value })}
          />
        </div>
        <DropdownField
          label="Style"
          value={resolved.borderStyle}
          options={BOX_BORDER_STYLE_OPTIONS}
          helpText={helpFor("borderStyle")}
          onCommit={(value) => onCommit({ borderStyle: value === "solid" ? undefined : (value as BoxBorderStyle) })}
        />
        <ColorField
          label="Color"
          value={properties.borderColor}
          isClearable
          /*
            No color means no border is drawn, which reads as transparent.
          */
          transparentWhenUnset
          helpText={helpFor("borderColor")}
          onCommit={(value) => onCommit({ borderColor: value })}
        />
      </div>
      <div className="space-y-2">
        <PanelSectionHeading as="p">Shadow and height</PanelSectionHeading>
        <SwitchField
          label="Shadow"
          isChecked={shadow !== undefined}
          helpText={helpFor("shadow")}
          onCommit={(isChecked) => onCommit({ shadow: isChecked ? DEFAULT_SHADOW : undefined })}
        />
        {shadow !== undefined && (
          <>
            <div className="grid grid-cols-3 gap-2">
              <NumberField
                label="X"
                value={shadow.x}
                min={-40}
                max={40}
                unit="px"
                onCommit={(value) => value !== undefined && onCommit({ shadow: { ...shadow, x: value } })}
              />
              <NumberField
                label="Y"
                value={shadow.y}
                min={-40}
                max={40}
                unit="px"
                onCommit={(value) => value !== undefined && onCommit({ shadow: { ...shadow, y: value } })}
              />
              <NumberField
                label="Blur"
                value={shadow.blur}
                min={0}
                max={60}
                unit="px"
                onCommit={(value) => value !== undefined && onCommit({ shadow: { ...shadow, blur: value } })}
              />
            </div>
            <ColorField
              label="Shadow color"
              value={shadow.color}
              onCommit={(value) => {
                if (getIsValidShadowColor(value)) {
                  onCommit({ shadow: { ...shadow, color: value } });
                }
              }}
            />
          </>
        )}
        <NumberField
          label="Min height"
          value={properties.minHeight}
          isClearable
          min={0}
          max={800}
          unit="px"
          placeholder="None"
          helpText={helpFor("minHeight")}
          onCommit={(value) => onCommit({ minHeight: value })}
        />
      </div>
    </div>
  );
}

/*
  ---------------------------------------------------------------------------
  Badge
  ---------------------------------------------------------------------------
*/

const BADGE_POSITION_LABELS: Record<BadgePosition, string> = {
  "top-left": "Top left",
  "top-center": "Top center",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-center": "Bottom center",
  "bottom-right": "Bottom right",
};

const BADGE_POSITION_OPTIONS = BADGE_POSITIONS.map((position) => ({
  value: position,
  label: BADGE_POSITION_LABELS[position],
}));

const BADGE_ATTACH_LABELS: Record<BadgeAttachment, string> = { edge: "Edge", inside: "Inside" };

const BADGE_ATTACH_OPTIONS = BADGE_ATTACHMENTS.map((attach) => ({ value: attach, label: BADGE_ATTACH_LABELS[attach] }));

const BADGE_TEXT_MAX_LENGTH = 40;

export interface BadgeFieldsProps {
  badge: Badge | undefined;
  resolved: ResolvedRowStyles | ResolvedColumnStyles;
  helpText?: string;
  onCommit: (badge: Badge | undefined) => void;
}

/*
  A cleared badge part is left out rather than stored as undefined, so the
  badge object stays JSON-clean on its way to the server.
*/
function withoutUndefinedParts(badge: Badge): Badge {
  return Object.fromEntries(Object.entries(badge).filter(([, value]) => value !== undefined)) as Badge;
}

export function BadgeFields({ badge, resolved, helpText, onCommit: onCommitBadge }: BadgeFieldsProps) {
  const resolvedBadge = resolved.badge;
  function onCommit(next: Badge | undefined) {
    onCommitBadge(next === undefined ? undefined : withoutUndefinedParts(next));
  }

  return (
    <div className="space-y-2">
      <PanelSectionHeading as="p">Badge</PanelSectionHeading>
      <SwitchField
        label="Badge"
        isChecked={badge !== undefined}
        helpText={helpText}
        onCommit={(isChecked) => onCommit(isChecked ? { text: "Badge", position: "top-left" } : undefined)}
      />
      {badge !== undefined && (
        <>
          <TextField
            label="Badge text"
            value={badge.text}
            onCommit={(value) => {
              if (value !== undefined) {
                onCommit({ ...badge, text: value.slice(0, BADGE_TEXT_MAX_LENGTH) });
              }
            }}
          />
          <DropdownField
            label="Position"
            value={badge.position}
            options={BADGE_POSITION_OPTIONS}
            onCommit={(value) => onCommit({ ...badge, position: value as BadgePosition })}
          />
          <SelectField
            label="Attach"
            value={badge.attach ?? "edge"}
            options={BADGE_ATTACH_OPTIONS}
            onCommit={(value) => {
              if (value !== undefined) {
                onCommit({ ...badge, attach: value });
              }
            }}
          />
          <ColorField
            label="Fill"
            value={badge.fill}
            fallbackColor={resolvedBadge?.fill}
            isClearable
            onCommit={(value) => onCommit({ ...badge, fill: value })}
          />
          <ColorField
            label="Text color"
            value={badge.textColor}
            fallbackColor={resolvedBadge?.textColor}
            isClearable
            onCommit={(value) => onCommit({ ...badge, textColor: value })}
          />
          <div className="grid grid-cols-2 items-end gap-2">
            <NumberField
              label="Font size"
              value={badge.fontSize}
              isClearable
              min={10}
              max={20}
              unit="px"
              placeholder={String(resolvedBadge?.fontSize ?? 12)}
              onCommit={(value) => onCommit({ ...badge, fontSize: value })}
            />
            <div className="pb-1.5">
              <SwitchField
                label="Bold"
                isChecked={badge.isBold ?? true}
                onCommit={(isChecked) => onCommit({ ...badge, isBold: isChecked })}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

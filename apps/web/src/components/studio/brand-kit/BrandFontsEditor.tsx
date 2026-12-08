"use client";

import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BrandKitFonts } from "@/lib/brand-kit";
import { isEmailSafeFontStack } from "@/lib/brand-kit-fonts";
import { EMAIL_SAFE_FONT_OPTIONS } from "../text-editor/email-safe-fonts";

/*
  The kit's heading and body fonts, editable (brand-kit-v2 §1) — what the
  scrape inferred is a suggestion, the same as the kit name and the palette.

  Selection only, from EMAIL_SAFE_FONT_OPTIONS — THE list the block
  properties panel and the inline text tools already use, so a font picked
  anywhere in the app resolves to the same stack. Never a free-text field: a
  typed font that no mail client ships is a broken email nobody sees until it
  lands. Every option is a system font mail clients already ship, so no web
  font has to load for the preview.

  FONT PREVIEW (form-controls audit item): each option and the trigger render
  in their own face, the picker is capped to a readable width and a sample
  line under it shows the chosen font at reading size, so the section reads
  as type rather than a form. A stored stack that is not on the list (a
  legacy or mock kit) shows as a disabled "Custom" entry rather than silently
  jumping to another font.

  Commits instantly on change — no Save button, no debounce.
*/
export function BrandFontsEditor({
  fonts,
  onCommit,
}: {
  fonts: BrandKitFonts;
  onCommit: (fonts: BrandKitFonts) => void;
}) {
  const roles = [
    {
      key: "heading" as const,
      label: "Heading",
      sample: "Fresh arrivals for the weekend",
      sampleClassName: "text-xl font-semibold",
      stack: fonts.heading,
      commit: (stack: string) => onCommit({ ...fonts, heading: stack }),
    },
    {
      key: "body" as const,
      label: "Body",
      sample: "Every order ships free this week, so pick up something new for the season.",
      sampleClassName: "text-sm",
      stack: fonts.body,
      commit: (stack: string) => onCommit({ ...fonts, body: stack }),
    },
  ];

  return (
    <div className="flex flex-col gap-5" data-testid="brand-kit-fonts-editor">
      {roles.map((role) => (
        <div key={role.key} className="flex flex-col gap-2">
          <Label htmlFor={`brand-font-${role.key}`}>{role.label}</Label>
          <Select
            value={role.stack}
            onValueChange={(value) => {
              if (typeof value === "string") {
                role.commit(value);
              }
            }}
          >
            <SelectTrigger
              id={`brand-font-${role.key}`}
              className="w-full max-w-xs"
              style={{ fontFamily: role.stack }}
              data-testid={`brand-kit-font-${role.key}`}
            >
              <SelectValue>
                {(value: string) =>
                  EMAIL_SAFE_FONT_OPTIONS.find((option) => option.value === value)?.label ?? "Custom"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {!isEmailSafeFontStack(role.stack) && (
                <SelectItem value={role.stack} disabled>
                  Custom
                </SelectItem>
              )}
              {EMAIL_SAFE_FONT_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value} style={{ fontFamily: option.value }}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p
            className={`${role.sampleClassName} max-w-prose text-foreground`}
            style={{ fontFamily: role.stack }}
            data-testid={`brand-kit-font-${role.key}-sample`}
          >
            {role.sample}
          </p>
        </div>
      ))}
    </div>
  );
}

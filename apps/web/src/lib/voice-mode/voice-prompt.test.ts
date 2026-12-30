import { describe, expect, it } from "vitest";
import { getMarkupStaticInstructions } from "@/app/api/chat/markup-variant";
import { pickVoicePromptVariant, SLIM_VOICE_DROPPED_SECTIONS, toSlimVoiceInstructions } from "./voice-prompt";

describe("toSlimVoiceInstructions", () => {
  const full = getMarkupStaticInstructions(1);
  const slim = toSlimVoiceInstructions(full);

  it("drops the sections a small spoken edit does not need", () => {
    for (const heading of SLIM_VOICE_DROPPED_SECTIONS) {
      expect(full).toContain(heading);
      expect(slim).not.toContain(heading);
    }
  });

  it("keeps how to read and edit the email", () => {
    expect(slim).toContain("## Reading and editing the email");
    expect(slim).toContain("## Properties by block type");
    expect(slim).toContain("## The draft you are editing is not the only draft");
  });

  it("is at least a quarter shorter", () => {
    expect(slim.length).toBeLessThan(full.length * 0.75);
  });
});

describe("pickVoicePromptVariant", () => {
  it("splits commands between the two variants", () => {
    expect(pickVoicePromptVariant(() => 0.1)).toBe("slim");
    expect(pickVoicePromptVariant(() => 0.9)).toBe("full");
  });
});

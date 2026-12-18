import { describe, expect, it } from "vitest";
import { getVoiceBiasPhrases, joinVoiceContextLines, VOICE_INPUT_CONTEXT_LINE } from "./voice-glossary";

describe("joinVoiceContextLines", () => {
  it("adds nothing to a typed message that points at nothing", () => {
    expect(joinVoiceContextLines({ inputMode: undefined, spokenReferencesContextLine: null })).toBeNull();
    expect(joinVoiceContextLines({ inputMode: "typed", spokenReferencesContextLine: null })).toBeNull();
  });

  it("leads with the speech note in voice mode", () => {
    expect(joinVoiceContextLines({ inputMode: "voice", spokenReferencesContextLine: "[REFS]" })).toBe(
      `${VOICE_INPUT_CONTEXT_LINE}\n[REFS]`,
    );
    expect(joinVoiceContextLines({ inputMode: "voice", spokenReferencesContextLine: null })).toBe(
      VOICE_INPUT_CONTEXT_LINE,
    );
  });

  it("keeps composer dictation's references without the voice mode note", () => {
    expect(joinVoiceContextLines({ inputMode: "typed", spokenReferencesContextLine: "[REFS]" })).toBe("[REFS]");
  });
});

describe("getVoiceBiasPhrases", () => {
  it("names the product and stays within the browser's list limit", () => {
    const phrases = getVoiceBiasPhrases();
    expect(phrases).toContain("Flock");
    expect(phrases).toContain("undo");
    expect(phrases.length).toBeLessThanOrEqual(100);
  });
});

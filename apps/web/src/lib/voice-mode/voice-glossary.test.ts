import { describe, expect, it } from "vitest";
import {
  buildCanvasDraftsContextLine,
  getVoiceBiasPhrases,
  joinVoiceContextLines,
  VOICE_INPUT_CONTEXT_LINE,
} from "./voice-glossary";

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
    /*
      Boosted short commands made the on-device model loop on them.
    */
    expect(phrases).not.toContain("undo");
    expect(phrases).not.toContain("ignore that");
    expect(phrases.length).toBeLessThanOrEqual(100);
  });
});

describe("buildCanvasDraftsContextLine", () => {
  it("lists every draft in reading order and marks the edited one", () => {
    const line = buildCanvasDraftsContextLine({
      canvasDrafts: [
        { documentId: "doc_a", name: "Meet Flock" },
        { documentId: "doc_b", name: "Meet Flock (dark)" },
      ],
      activeDocumentId: "doc_b",
    });
    expect(line).toContain("2 in reading order");
    expect(line).toContain('1. "Meet Flock"\n');
    expect(line).toContain('2. "Meet Flock (dark)" (the one you are editing)');
  });

  it("joins into the voice lines only for spoken messages", () => {
    const canvasDrafts = [{ documentId: "doc_a", name: "One" }];
    expect(joinVoiceContextLines({ inputMode: "voice", spokenReferencesContextLine: null, canvasDrafts })).toContain(
      "DRAFTS ON THE CANVAS",
    );
    expect(joinVoiceContextLines({ inputMode: undefined, spokenReferencesContextLine: null, canvasDrafts })).toBeNull();
  });
});

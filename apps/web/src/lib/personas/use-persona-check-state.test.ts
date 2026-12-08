import { describe, expect, it } from "vitest";
import { selectPersonaCheckState, type PersonaRunFailureRow } from "./use-persona-check-state";

const FAILURE: PersonaRunFailureRow = {
  personaSlug: "builtin/tone-police",
  reason: "timeout",
  message: "The check took too long to finish.",
  failedAtMs: 1,
};

describe("selectPersonaCheckState", () => {
  it("shows a failed check instead of looking like a clean pass", () => {
    expect(selectPersonaCheckState({ personaStatus: "idle", failure: FAILURE })).toEqual({
      phase: "failed",
      failure: FAILURE,
    });
  });

  it("shows the check as running while a retry is in flight, even after a failure", () => {
    expect(selectPersonaCheckState({ personaStatus: "thinking", failure: FAILURE }).phase).toBe("running");
  });

  it("reports nothing when the last check did not fail", () => {
    expect(selectPersonaCheckState({ personaStatus: "idle", failure: null })).toEqual({
      phase: "idle",
      failure: null,
    });
  });
});

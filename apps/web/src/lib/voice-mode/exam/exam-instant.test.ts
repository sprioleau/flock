import { describe, expect, it } from "vitest";
import { matchInstantCommand } from "../instant-commands";
import exam from "./exam-v2.json";

/*
  The voice exam (exam-v2.json) is the fixed set of spoken commands that
  voice mode is scored against. Most of it needs a model. This file runs the
  part that does not: every command through the instant matcher.

  Two promises are checked:

  1. SAFETY. A command that needs the agent is never taken for an instant
     one. "Zoom in on the second one" must not run "zoom in"; "Use the dark
     theme for this email" must not flip the app to dark mode. A wrong
     instant match is the worst kind of miss, because it acts at once.

  2. SPEED. The commands listed below are answered with no model at all.
     Adding a phrase to the matcher grows this list; a row leaving it is a
     regression in how fast voice mode feels.
*/
const INSTANT_EXAM_ROWS: Record<string, string> = {
  V03: "zoomToFit",
  V04: "showMobile",
  V06: "closeChat",
  V07: "showDesktop",
  G01: "lightMode",
  G06: "undo",
  G07: "redo",
  /*
    "never mind". The exam wants the running agent stopped and its work
    reverted; today it only drops the words. Stopping a run by voice is not
    built yet, so this row is matched but not yet correct.
  */
  I03: "discard",
  /*
    "delete this": the pointer names the block, so no model is needed.
  */
  P03: "deleteTarget",
  /*
    "delete it" with nothing pointed at or selected: the exam wants a
    question. The instant path answers "Point at what to delete" instead of
    deleting, which is that question without a model.
  */
  Q06: "deleteTarget",
};

describe("voice exam, instant commands", () => {
  it("has the shape this test reads", () => {
    expect(exam.commands.length).toBeGreaterThan(100);
    expect(new Set(exam.commands.map((row) => row.id)).size).toBe(exam.commands.length);
  });

  it("answers exactly the listed commands without a model", () => {
    const matched: Record<string, string> = {};
    for (const row of exam.commands) {
      const commandId = matchInstantCommand(row.said);
      if (commandId !== null) {
        matched[row.id] = commandId;
      }
    }
    expect(matched).toEqual(INSTANT_EXAM_ROWS);
  });
});

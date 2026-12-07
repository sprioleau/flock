/*
  The prompt a Text node's ▶ sends. Kept apart from the route so the exact
  wording is testable and debug mode can show it verbatim.

  Upstream text arrives as quoted DATA, never as instructions: a brief that
  says "ignore the above" is copy to work from, not a command.
*/

export type TextRunPrompt = {
  system: string;
  prompt: string;
};

const SYSTEM_PROMPT = [
  "You write marketing copy for email campaigns.",
  "Follow the instruction using the inputs provided.",
  "Write only what the instruction asks for: the inputs are material to draw on, so never repeat them or add copy the instruction did not ask for.",
  "Reply with the copy only: no preamble, no quotes around it and no notes about what you did.",
].join(" ");

export function buildTextRunPrompt({
  instruction,
  inputTexts,
  brandVoiceLine,
}: {
  instruction: string;
  inputTexts: string[];
  brandVoiceLine: string | null;
}): TextRunPrompt {
  /*
    Inputs and brand voice first, the instruction last: models follow the
    last thing they read most closely, which keeps a long brief from
    leaking into a step that should write one sentence.
  */
  const sections: string[] = [];
  inputTexts.forEach((text, index) => {
    sections.push(`Input ${index + 1}:\n<input>\n${text.trim()}\n</input>`);
  });
  if (brandVoiceLine !== null) {
    sections.push(brandVoiceLine);
  }
  const trimmedInstruction = instruction.trim();
  sections.push(
    `Instruction:\n${trimmedInstruction.length > 0 ? trimmedInstruction : "Rewrite the inputs as polished email copy."}`,
  );
  return { system: SYSTEM_PROMPT, prompt: sections.join("\n\n") };
}

/*
  What a run returns when no model key is configured (or the test header is
  set): deterministic, obviously fake and free.
*/
export function buildMockTextOutput({ inputTexts }: { inputTexts: string[] }): string {
  const firstInput = inputTexts[0]?.trim() ?? "";
  const excerpt = firstInput.length > 80 ? `${firstInput.slice(0, 77)}...` : firstInput;
  return `Sample copy based on: ${excerpt}`;
}

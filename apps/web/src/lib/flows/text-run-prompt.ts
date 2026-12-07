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
  listCount = 1,
}: {
  instruction: string;
  inputTexts: string[];
  brandVoiceLine: string | null;
  /*
    More than 1 asks for that many separate items, one per line.
  */
  listCount?: number;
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
  if (listCount > 1) {
    sections.push(
      `Write exactly ${listCount} different items. Put each on its own line starting with its number and a period (1. ...), with nothing before or after the list.`,
    );
  }
  return { system: SYSTEM_PROMPT, prompt: sections.join("\n\n") };
}

/*
  Split a list reply into its items: numbered or bulleted lines, markers
  removed. A reply that ignored the format still yields usable items, one
  per non-empty line, and never more than asked for.
*/
export function parseListOutput({ text, listCount }: { text: string; listCount: number }): string[] {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const marked = lines.filter((line) => /^(\d+[.)]|[-*•])\s+/.test(line));
  const chosen = marked.length >= 2 ? marked : lines;
  return chosen
    .map((line) => line.replace(/^(\d+[.)]|[-*•])\s+/, "").trim())
    .filter((line) => line.length > 0)
    .slice(0, listCount);
}

/*
  What a run returns when no model key is configured (or the test header is
  set): deterministic, obviously fake and free.
*/
export function buildMockTextOutput({
  inputTexts,
  instruction = "",
  listCount = 1,
}: {
  inputTexts: string[];
  instruction?: string;
  listCount?: number;
}): string {
  const source = (inputTexts[0] ?? instruction).trim();
  const excerpt = source.length > 80 ? `${source.slice(0, 77)}...` : source;
  if (listCount > 1) {
    return Array.from({ length: listCount }, (_unused, index) => `${index + 1}. Sample idea ${index + 1} for: ${excerpt}`).join("\n");
  }
  return `Sample copy based on: ${excerpt}`;
}

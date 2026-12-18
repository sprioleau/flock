import type { TextDoc } from "@flock/email-sdk";

type Mark = { type: string; attrs?: Record<string, unknown> };
type Inline = { type: "text"; text: string; marks?: Mark[] } | { type: "hardBreak" };
type Node = TextDoc["content"][number];

/*
  Copy written as plain text (an agent's fill, a rebuilt slice's words) as
  a text doc. A blank line starts a new paragraph and leaves an empty one
  between them: paragraphs in one block carry no margin of their own, so
  the empty paragraph is the gap the writer asked for, the same line an
  editor shows after pressing Enter twice. A single newline is a line
  break, and **double stars** set their words in bold.
*/
export function copyToTextDoc({
  text,
  marks,
  makeNode = (content) => ({ type: "paragraph", content }) as Node,
}: {
  text: string;
  marks: Mark[];
  makeNode?: (content: Inline[]) => Node;
}): TextDoc {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const content = paragraphs.flatMap((paragraph, index) => {
    const lines = paragraph.split("\n").flatMap((line, lineIndex) => [
      ...(lineIndex > 0 ? [{ type: "hardBreak" as const }] : []),
      ...boldRuns(line, marks),
    ]);
    const node = makeNode(lines);
    return index > 0 && node.type === "paragraph" ? [{ type: "paragraph" } as Node, node] : [node];
  });
  return { type: "doc", content: content.length > 0 ? content : [{ type: "paragraph" } as Node] } as TextDoc;
}

function boldRuns(line: string, marks: Mark[]): Inline[] {
  const withMarks = (text: string, extra: Mark[]): Inline => {
    const all = [...marks, ...extra];
    return { type: "text", text, ...(all.length > 0 ? { marks: all } : {}) };
  };
  const runs: Inline[] = [];
  let rest = line;
  for (let match = rest.match(/\*\*(?=\S)(.+?)(?<=\S)\*\*/); match !== null; match = rest.match(/\*\*(?=\S)(.+?)(?<=\S)\*\*/)) {
    const before = rest.slice(0, match.index);
    if (before.length > 0) runs.push(withMarks(before, []));
    runs.push(withMarks(match[1]!, [{ type: "bold" }]));
    rest = rest.slice(match.index! + match[0].length);
  }
  if (rest.length > 0 || runs.length === 0) runs.push(withMarks(rest, []));
  return runs.filter((run) => run.type !== "text" || run.text.length > 0);
}

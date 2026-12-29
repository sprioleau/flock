import type { ModelMessage } from "ai";

/*
  The model sometimes answers an edit request with "I've updated the button"
  and no tool call at all. Measured on 2026-12-19 with gemini-3.5-flash-lite
  on one pointed-at request: 1 in 25 with a picture of the area, 9 in 25
  without. Rewording the prompt, moving the note and toolChoice "required"
  did not reliably stop it, so the guard works on what the model does, not
  on what it is told.

  While nothing in the turn has changed the email, the opening words of a
  reply are held back. When they read like a report of a change and the
  step ends with no tool call, they are dropped and the model is asked once
  more, this time told that nothing was changed. If it claims again, the
  person gets a plain sentence saying nothing changed instead.
*/

/*
  Tools that only read or talk. Any other tool is taken to have acted, and
  then a report of a change is believed.
*/
const READ_ONLY_TOOL_NAMES = new Set([
  "getBlock",
  "getBlockDetails",
  "loadSkill",
  "listAssets",
  "readWebPage",
  "inspectRenderedEmail",
  "showPreview",
]);

/*
  Enough words to tell a report from an answer. Short replies are judged
  when they end.
*/
const HELD_PREFIX_LENGTH = 120;

const CLAIM_PATTERN =
  /^\W*(?:(?:ok(?:ay)?|sure|great|perfect|all set|there you go|got it)\b[\s!,.:-]*)?(?:done\b|(?:i(?:'|’)?ve|i have|i(?:\s+just|\s+went ahead and)?)\s+(?:\w+ly\s+)?(?:updated|changed|made|added|removed|deleted|set|replaced|moved|swapped|shortened|rewritten|rewrote|turned|applied|switched|edited|fixed|adjusted|increased|decreased|centered|centred|aligned|duplicated|recolou?red|tightened|trimmed|bolded|resized|renamed|restyled|converted|inserted|placed)\b|(?:the|your)\s+[\w\s"“”'’-]{1,60}?\s+(?:is|are)\s+now\b|(?:the|your)\s+[\w\s"“”'’-]{1,60}?\s+now\s+(?:says|reads|shows|has|uses)\b)/i;

export const NOTHING_CHANGED_REPLY =
  "I didn't change anything that time. Could you say it again, or point at the part you mean?";

export const RETRY_NUDGE =
  "[SYSTEM NOTE: auto-attached, not written by the user] Nothing was changed: your last reply described a change but called no tool, so the email is exactly as it was. Make the change now with a tool call. If you can't tell what to change, ask the user instead of saying it is done.";

/*
  FLOCK_FALSE_CLAIM_GUARD=off turns the guard off, for comparing against
  it or if it ever misfires in production.
*/
export function getIsFalseClaimGuardOn(): boolean {
  return process.env.FLOCK_FALSE_CLAIM_GUARD !== "off";
}

export function getIsClaimingChange(text: string): boolean {
  return CLAIM_PATTERN.test(text.trim());
}

/*
  Whether this request starts with nothing done yet: the newest user
  message has no action after it. A continuation that sends a tool result
  back has acted, and its closing "I've updated it" is true.
*/
export function getHasActedSinceUserMessage(messages: readonly ModelMessage[]): boolean {
  const index = messages.findLastIndex((message) => message.role === "user");
  return messages.slice(index + 1).some(
    (message) =>
      message.role === "assistant" &&
      Array.isArray(message.content) &&
      message.content.some((part) => part.type === "tool-call" && !READ_ONLY_TOOL_NAMES.has(part.toolName)),
  );
}

interface StreamPart {
  type: string;
  id?: string;
  text?: string;
  toolName?: string;
  input?: unknown;
}

/*
  Words the reply puts in quotes, such as the new label in
  'I've changed the button to say "Start free"'.
*/
function getQuotedPhrases(text: string): string[] {
  return [...text.matchAll(/["“]([^"“”]{2,80})["”]/g)].map((match) => match[1]!.trim()).filter(Boolean);
}

/*
  Whether a reply written before its edit promises words the edit never
  writes. The model writes its reply first and the edit second, and
  sometimes leaves part of the change out of the edit.
*/
export function getIsPromisingMissingWords({ text, toolInputs }: { text: string; toolInputs: readonly unknown[] }): boolean {
  if (!getIsClaimingChange(text)) {
    return false;
  }
  const written = toolInputs.map((input) => JSON.stringify(input ?? "")).join("\n").toLowerCase();
  return getQuotedPhrases(text).some((phrase) => !written.includes(phrase.toLowerCase()));
}

/*
  A fresh stream for the second try: the held reply, then the nudge.
*/
export type RetryStream<Part> = (heldText: string) => AsyncIterable<Part>;

type GuardReport = (event: { outcome: "retried" | "fell-back" | "dropped-unbacked"; heldText: string }) => void;

/*
  Passes the model's stream through, holding a reply's opening words until
  it is clear whether they are a false report of a change.
*/
export async function* guardFalseClaims<Part extends StreamPart>({
  stream,
  retry,
  report,
}: {
  stream: AsyncIterable<Part>;
  retry: RetryStream<Part> | null;
  report?: GuardReport;
}): AsyncGenerator<Part> {
  let hasActed = false;
  let held: Part[] = [];
  let heldText = "";
  let isHolding = true;
  let isClaim = false;
  let hasRetried = retry === null;
  /*
    Text that reported a change before the tool had even run. Its closing
    parts may still follow the tool call.
  */
  const droppedTextIds = new Set<string>();

  function* release(): Generator<Part> {
    yield* held;
    held = [];
    isHolding = false;
  }

  const iterator = stream[Symbol.asyncIterator]();
  for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
    const part = next.value;
    if (part.type.startsWith("text-") && droppedTextIds.has(part.id ?? "")) {
      continue;
    }
    if (hasActed) {
      yield part;
      continue;
    }
    const isActingTool = !READ_ONLY_TOOL_NAMES.has(part.toolName ?? "");
    if (part.type === "tool-input-start" && isActingTool) {
      /*
        The reply stays held until the call's input is complete, so it can
        be checked against what the edit really writes.
      */
      yield part;
      continue;
    }
    if (part.type === "tool-call" && isActingTool) {
      hasActed = true;
      /*
        A reply that promises words the edit leaves out is dropped. With no
        reply, the browser sends the edit's result back and the model writes
        one from what really changed.
      */
      if (getIsPromisingMissingWords({ text: heldText, toolInputs: [part.input] })) {
        report?.({ outcome: "dropped-unbacked", heldText: heldText.trim() });
        for (const heldPart of held) {
          droppedTextIds.add(heldPart.id ?? "");
        }
        held = [];
      }
      yield* release();
      yield part;
      continue;
    }
    if (part.type === "tool-input-start" || part.type === "tool-call") {
      yield* release();
      yield part;
      continue;
    }
    if (part.type === "start-step") {
      held = [];
      heldText = "";
      isHolding = true;
      isClaim = false;
      yield part;
      continue;
    }
    if (isHolding && part.type.startsWith("text-")) {
      held.push(part);
      if (part.type === "text-delta") {
        heldText += part.text ?? "";
        if (heldText.trim().length >= HELD_PREFIX_LENGTH) {
          isClaim = getIsClaimingChange(heldText);
          if (!isClaim) {
            yield* release();
          }
        }
      }
      continue;
    }
    if (part.type === "finish-step" && held.length > 0) {
      isClaim ||= getIsClaimingChange(heldText);
      if (!isClaim) {
        yield* release();
        yield part;
        continue;
      }
      /*
        A false report. Its own step and finish never reach the person.
      */
      const said = heldText.trim();
      await iterator.return?.();
      if (!hasRetried) {
        hasRetried = true;
        report?.({ outcome: "retried", heldText: said });
        yield* guardFalseClaims({ stream: skipStart(retry!(said)), retry: null, report });
      } else {
        report?.({ outcome: "fell-back", heldText: said });
        yield* fallBack<Part>(part);
      }
      return;
    }
    yield part;
  }
  yield* held;
}

async function* skipStart<Part extends StreamPart>(stream: AsyncIterable<Part>): AsyncGenerator<Part> {
  for await (const part of stream) {
    if (part.type !== "start") {
      yield part;
    }
  }
}

function* fallBack<Part extends StreamPart>(finishStep: Part): Generator<Part> {
  const id = "nothing-changed";
  yield { type: "text-start", id } as Part;
  yield { type: "text-delta", id, text: NOTHING_CHANGED_REPLY } as Part;
  yield { type: "text-end", id } as Part;
  yield finishStep;
  yield { type: "finish", finishReason: "stop", rawFinishReason: undefined, totalUsage: (finishStep as { usage?: unknown }).usage } as unknown as Part;
}

/*
  The messages for the second try.
*/
export function buildRetryMessages({ messages, heldText }: { messages: readonly ModelMessage[]; heldText: string }): ModelMessage[] {
  return [...messages, { role: "assistant", content: heldText }, { role: "user", content: RETRY_NUDGE }];
}

export function toReadableStream<Part>(parts: AsyncIterable<Part>): ReadableStream<Part> {
  const iterator = parts[Symbol.asyncIterator]();
  return new ReadableStream<Part>({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) {
        controller.close();
      } else {
        controller.enqueue(next.value);
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

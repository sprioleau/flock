import { createStarterDocument, type EmailDocument } from "@flock/email-sdk";

/*
  What an email is called on the dashboard and on Home when nobody named it.

  A canvas with no stored title used to borrow its first draft's name, and
  every new draft is "Draft 1", so a page of blank emails read "Draft 1,
  Draft 1, Draft 1" with identical previews. Now an unnamed email takes the
  first heading written in it, and until there is one, the day it was made
  ("Untitled email, Dec 7").
*/

const GENERIC_DRAFT_NAME = /^draft \d+$/i;
const LEGACY_UNTITLED_NAME = "Untitled email";

let starterHeading: string | null | undefined;

/*
  The starter email's own heading ("Welcome to Flock.") is placeholder copy,
  not a name the person chose, so it never names an email.
*/
function readStarterHeading(): string | null {
  if (starterHeading === undefined) {
    starterHeading = findFirstHeading(createStarterDocument());
  }
  return starterHeading;
}

/*
  True when the list's title is a placeholder rather than a name somebody
  picked (a stored canvas title or a renamed draft).
*/
export function isPlaceholderEmailTitle({
  title,
  isTitleDerived,
}: {
  title: string;
  isTitleDerived: boolean;
}): boolean {
  if (!isTitleDerived) {
    return false;
  }
  const trimmed = title.trim();
  return trimmed.length === 0 || trimmed === LEGACY_UNTITLED_NAME || GENERIC_DRAFT_NAME.test(trimmed);
}

export function formatUntitledEmailName({
  createdAtMs,
  locale,
}: {
  createdAtMs: number;
  locale?: string;
}): string {
  const day = new Date(createdAtMs).toLocaleDateString(locale, { month: "short", day: "numeric" });
  return `${LEGACY_UNTITLED_NAME}, ${day}`;
}

/*
  The text of the first heading in the email, top to bottom, or null.
*/
export function findFirstHeading(doc: EmailDocument): string | null {
  const root = Object.values(doc).find((block) => block.type === "root");
  if (root === undefined) {
    return null;
  }
  const stack: string[] = [...root.childrenIds].reverse();
  while (stack.length > 0) {
    const id = stack.pop();
    const block = id === undefined ? undefined : doc[id];
    if (block === undefined) {
      continue;
    }
    if (block.type === "text") {
      for (const node of block.properties.text.content) {
        if (node.type !== "heading") {
          continue;
        }
        const text = (node.content ?? [])
          .map((inline) => (inline.type === "text" ? inline.text : " "))
          .join("")
          .replace(/\s+/g, " ")
          .trim();
        if (text.length > 0) {
          return text;
        }
      }
    }
    for (const childId of [...block.childrenIds].reverse()) {
      stack.push(childId);
    }
  }
  return null;
}

export function resolveEmailTitle({
  title,
  isTitleDerived,
  createdAtMs,
  leadDocument,
  locale,
}: {
  title: string;
  isTitleDerived: boolean;
  createdAtMs: number;
  leadDocument?: EmailDocument | null;
  locale?: string;
}): string {
  if (!isPlaceholderEmailTitle({ title, isTitleDerived })) {
    return title;
  }
  const heading = leadDocument === undefined || leadDocument === null ? null : findFirstHeading(leadDocument);
  if (heading !== null && heading !== readStarterHeading()) {
    return heading.replace(/[.!]+$/, "");
  }
  return formatUntitledEmailName({ createdAtMs, locale });
}

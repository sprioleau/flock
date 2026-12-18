import { EDIT_GRAMMAR } from "./grammar";
import { EDIT_GRAMMAR_LEVEL_2 } from "./level2/grammar";
import type { MarkupLevel } from "./level2/level";

/*
  The grammar for component instances, appended to the edit grammar only
  when the document needs it (getShouldTeachComponents in the SDK: it
  already has components, or repeats a section worth converting).
  Otherwise the grammar is the untouched EDIT_GRAMMAR (or
  EDIT_GRAMMAR_LEVEL_2) constant, byte for byte.
*/

const OVERRIDABLE_LINE =
  "Overridable: section innerBackgroundColor outerBackgroundColor surface backgroundImageUrl; text text textColor; image src alt href focalPoint; button label href backgroundColor textColor; link text href. Anything else is the base's.";

function buildComponentGrammar({ instance, child, text }: { instance: string; child: string; text: string }): string {
  return `## Components

A component is a section defined once (<component id=cmp_card name="Card"><section …>…</section></component>, shown before the sections) and repeated as instances. An instance is a <use> holding only its overrides: <child id>.<property>=value for a child, a bare attribute for the section, <text ref=<child id>>…</text> for a text child's words:
<use id=${instance} component=cmp_card ${child}.alt=Decaf><text ref=${text}><h3>Decaf</h3></text></use>
${OVERRIDABLE_LINE}

set ${instance}/${child} src=…   override one instance's child (text and unset work the same way)
set cmp_card/${child} alt=…   change the base: every instance follows except what it overrides
component <section id> id=cmp_abcd name="…"   make a component; the section becomes its first instance
insert after=${instance} <use component=cmp_card …/>   add an instance; detach ${instance} turns one into ordinary blocks

- When three or more sections share a layout and differ only in words, images, links or colors, make the first a component and write the rest as <use>.`;
}

export const COMPONENT_GRAMMAR = buildComponentGrammar({ instance: "sec_p2", child: "img_card", text: "txt_card" });

export const COMPONENT_GRAMMAR_LEVEL_2 = buildComponentGrammar({ instance: "s412", child: "i301", text: "t118" });

export function getEditGrammar({
  level,
  shouldTeachComponents,
}: {
  level: MarkupLevel;
  shouldTeachComponents: boolean;
}): string {
  const grammar = level === 2 ? EDIT_GRAMMAR_LEVEL_2 : EDIT_GRAMMAR;
  if (!shouldTeachComponents) return grammar;
  return `${grammar}\n\n${level === 2 ? COMPONENT_GRAMMAR_LEVEL_2 : COMPONENT_GRAMMAR}`;
}

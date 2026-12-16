import { getHasComponents, renderToHTML, type EmailDocument } from "@flock/email-sdk";
import { compileEditScript, fromMarkupLevel2, toMarkup, toMarkupLevel2 } from "@flock/markup";
import { describe, expect, it } from "vitest";
import {
  buildInstancesDocument,
  buildRepeatedDocument,
  RELABEL_SCRIPT_INSTANCES,
  RELABEL_SCRIPT_REPEATED,
} from "./component-fixture";
import { countTokens } from "./count-tokens";

/*
  The component fixture's two spellings are one email: the scoreboard's
  before and after numbers are only comparable while that holds.
*/

function run(doc: EmailDocument, script: string): EmailDocument {
  const compiled = compileEditScript({ doc, script });
  if (!compiled.isOk) throw new Error(compiled.error.message);
  return compiled.doc;
}

describe("component instances bench fixture", () => {
  const repeated = buildRepeatedDocument();
  const instances = buildInstancesDocument();

  it("renders the instance email exactly like the repeated one", async () => {
    expect(getHasComponents(repeated)).toBe(false);
    expect(getHasComponents(instances)).toBe(true);
    expect(await renderToHTML(instances)).toBe(await renderToHTML(repeated));
  });

  it("costs fewer markup tokens at both levels", () => {
    expect(countTokens(toMarkup(instances))).toBeLessThan(countTokens(toMarkup(repeated)));
    expect(countTokens(toMarkupLevel2(instances).markup)).toBeLessThan(countTokens(toMarkupLevel2(repeated).markup));
  });

  it("parses back from its level 2 view to the same email", async () => {
    const { markup, context } = toMarkupLevel2(instances);
    expect(await renderToHTML(fromMarkupLevel2({ markup, context }))).toBe(await renderToHTML(instances));
  });

  it("relabels every product button with one base edit per column, landing on the same email", async () => {
    const relabeledRepeated = run(repeated, RELABEL_SCRIPT_REPEATED);
    const relabeledInstances = run(instances, RELABEL_SCRIPT_INSTANCES);
    expect(await renderToHTML(relabeledInstances)).toBe(await renderToHTML(relabeledRepeated));
    expect(countTokens(RELABEL_SCRIPT_INSTANCES)).toBeLessThan(countTokens(RELABEL_SCRIPT_REPEATED));
  });
});

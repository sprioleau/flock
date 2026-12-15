import {
  contentEmailActions,
  createActionRegistry,
  createSampleDocument,
  emailActionRegistry,
  SECTION_TEMPLATES,
} from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { buildAgentActionRegistry } from "../actions";
import { generateDocumentOutline } from "../outline";
import {
  SYSTEM_STATIC,
  buildAgentSystemPrompt,
  buildDocumentContext,
  buildToolGuidance,
} from "./index";

const sampleDoc = createSampleDocument();

describe("SYSTEM_STATIC (layer a — cacheable)", () => {
  /*
    The visual design judge's findings ride a whole-email build's tool
    result. The model must fix them once, with targeted edits, and stop.
  */
  it("tells the model to fix a 'fix' design review once, without rebuilding or mentioning it", () => {
    expect(SYSTEM_STATIC).toContain("## After a whole-email build: the design review");
    expect(SYSTEM_STATIC).toContain('when designReview.verdict is "fix": fix the high and medium findings ONCE, with targeted edits');
    expect(SYSTEM_STATIC).toContain("Do not call rebuildEmail again to fix them");
    expect(SYSTEM_STATIC).toContain("there is one per turn");
    expect(SYSTEM_STATIC).toContain("never call createDraft again");
    expect(SYSTEM_STATIC).toContain("Do not mention the review or the check to the user unless they ask about it.");
    /*
      Inside the part of the prompt the markup variant keeps verbatim.
    */
    expect(SYSTEM_STATIC.indexOf("## After a whole-email build")).toBeGreaterThan(
      SYSTEM_STATIC.indexOf("## How far a request reaches"),
    );
  });

  it("is a stable constant covering role, model, ops, and best practices", () => {
    expect(SYSTEM_STATIC).toContain("email editing copilot");
    expect(SYSTEM_STATIC).toContain("FLAT MAP");
    expect(SYSTEM_STATIC).toContain("btn_x9k3");
    expect(SYSTEM_STATIC).toContain("Nesting rules");
    expect(SYSTEM_STATIC).toContain("Operation semantics");
    expect(SYSTEM_STATIC).toContain("best practices");
  });

  /*
    The composition choices only the model can make (code re-cuts what it
    can, but the model picks the sections and writes the labels and voice).
  */
  it("teaches the lead choice, one repeated action, a deliberate surface and the brand's voice", () => {
    expect(SYSTEM_STATIC).toMatch(/hero-arch[\s\S]*headline-product[\s\S]*hero-split[\s\S]*hero-overlay\) only occasionally/);
    expect(SYSTEM_STATIC).toMatch(/"Learn more", "Discover more", "Read more"[^\n]*banned/);
    expect(SYSTEM_STATIC).toContain("never repeating a layout");
    expect(SYSTEM_STATIC).toMatch(/image-trio, image-rows, quote-portrait/);
    expect(SYSTEM_STATIC).toContain("One primary action, one verb, repeated");
    expect(SYSTEM_STATIC).toContain("Secondary actions are quiet text links");
    expect(SYSTEM_STATIC).toContain("Never alternate near-identical background colours");
    expect(SYSTEM_STATIC).toMatch(/brand notes[\s\S]*Never invent a fact/);
  });

  it("contains no per-request placeholders", () => {
    expect(SYSTEM_STATIC).not.toContain("${");
    expect(SYSTEM_STATIC).not.toContain("{{");
  });

  it("teaches the span-mark vocabulary and the styleTextSpan-vs-updateText split", () => {
    expect(SYSTEM_STATIC).toContain("textStyle");
    expect(SYSTEM_STATIC).toContain("highlight");
    expect(SYSTEM_STATIC).toContain("styleTextSpan");
    /*
      The choice rule: styleTextSpan for styling, updateText for content changes.
    */
    expect(SYSTEM_STATIC).toMatch(/styleTextSpan when only the styling[\s\S]*updateText only when the words themselves change/);
    /*
      The outline's compact marks suffix is explained.
    */
    expect(SYSTEM_STATIC).toContain("+bold+link+color(#16a34a)");
  });

  it("teaches scaffoldSection and the scaffold-vs-hand-composed choice rule", () => {
    expect(SYSTEM_STATIC).toContain("scaffoldSection");
    /*
      The choice rule: catalog template when one fits, hand-composed otherwise,
      and scaffolded sections stay theme-native (no colors/fonts/padding).
    */
    expect(SYSTEM_STATIC).toMatch(
      /use scaffoldSection whenever a catalog template fits[\s\S]*hand-compose addSection\/addBlock only for layouts no template covers/,
    );
    expect(SYSTEM_STATIC).toContain("never set colors, fonts, or padding on scaffolded sections");
    /*
      Compose-new-email flows are steered to catalog composition too: a whole
      email is built from catalog sections chosen by their useWhen lines —
      scoped to the draft on screen, so "a new draft" is not read as licence
      to rebuild this one.
    */
    expect(SYSTEM_STATIC).toMatch(
      /build a whole NEW email IN THE DRAFT THE USER IS ON[\s\S]*chosen by its useWhen line/,
    );
  });

  it("reserves bounded custom draft sections for source structures the catalog loses", () => {
    expect(SYSTEM_STATIC).toMatch(
      /no catalog template preserves the source's structure[\s\S]*one to three columns/,
    );
    expect(SYSTEM_STATIC).toMatch(
      /Never send raw HTML, CSS, styles, block JSON, invented image URLs, or fabricated copy/,
    );
    expect(buildToolGuidance(emailActionRegistry)).toMatch(
      /Prefer catalog templates first[\s\S]*Do not use it merely to avoid choosing a catalog template/,
    );
  });

  it("teaches selection-scoped edits and reserves globals for explicitly document-wide requests", () => {
    expect(SYSTEM_STATIC).toContain("## How far a request reaches");
    /*
      Both halves of the owner's rule, in the layer that is cached rather than
      resent: the ambiguous case scopes down, and only the user's own widening
      words unlock updateDocumentSettings.
    */
    expect(SYSTEM_STATIC).toContain('"make the text green"');
    expect(SYSTEM_STATIC).toContain("change ONLY that block");
    expect(SYSTEM_STATIC).toContain('"make ALL the text green"');
    expect(SYSTEM_STATIC).toContain("THEN use globals (updateDocumentSettings)");
  });

  it("teaches that editing operations reach only the draft on the canvas", () => {
    expect(SYSTEM_STATIC).toContain("## The draft you are editing is not the only draft");
    /*
      The rule that prevents the reported failure: a request for a NEW draft
      must never be satisfied by emptying and rebuilding the current one.
    */
    expect(SYSTEM_STATIC).toMatch(
      /asks for a NEW draft[\s\S]*do not empty the draft in front of them and rebuild it/,
    );
    expect(SYSTEM_STATIC).toContain("createDraft");
  });

  it("teaches per-section streaming for multi-section composition", () => {
    /*
      Full-email builds must arrive as one tool call per section, top to
      bottom, so the canvas paints progressively (perceived-latency rule).
    */
    expect(SYSTEM_STATIC).toMatch(
      /emit ONE tool call per section, in reading order[\s\S]*never pack multiple sections into a single call/,
    );
  });

  it("requires every section call to share ONE response", () => {
    /*
      This is the binding constraint on whole-email generation, not a style
      note. The default model emits one content op per response, and the
      client caps auto-continuations at 1 — so a model that sends one section
      and waits produces a two-section "email". Parallel calls are the only
      fix that costs no extra round, which is why the wording is pinned.
    */
    expect(SYSTEM_STATIC).toMatch(/put ALL of those calls in the SAME response/);
    /*
      The clause this replaced ("never hold sections back to emit them
      together") was written against silent-compose-then-dump, but read as a
      ban on exactly the behaviour above. It must not come back.
    */
    expect(SYSTEM_STATIC).not.toContain("never hold sections back");
  });
});

describe("buildToolGuidance (layer b — cacheable per registry)", () => {
  const guidance = buildToolGuidance(emailActionRegistry);

  it("lists every registered action, in registration order", () => {
    const positions = emailActionRegistry.actions.map((action) =>
      guidance.indexOf(`- ${action.name} (`),
    );
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("carries each action's registry description verbatim", () => {
    for (const action of emailActionRegistry.actions) {
      expect(guidance).toContain(action.description);
    }
  });

  it("flags approval-gated and parallel-safe actions", () => {
    expect(guidance).toMatch(/- sendTestEmail \([^)]*needs approval\)/);
    expect(guidance).toMatch(/- updateBlockProperties \([^)]*parallel-safe\)/);
    expect(guidance).toMatch(/- moveBlock \([^)]*sequential\)/);
  });

  it("is deterministic for a given registry", () => {
    expect(buildToolGuidance(emailActionRegistry)).toBe(guidance);
  });

  it("omits the getBlockDetails hint until that tool is registered", () => {
    expect(guidance).not.toContain("getBlockDetails");
  });

  it("summarizes capability categories when the agent-parity UI actions are registered", () => {
    expect(guidance).toContain("## What you can do (capability summary)");
    /*
      Every capability CATEGORY is named in plain language (the "what can you
      do?" answer): document edits, images, test sends, preview, UI surfaces,
      history, drafts, personas.
    */
    expect(guidance).toContain("generate AI images");
    expect(guidance).toContain("send a test email (with the user's approval)");
    expect(guidance).toContain("open the editor's panels");
    expect(guidance).toContain("undo and redo changes");
    expect(guidance).toContain("restore an earlier version");
    expect(guidance).toContain("create new drafts");
    expect(guidance).toContain("create advisory reviewer personas");
    expect(guidance).toContain("never list internal tool names");
  });

  it("omits the capability summary for a registry without the parity actions", () => {
    const contentOnlyGuidance = buildToolGuidance(createActionRegistry([...contentEmailActions]));
    expect(contentOnlyGuidance).not.toContain("## What you can do");
  });

  it("routes new-draft requests to createDraft instead of rebuilding in place", () => {
    expect(guidance).toContain("## Making a new draft (createDraft)");
    /*
      The three things that were unexpressible before the plan existed:
      don't touch the current draft, compose a whole email, keep the theme.
    */
    expect(guidance).toContain(
      "NEVER clear, delete, or rewrite the draft on screen to make a new idea fit",
    );
    expect(guidance).toMatch(/header, one or more body sections[\s\S]*and a footer/);
    expect(guidance).toContain("keep the theme the user already applied");
    /*
      Real variation for open-ended "explore ideas" asks.
    */
    expect(guidance).toMatch(
      /make them genuinely different from each other[\s\S]*a plain hero in one, a split hero in another/,
    );
    expect(guidance).toMatch(/a launch led by a strong photo[\s\S]*an editorial take[\s\S]*a sale led by a big headline/);
    expect(guidance).toContain("Never name the tool.");
  });

  /*
    THE TWO PROMISES THAT WERE FALSE ON THE TURN THAT BROKE.

    Composition no longer invents copy for a section the plan left empty. A
    section the model names but does not write is rebuilt as a template its
    copy does fit, or dropped; and an omitted header/body/footer that
    `completeDraftSections` inserts arrives with NO params at all, so on a turn
    that read an external source — where carry-over is switched off — it is
    inserted and then dropped.

    Both bullets below told the model the opposite, and it planned around
    them: it left fields out on purpose, then described the email it had
    planned rather than the one that exists. Honest guidance about the gaps
    has to start with guidance that does not promise they will be filled.
  */
  it("no longer promises that a section left empty is filled in for you", () => {
    expect(guidance).not.toContain("A missing header, body, or footer is filled in for you");
    expect(guidance).not.toContain(
      "Anything you leave out is carried over from the draft the user is on",
    );
    expect(guidance).toContain(
      "a section you name but leave empty is not filled in for you",
    );
    expect(guidance).toMatch(
      /rebuilt as a different template that fits whatever copy it does have, or left out of the draft altogether/,
    );
  });

  it("tells the model carry-over is off when the turn read an outside source", () => {
    expect(guidance).toMatch(
      /When this turn read something outside the email[\s\S]*write EVERY section from that source/,
    );
    expect(guidance).toContain("a field left empty is a section that disappears");
    /*
      The other half of the rule survives: with no outside source, gaps still carry over.
    */
    expect(guidance).toContain("lets the current wording carry over");
  });

  it("points the after-the-call narration at the report, not at the plan", () => {
    /*
      The sentence this replaced — "tell the user in plain language what each
      one is" — asks a question only the PLAN answers, and the model answered
      it from the plan. The report is the only account of what landed.
    */
    expect(guidance).not.toContain("tell the user in plain language what each one is");
    expect(guidance).toContain("Describe THAT report, never the plan you sent");
    expect(guidance).toMatch(
      /rebuilt as a different template or left out for want of copy/,
    );
    expect(guidance).toContain("offer to write the missing copy");
  });

  it("omits the new-draft workflow for a registry without createDraft", () => {
    const contentOnlyGuidance = buildToolGuidance(createActionRegistry([...contentEmailActions]));
    expect(contentOnlyGuidance).not.toContain("## Making a new draft");
  });

  it("lists the compact section catalog: one id + useWhen line per template", () => {
    expect(guidance).toContain("## Section catalog (scaffoldSection templateId values)");
    for (const template of SECTION_TEMPLATES) {
      expect(guidance).toContain(`- ${template.id} — ${template.useWhen}`);
    }
    /*
      Compact contract: exactly one line per template, nothing more. Bounded
      at the next heading — later sections carry bullet lists of their own.
    */
    const listingStart = guidance.indexOf("## Section catalog");
    const nextHeading = guidance.indexOf("\n## ", listingStart + 1);
    const listing = guidance.slice(
      listingStart,
      nextHeading === -1 ? undefined : nextHeading,
    );
    const listingLines = listing.split("\n").filter((line) => line.startsWith("- "));
    expect(listingLines).toHaveLength(SECTION_TEMPLATES.length);
  });
});

describe("source-page workflow (readWebPage) — section count scales to content", () => {
  /*
    readWebPage is agent-only (registered by buildAgentActionRegistry, not
    the sdk's base emailActionRegistry used above), so its guidance needs a
    registry built with a readWebPage executor injected.
  */
  const guidanceWithReadWebPage = buildToolGuidance(
    buildAgentActionRegistry({ readWebPage: async () => ({ isOk: false, reason: "x", message: "x" }) }),
  );

  /*
    THE BUG THIS PINS: "pass those sections to createDraft as they are —
    do not re-plan the email from scratch" told the model the classifier's
    conservative, schema-capped section plan (apps/web's classify-page.ts
    caps at 10 and is deliberately terse — "a page with two things to say
    makes a two-section email") was the WHOLE email, full stop. That is
    correct for a sparse page and wrong for a rich one: the model also
    receives the page's full, uncapped `blocks` and `lists`, so it could
    build a fuller email from a content-rich page — but the guidance
    forbade exactly that ("do not re-plan"). This is a generic steer (no
    mention of events), not an events special-case.
  */
  /*
    THE BUG THIS PINS: asked to "pull the brand" from a site, the agent read
    the page, restyled the draft and replied that it had pulled the brand.
    No kit was saved, so nothing appeared in the brand library.
  */
  it("tells the agent it cannot save a brand kit and must not claim it pulled the brand", () => {
    expect(guidanceWithReadWebPage).toMatch(/never say you pulled their brand or made a kit/);
    expect(guidanceWithReadWebPage).toMatch(/Make a brand kit from/);
  });

  it("treats the section plan as a floor, not a ceiling, for a content-rich page", () => {
    expect(guidanceWithReadWebPage).toMatch(
      /floor, not a ceiling|starting point, not the whole email|more than the plan surfaced/i,
    );
    /*
      It must name the mechanism (build from blocks/lists beyond the plan),
      not just assert the principle.
    */
    expect(guidanceWithReadWebPage).toMatch(
      /blocks.{0,80}lists|lists.{0,80}blocks/is,
    );
  });

  it("still caps a rich page's email within reason instead of surfacing every item", () => {
    expect(guidanceWithReadWebPage).toMatch(
      /representative|recent sample|within reason/i,
    );
  });

  it("no longer forbids building beyond the plan verbatim", () => {
    expect(guidanceWithReadWebPage).not.toContain(
      "do not re-plan the email from scratch",
    );
  });

  it("keeps the faithfulness rule: never substitute the model's own words for the page's", () => {
    expect(guidanceWithReadWebPage).toMatch(
      /(do not|never) rewrite copy (that was )?drawn from the page into copy of your own/,
    );
  });
});

describe("source-page style choice", () => {
  it("requires an explicit current-kit versus page-style choice before composition", () => {
    const registry = buildAgentActionRegistry({
      readWebPage: async () => ({ isOk: false, reason: "x", message: "x" }),
      shouldIncludeWidgetActions: true,
    });
    const guidance = buildToolGuidance(registry);

    expect(guidance).toContain("STYLE IS A SEPARATE CHOICE");
    expect(guidance).toContain("Which visual style should the new draft use?");
    expect(guidance).toContain("Use the current brand kit");
    expect(guidance).toContain("Use the source page style");
    expect(guidance).toContain('theme: \"page\"');
    expect(guidance).toContain("Do not call applyTheme, updateDocumentSettings");
  });

  it("treats explicit source-style language in the request as the choice", () => {
    const registry = buildAgentActionRegistry({
      readWebPage: async () => ({ isOk: false, reason: "x", message: "x" }),
      shouldIncludeWidgetActions: true,
    });
    const guidance = buildToolGuidance(registry);

    expect(guidance).toMatch(/explicit source choice.{0,180}(?:source|page|blog|website).{0,100}(?:style|design)/is);
    expect(guidance).toContain('pass `theme: "page"`');
    expect(guidance).toContain('pass `theme: "page"` and do not ask a redundant style question');
  });

  it("treats explicit current-brand language as the choice", () => {
    const registry = buildAgentActionRegistry({
      readWebPage: async () => ({ isOk: false, reason: "x", message: "x" }),
      shouldIncludeWidgetActions: true,
    });
    const guidance = buildToolGuidance(registry);

    expect(guidance).toMatch(/explicit current-brand choice.{0,180}(?:current|active).{0,100}brand.{0,100}(?:style|design|kit)/is);
    expect(guidance).toContain("omit `theme` so the new drafts inherit the current style and do not ask a redundant style question");
  });

  it("keeps asking when both styles are available but the request is ambiguous", () => {
    const registry = buildAgentActionRegistry({
      readWebPage: async () => ({ isOk: false, reason: "x", message: "x" }),
      shouldIncludeWidgetActions: true,
    });
    const guidance = buildToolGuidance(registry);

    expect(guidance).toMatch(/only when neither style is explicitly chosen should you.{0,160}(?:askForClarification|ask the user)/is);
    expect(guidance).toContain("Which visual style should the new draft use?");
  });

  it("re-reads the same page exactly once before creating after a later source-style answer", () => {
    const registry = buildAgentActionRegistry({
      readWebPage: async () => ({ isOk: false, reason: "x", message: "x" }),
      shouldIncludeWidgetActions: true,
    });
    const guidance = buildToolGuidance(registry);
    const followUpStart = guidance.indexOf("FOLLOW-UP STYLE ANSWERS ARE A NEW REQUEST");
    const followUp = guidance.slice(followUpStart);
    const rereadIndex = followUp.indexOf("call readWebPage exactly once");
    const createIndex = followUp.indexOf("call createDraft exactly once");

    expect(followUpStart).toBeGreaterThanOrEqual(0);
    expect(followUp).toContain('answers "Use the source page style" in a later chat turn');
    expect(followUp).toContain("the exact URL argument used by the earlier readWebPage call");
    expect(rereadIndex).toBeGreaterThanOrEqual(0);
    expect(createIndex).toBeGreaterThan(rereadIndex);
    expect(followUp).toContain('freshly returned sections and `theme: "page"`');
    expect(followUp).toContain("do not read a second time");
    expect(followUp).toContain("do not call applyTheme, updateDocumentSettings");
  });

  it("forbids guessing a palette when native page styling is unavailable", () => {
    const registry = buildAgentActionRegistry({
      readWebPage: async () => ({ isOk: false, reason: "x", message: "x" }),
    });
    const guidance = buildToolGuidance(registry);

    expect(guidance).toContain("no `theme`");
    expect(guidance).toContain("do not offer or invent a source-page palette");
  });
});

describe("buildDocumentContext (layer c — per-request)", () => {
  it("embeds the outline and a selection placeholder", () => {
    const context = buildDocumentContext({ doc: sampleDoc });
    expect(context).toContain("## Current document");
    expect(context).toContain(generateDocumentOutline({ doc: sampleDoc }));
    expect(context).toContain("## Selection");
    expect(context).toContain("selected: none");
  });

  it("names the selected block with its type", () => {
    const context = buildDocumentContext({
      doc: sampleDoc,
      options: { selectedBlockId: "btn_t9u0" },
    });
    expect(context).toContain("selected: btn_t9u0 (button)");
  });

  /*
    The owner's second report: with a text block selected, "make the text
    green" turned EVERY paragraph green because the agent reached for the
    document-wide globals tool. Prompt steering is probabilistic and no test
    can make a model obey — what these two pin is that the instruction the
    model needs is actually in the bytes it receives, in the section it reads
    last, naming the block it must scope to. Deleting the steering silently is
    the regression this catches.
  */
  it("tells the model an unqualified request means the selected block, not globals", () => {
    const context = buildDocumentContext({
      doc: sampleDoc,
      options: { selectedBlockId: "btn_t9u0" },
    });
    expect(context).toContain("btn_t9u0 and nothing else");
    expect(context).toContain("not globals");
    expect(context).toContain('Widen to the whole document only when the user\'s words widen it');
  });

  it("tells the model an unqualified request has no implied target when nothing is selected", () => {
    const context = buildDocumentContext({ doc: sampleDoc });
    expect(context).toContain("Nothing is selected");
    expect(context).toContain("ask which block they mean");
    expect(context).not.toContain("and nothing else");
  });

  it("falls back to none for a selection id not in the document", () => {
    const context = buildDocumentContext({
      doc: sampleDoc,
      options: { selectedBlockId: "btn_gone" },
    });
    expect(context).toContain("selected: none");
  });

  it("passes outline options through", () => {
    const context = buildDocumentContext({ doc: sampleDoc, options: { depth: "sections" } });
    expect(context).toContain("sec_a1b2 section (3 children)");
    expect(context).not.toContain("btn_t9u0");
  });
});

describe("buildAgentSystemPrompt (layer composition)", () => {
  it("orders layers static-first for Gemini implicit caching: a, then b, then c", () => {
    const prompt = buildAgentSystemPrompt({ doc: sampleDoc, registry: emailActionRegistry });
    const staticIndex = prompt.indexOf("email editing copilot");
    const toolsIndex = prompt.indexOf("## Available tools");
    const documentIndex = prompt.indexOf("## Current document");
    expect(staticIndex).toBeGreaterThanOrEqual(0);
    expect(toolsIndex).toBeGreaterThan(staticIndex);
    expect(documentIndex).toBeGreaterThan(toolsIndex);
  });

  it("keeps the static prefix byte-identical across different documents", () => {
    const promptA = buildAgentSystemPrompt({ doc: sampleDoc, registry: emailActionRegistry });
    const promptB = buildAgentSystemPrompt({
      doc: sampleDoc,
      registry: emailActionRegistry,
      options: { selectedBlockId: "btn_t9u0", depth: "sections" },
    });
    const prefixLength = promptA.indexOf("## Current document");
    expect(promptB.slice(0, prefixLength)).toBe(promptA.slice(0, prefixLength));
  });

  it("is exactly the three layers joined with blank lines", () => {
    const prompt = buildAgentSystemPrompt({ doc: sampleDoc, registry: emailActionRegistry });
    expect(prompt).toBe(
      [
        SYSTEM_STATIC,
        buildToolGuidance(emailActionRegistry),
        buildDocumentContext({ doc: sampleDoc }),
      ].join("\n\n"),
    );
  });
});

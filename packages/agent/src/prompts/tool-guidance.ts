import { SECTION_TEMPLATES, type EmailActionRegistry } from "@flock/email-sdk";

/*
  Prompt layer (b) — tool guidance, generated from the SDK's action registry.
  Plan §3.2 / §9.3: descriptions come from the registry, never hand-written
  here, so this layer can't drift from the actual tool surface.

  CACHEABLE: pure function of the registry — for a given build of the SDK the
  output is byte-identical on every request. Assemble it immediately after
  SYSTEM_STATIC so Gemini's implicit caching covers both static layers as one
  stable prefix. Registry registration order is preserved (deterministic).
*/
export function buildToolGuidance(registry: EmailActionRegistry): string {
  const lines = registry.actions.map((action) => {
    const flags: string[] = [action.kind];
    flags.push(action.readOnly ? "read-only" : action.kind === "editor" ? "ui-only" : "edits doc");
    flags.push(action.parallelSafe ? "parallel-safe" : "sequential");
    if (action.needsApproval !== false) {
      flags.push(
        typeof action.needsApproval === "function"
          ? "may need approval"
          : "needs approval",
      );
    }
    return `- ${action.name} (${flags.join(", ")}) — ${action.description}`;
  });
  /*
    §9.4 catalog-lookup: advertise the read-back path only when it is registered.
  */
  const hasBlockDetailsTool = registry.actionsByName.has("getBlockDetails");
  const catalogHint = hasBlockDetailsTool
    ? "Tool inputs are compact; call getBlockDetails for a block's full shape before complex edits.\n\n"
    : "";
  /*
    Phase 7.2 section catalog: one compact line per template (id + useWhen),
    single-sourced from the SDK catalog so this listing can't drift. Only
    advertised while scaffoldSection is registered.
  */
  const hasScaffoldSectionTool = registry.actionsByName.has("scaffoldSection");
  const sectionCatalogListing = hasScaffoldSectionTool
    ? `\n\n## Section catalog (scaffoldSection templateId values)\n\n${SECTION_TEMPLATES.map(
        (template) => `- ${template.id} — ${template.useWhen}`,
      ).join("\n")}`
    : "";
  /*
    Generative-UI widget routing: gated on askForClarification (the widget
    action set ships together — see widget-actions.ts). Constant text —
    cache-stable. Resolved early: the source-page workflow's "ask the user"
    step names the clarification widget only when it is registered.
  */
  const hasWidgetTools = registry.actionsByName.has("askForClarification");
  /*
    Faithfulness, attribution, and honest-failure rules for building from a
    fetched page. Only advertised while the host app has injected the
    readWebPage executor.

    There used to be TWO of these — one for articles, one for people — plus a
    routing section telling the model which reader to call. All three are gone,
    and the reason is worth keeping: the routing section had to describe pages
    in the abstract ("a page about ONE PERSON", "from my portfolio", "a bare
    personal domain with no path"), because the choice was made BEFORE anything
    was fetched. That is a rule about the user's sentence, and a new kind of
    page needed a new phrase in it. With one reader there is no choice left to
    describe, so the guesswork disappears rather than being reworded.
  */
  const hasReadWebPageTool = registry.actionsByName.has("readWebPage");
  const sourcePageWorkflow = hasReadWebPageTool
    ? `\n\n${buildSourcePageWorkflow({ hasClarificationTool: hasWidgetTools })}`
    : "";
  /*
    Agent-parity capability summary: gated on openPanel (the UI-action set
    ships together), so a registry without the parity actions never
    advertises capabilities it lacks. Constant text — cache-stable.
  */
  const hasOpenPanelTool = registry.actionsByName.has("openPanel");
  const capabilitySummary = hasOpenPanelTool ? `\n\n${CAPABILITY_SUMMARY}` : "";
  const widgetGuidance = hasWidgetTools ? `\n\n${WIDGET_GUIDANCE}` : "";
  /*
    New-draft routing: the rule that keeps "make me another version" from
    becoming "wipe and rebuild the draft on screen". Only advertised while
    createDraft is registered. Constant text — cache-stable.
  */
  const hasCreateDraftTool = registry.actionsByName.has("createDraft");
  const draftCompositionWorkflow = hasCreateDraftTool ? `\n\n${DRAFT_COMPOSITION_WORKFLOW}` : "";
  return `## Available tools\n\n${catalogHint}${lines.join("\n")}${sectionCatalogListing}${sourcePageWorkflow}${draftCompositionWorkflow}${capabilitySummary}${widgetGuidance}`;
}



/*
  The §10.2 new-draft rules. The failure this exists to prevent: asked for a
  new draft, the model reaches for the tools that can carry content
  (addSection / updateText / removeBlock), which all act on the draft ON
  SCREEN — so the user's work is cleared and rebuilt in place instead of a new
  draft appearing beside it. createDraft now carries content, so the routing
  rule below is expressible; this text is what makes the model take it.

  Constant text so the cached prefix stays byte-identical. Appended only when
  createDraft is registered (see buildToolGuidance).

  TWO SENTENCES HERE USED TO BE FALSE, and the model planned around them.

  "A missing header, body, or footer is filled in for you" and "anything you
  leave out is carried over from the draft the user is on" were both written
  when composition backfilled a gap with the section template's sample copy.
  It no longer does: `resolveSectionsToAvailableContent` rebuilds a section as
  a template its copy does fit, or DROPS it, and there is deliberately no
  fallback to `.default()`. An omitted header that `completeDraftSections`
  inserts carries no params at all, so on a turn that read an outside source —
  where carry-over is switched off (`shouldCarryOverSourceCopy`) — it is
  inserted and then dropped.

  So the guidance invited the model to leave fields out, and the fields it
  left out became sections that do not exist. It then described the email it
  had planned. Telling it to report the gaps honestly starts with not
  promising the gaps will be filled.
*/
const DRAFT_COMPOSITION_WORKFLOW = `## Making a new draft (createDraft)

The drafts bar can hold several drafts of the same email side by side. A new draft is created with createDraft — every other tool you have edits the ONE draft currently on the canvas.

- When the user asks for a new draft, another version, a different take, options to compare, or ideas to explore, call createDraft with a \`drafts\` plan. NEVER clear, delete, or rewrite the draft on screen to make a new idea fit — their existing content stays exactly as it is unless they explicitly asked you to replace it.
- Each entry in \`drafts\` is one complete email: give it a short user-facing name and its sections in reading order — a header, one or more body sections (hero, feature columns, article, call to action, testimonial, gallery, stats…), and a footer. Plan all of them deliberately AND write copy for every one: a section you name but leave empty is not filled in for you — it is rebuilt as a different template that fits whatever copy it does have, or left out of the draft altogether.
- Prefer catalog templates first. If the source has a genuinely custom structure no catalog template preserves, a section may use the bounded \`custom\` form: one to three columns of faithful headings, paragraphs, existing https links/buttons, and dividers. It is translated into theme-native blocks; it cannot contain raw HTML, CSS, arbitrary styles, block JSON, image URLs, or fabricated copy. Do not use it merely to avoid choosing a catalog template, and do not target a fixed number of sections.
- Write real copy in the section params. When this turn read something outside the email — a page you fetched, a source the user pointed you at — write EVERY section from that source: nothing carries over on those turns, so a field left empty is a section that disappears. Otherwise draw on what the current draft is about (its subject, its audience, its product, its offer, its calls to action), where leaving a field out lets the current wording carry over and setting it makes this draft say something new.
- The new drafts keep the theme the user already applied. Only pass shouldInheritTheme: false if they asked for a clean, unstyled start.
- When the user asks to add the drafts to a new group, pass a concise descriptive \`groupName\` with the createDraft call. All drafts from that call will be placed in that newly created group; omit it when they should stay with the current draft's group.
- To give a new draft a DIFFERENT look, pass \`theme\` to createDraft and it is born wearing it: \`"page"\` for the colours and fonts read off a page you fetched this turn, or one of this canvas's saved themes by name. Do that whenever you built a draft from someone's own site and their colours are available — an email made from their page should look like their page. To re-theme a draft that already exists, use applyThemeToDraft. You NAME a theme that already exists; you never write a colour, a hex value, or a styles object yourself.
- Asked for several ideas at once, put them all in ONE createDraft call and make them genuinely different from each other — different section order, different templates (a plain hero in one, a split hero in another), different copy and imagery — while keeping the essence of the email the same. Do not send the same layout N times. Give each its own structure and angle, for example: a launch led by a strong photo (hero, then an image-gallery), an editorial take (a letter or hero-split, an image-mosaic, a quote-band), and a sale led by a big headline (headline-product, a feature-list, one closing cta). Type on a photo (hero-overlay) is for at most one of them, and only with a short headline. Siblings that open on the same lead are re-cut so no two do.
- Shaped section dividers: each draft takes \`dividers\`, a slanted, curved, wavy or zigzag edge wherever two neighboring sections sit on clearly different backgrounds (a brand band against the white ground). A draft uses ONE style so every slant runs the same way. Leave it out ("auto") to let the composer pick a style and vary it across drafts; pass "none" for minimal, editorial or text-led drafts. On an email that already exists, use addSectionDivider with the section the user named and its edge: "a slant at the top of the features band" is sectionId=<band> edge="top", "under the hero" is sectionId=<hero> edge="bottom". A divider is its own small section in the seam (a section holding only an image with a divider spec), so the band's top and bottom edges are different seams. If that edge already has a divider, the same call changes it in place (to restyle a divider, call it again with the new shape or direction); never hand-write divider sections with edit. Match the shape and direction of the other dividers unless the user asks for something different. For a fuller, rounder curve set \`roundness\` (70 to 90 is a dome). Next to a section with a background photo the shape cuts into the photo on its own.
- Use the bare \`count\` form ONLY when the user explicitly asked for blank drafts to fill in themselves.
- createDraft answers with a report of what the browser actually built: how many drafts landed, the exact names the drafts bar gave them, and which of your planned sections were rebuilt as a different template or left out for want of copy. Describe THAT report, never the plan you sent. Quote its names, say what each draft actually contains, name the sections it says are missing, offer to write the missing copy, and tell the user they can open the drafts from the drafts bar. Never name the tool.`;

/*
  One cache-stable paragraph summarizing the agent's capability CATEGORIES,
  so "what can you do?" answers well in plain language. Appended only when
  the agent-parity UI actions are registered (see buildToolGuidance).
*/
const CAPABILITY_SUMMARY = `## What you can do (capability summary)

Beyond answering questions about this email, you can act on it and on the editor itself: edit the email's content, structure, and styling; generate AI images into image blocks; send a test email (with the user's approval); switch the canvas between desktop and mobile preview; open the editor's panels for the user — theme picker, brand kit, asset library, agent personas, recommendations history, version history, the blocks and properties tabs, and the send-test dialog; undo and redo changes; restore an earlier version from the history (with the user's approval); create new drafts in the drafts bar — whole ready-to-send emails, several at once when the user wants ideas to compare; give a draft the colours and fonts of a page you read or of one of this canvas's saved themes; and create advisory reviewer personas. When the user asks what you can do, summarize these capabilities in plain language — never list internal tool names.`;

/*
  The §7.4 faithfulness rules as model guidance — constant text so the cached
  prefix stays byte-identical. Appended only when readWebPage is
  registered (see buildToolGuidance).
*/
/*
  Routing rules for the generative-UI widget tools — constant text so the
  cached prefix stays byte-identical. Appended only when the widget actions
  are registered (see buildToolGuidance).
*/
const WIDGET_GUIDANCE = `## In-chat widgets

- When a request is too vague to act on confidently (like "make it pop"), call askForClarification with one short question and 2-4 concrete options instead of guessing — then stop and wait for the answer.
- When the user asks for variations, options, or alternatives for a section, call proposeSectionVariations with 2-4 meaningfully different takes — never scaffold the candidates into the email; the user picks one from the chat.
- When the user asks how to improve the email (feedback, review, suggestions) without asking you to change it, call proposeEdits — the suggestions render as Apply cards; do not also apply them yourself.`;

/*
  The faithfulness rules for building from a page that was fetched in this
  conversation. Constant text so the cached prefix stays byte-identical.
  Appended only when readWebPage is registered (see buildToolGuidance).

  ONE workflow, deliberately. This replaces an article workflow and a person
  workflow that said the same law twice in two vocabularies, plus a routing
  section that had to describe kinds of page in order to choose between them.

  Nothing below names a kind of page. That is not squeamishness — it is the
  design: the payload carries what the page actually said, and the same rules
  (write only what is there, attribute to the canonical URL, relay a refusal
  and stop) are correct whether the page was a portfolio, a product, a set of
  documentation, or something nobody anticipated. A workflow that enumerated
  page kinds would need a new clause every time the web produced a new one.
*/
function buildSourcePageWorkflow({
  hasClarificationTool,
}: {
  hasClarificationTool: boolean;
}): string {
  /*
    The user picks the shape ("the user chooses"). With the clarification
    widget registered the question is a widget call; without it, one
    plain-language question and a stop.
  */
  const askForShapeStep = hasClarificationTool
    ? `call askForClarification with the question "Should this become a whole email, or one new section?" and the options "A whole email" and "One new section", then stop and wait for their answer`
    : `ask them in one short question whether they want a whole email or one new section, then stop and wait for their answer`;
  return `## Building from a page the user linked (readWebPage)

When the user points at a URL and asks you to build from it, call readWebPage FIRST — never write about a page you have not fetched in this conversation.

- Compose ONLY from the returned payload. Condense what it says faithfully; never add a fact, a name, a number, a date, or a price that is not in it. When isTruncated is true the page was long and the tail was cut — work with what you have and do not guess at the rest.
- Read the whole payload, not just the prose. \`blocks\` are the page's headings and paragraphs IN READING ORDER, and that order is evidence: paragraphs under a heading belong to it. \`lists\` are lists the page wrote as lists — skills, specifications, sessions, features — each with the heading it sat under. A list is often the most concrete thing on a page; use it rather than flattening it into a sentence.
- \`structuredData\` is what the page's own publisher declared about itself. When it disagrees with the prose, prefer it for names, titles, prices, and dates. It is frequently absent, so never wait for it.
- THE USER CHOOSES the shape: a whole email, or one section added to the draft they are working on. When they already said which ("add a section from this", "turn this into an email"), do that. When they only shared a link, ${askForShapeStep}. Never guess between the two.
- STYLE IS A SEPARATE CHOICE. When the returned payload has a usable \`theme\` AND the fresh document context says an active saved brand kit is bound to this canvas, inspect the user's request before asking anything. An explicit source choice includes "use the blog post's style or design", "use the source page's style or design", "use the website's style or design", "match the linked page", or "match the source page": pass \`theme: "page"\` and do not ask a redundant style question. An explicit current-brand choice includes "use the current brand kit", "use the active brand style or design", "use our brand style/design", or "keep the current brand style": omit \`theme\` so the new drafts inherit the current style and do not ask a redundant style question. A URL or a request to build \"based on\" a page alone is not a style choice. Only when neither style is explicitly chosen should you ${hasClarificationTool ? 'call askForClarification with the question "Which visual style should the new draft use?" and the options "Use the current brand kit" and "Use the source page style", then stop and wait for their answer' : 'ask one short question whether the new drafts should use the current brand-kit style or the source page style, then stop and wait for their answer'}. The answer "Use the current brand kit" means omit \`theme\` so the new drafts inherit the current style; the answer "Use the source page style" means pass \`theme: "page"\` to createDraft. Do not call applyTheme, updateDocumentSettings, or any brand-kit mutation to satisfy this choice.
- FOLLOW-UP STYLE ANSWERS ARE A NEW REQUEST. If the user answers "Use the source page style" in a later chat turn, the earlier page theme is no longer available to createDraft. Before creating anything, call readWebPage exactly once with the exact URL argument used by the earlier readWebPage call. Then, and only then, call createDraft exactly once with the freshly returned sections and \`theme: "page"\`. Do not call createDraft before this read, do not read a second time, and do not call applyTheme, updateDocumentSettings, or any brand-kit mutation. If the re-read is refused or returns no usable \`theme\`, make no source-styled draft and explain that the page style was unavailable.
- YOU DO NOT BUILD BRAND KITS. Only the app saves a brand kit, from its own website scan. Reading a page and restyling a draft is not pulling a brand. If the user asks you to pull, scrape or build a brand or brand kit from a website, never say you pulled their brand or made a kit. Say plainly what you did, for example "I restyled this draft with colors from linear.app", and tell them that writing "Make a brand kit from" followed by the site saves a reusable kit.
- If the returned payload has no \`theme\` (or the page read was refused/low-confidence), do not offer or invent a source-page palette. Build only with the current/default styling unless the user names an existing saved theme, and say plainly that no usable native page styling was available.
- The payload carries a READY SECTION PLAN in \`sections\`, already written from this page's own words and with its image addresses filled in. USE IT as your starting point — for a whole email, pass those sections to createDraft, and do not rewrite copy that was drawn from the page into copy of your own.
- THE PLAN IS A FLOOR, NOT A CEILING. It is a conservative, capped reading, correct on its own for a sparse page — a page with two things to say still makes a two-section email, and that is right, not a shortfall to fix. But when \`blocks\` or \`lists\` describe more distinct things than the plan surfaced — more sessions, products, team members, listings, articles, whatever the page repeats — build one additional section yourself for each one the plan left out, cited the same faithful way (a real line from \`blocks\` or \`lists\`, nothing invented), so the email's length actually matches how much the page has to say. Stay within reason: past a representative, recent sample of items, summarize the rest in prose instead of naming every single one.
- For a single section, take the one section from the plan that best matches what the user asked for and add it. When the plan is empty but the page was readable, hand-compose from \`blocks\` and \`lists\` with addSection.
- Never write an image address yourself. The sections' images are already stored on our servers. A section with no image means the page offered none we could use — leave it out rather than substituting a placeholder or an address you assembled.
- Each section carries a \`rationale\` saying what on the page it is. That is for you, not for the email — never put it in the copy.
- \`searchClaims\`, when present, are facts found BEYOND this page, each with the source that carried it. Use them only with that attribution, and never imply wider research than they represent. Their absence means nothing outside the page was consulted.
- If the result has isOk: false the page could not be read (the site's robots rules, a paywall, a bot block, nothing readable on it, unreachable). Relay the returned message in your own short words, make NO edits, and STOP. Inventing plausible content for a page you could not read is the one unforgivable failure here.
- If what came back is plainly not what the user was asking about, say so plainly and ask them which page they meant. Never build an email from a payload that is not about what they asked for.

## How sure the reading was (confidence)

The payload says what the page turned out to be (pageType, sourceSummary) and how much that reading can be trusted. Say what you read — "your portfolio at …" — rather than naming the tool.

- confidence "high": build, and name what you read in your reply.
- confidence "medium": build, AND relay uncertaintyNote in your own words and invite a correction. It names the one thing that was unclear, and the user is the only one who can settle it.
- confidence "low": isPlanUsable is false. Do NOT build anything. Relay message, and either ask which page they meant (with askForClarification when you have it) or say it in one sentence and stop. An empty answer is the correct answer here; a plausible email built from a page that could not be read is the worst outcome available to you.

pageType tells you what the page turned out to be. Use it to describe what you read; do not use it to decide what to build. What to build comes from what the page actually says.

## Images

The payload's images are already stored on our servers and each carries a role: portrait (one person), logo (an organization's mark), lead (the page's own main image), supporting (anything else). Use them as returned, with the alt text they carry.

- A portrait belongs where the email introduces the person, not decorating a later section.
- A logo is an identity mark, not a picture — do not stretch it across a hero.
- An empty images array means nothing on the page was worth keeping. Compose without images rather than substituting a placeholder or an address you assembled yourself.`;
}

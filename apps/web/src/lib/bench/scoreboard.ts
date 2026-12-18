import { getMarkupStaticInstructions, MARKUP_SKILLS, MARKUP_STATIC_INSTRUCTIONS } from "@/app/api/chat/markup-variant";
import { generateDocumentOutline } from "@flock/agent";
import { getShouldTeachComponents, renderToHTML } from "@flock/email-sdk";
import { buildMarkupLevel2Context, toMarkup, toMarkupLevel2, type MarkupLevel } from "@flock/markup";
import {
  buildInstancesDocument,
  buildRepeatedDocument,
  RELABEL_SCRIPT_INSTANCES,
  RELABEL_SCRIPT_REPEATED,
} from "./component-fixture";
import { buildConversationRequests } from "./conversation-fixture";
import { countScriptedToolSetChanges } from "./markup-model-metrics";
import { buildModelConversations } from "./markup-model-turns";
import { countTokens } from "./count-tokens";
import { buildBenchBrands, buildBenchDocuments, getStarbucksHeroLaunch } from "./fixtures";
import { breakDownMarkupTokens, MARKUP_CATEGORIES, type MarkupBreakdown } from "./markup-breakdown";
import {
  buildAllMarkupToolDeclarations,
  buildAllRegistryDeclarations,
  getCoreToolNames,
  getSkillToolNames,
  pickActiveDeclarations,
  serializeToolDeclarations,
} from "./tool-declarations";
import { getMarkupActiveToolNames } from "@/app/api/chat/markup-variant";

/*
  The token scoreboard: deterministic, offline numbers for what the markup
  chat copilot sends the model. See apps/web/bench/README.md.

  Every number is a token count under countTokens (an o200k_base stand-in for
  Gemini's tokenizer), so lower is better everywhere except
  stablePrefixShare, which is a fraction where higher is better.
*/

export interface DocumentTokens {
  json: number;
  markup: number;
  outline: number;
  html: number;
}

export interface ConversationRequestScore {
  request: number;
  inputTokens: number;
  systemTokens: number;
  toolTokens: number;
  messageTokens: number;
  activeToolCount: number;
  /*
    Tokens of the prefix this request shares byte for byte with the
    previous one. Null for the first request.
  */
  stablePrefixTokens: number | null;
  stablePrefixShare: number | null;
  /*
    The same shared prefix with tool declarations ahead of the system text,
    the order Gemini's implicit cache was measured to use (see
    serializeRequestToolsFirst). Null for the first request.
  */
  stablePrefixTokensToolsFirst: number | null;
}

export interface Scoreboard {
  schemaVersion: 1;
  tokenizer: string;
  staticInstructionTokens: number;
  toolDeclarationTokens: {
    core: number;
    bySkill: Record<string, number>;
    worstCase: number;
  };
  /*
    One repair round (a tool call failed validation and the model is asked to
    call that tool again): system prompt plus the tools declared. Before, every
    registry tool was declared; now only the failed one, so the worst case is
    the largest single tool.
  */
  repairRound: {
    beforeInputTokens: number;
    afterWorstCaseInputTokens: number;
    afterWorstCaseTool: string;
    afterEditToolInputTokens: number;
  };
  documentTokens: {
    perDocument: Array<{ name: string } & DocumentTokens>;
    mean: DocumentTokens;
  };
  markupBreakdown: {
    mean: MarkupBreakdown;
  };
  brandBlockTokens: {
    perKit: Record<string, number>;
    mean: number;
  };
  conversation: {
    requests: ConversationRequestScore[];
    cumulativeInputTokens: number;
    /*
      Input tokens across the conversation that are NOT a byte-identical
      prefix of the request before them: what a provider prefix cache could
      never serve. The first request counts in full. Lower is better. This
      is the ratcheted cache metric: unlike the share, it cannot be improved
      by padding the prefix or worsened by shrinking it.
    */
    cumulativeUncachedInputTokens: number;
    /*
      The same count with tools ahead of the system text, as Gemini caches
      it: a request whose active tools differ from the one before shares
      almost nothing with it.
    */
    cumulativeUncachedInputTokensToolsFirst: number;
    meanStablePrefixShare: number;
  };
  /*
    Turns of the real-model bench's scripted conversations (26 turns over
    four conversations, regex routing, user messages only) whose declared
    tool set differs from the turn before. Gemini's implicit cache serves
    nothing when the tool set changes, so lower is better.
  */
  scriptedToolSetChanges: number;
  /*
    The same measurements at markup level 2 (FLOCK_MARKUP_LEVEL=2, see
    packages/markup/src/level2): the static instructions with the level 2
    grammar and property sheet, every fixture document in the level 2
    view, and the six-request conversation with the model writing level 2
    scripts. Tool declarations are identical at both levels.
  */
  level2: {
    staticInstructionTokens: number;
    documentTokens: {
      perDocument: Array<{ name: string; markup: number }>;
      meanMarkup: number;
    };
    markupBreakdown: {
      mean: MarkupBreakdown;
    };
    conversation: ConversationScore;
  };
  /*
    Component instances (see component-fixture.ts). The component grammar
    is auto-included only for a document that already uses components or
    repeats a section worth converting (getShouldTeachComponents):
    `autoIncluded` counts how many bench documents get it (the rest are sent
    exactly what they were before) and the static instructions an
    auto-included request carries, both budgeted. Then one heavily repeated
    email written out in full and as components with instances, and the
    edit script for one request against each (informational).
  */
  componentInstances: {
    autoIncluded: { benchDocuments: number; totalBenchDocuments: number; repeatedFixture: boolean };
    staticInstructionTokens: { level1: number; level2: number };
    document: {
      level1: { repeated: number; instances: number };
      level2: { repeated: number; instances: number };
    };
    relabelScript: {
      level1: { repeated: number; instances: number };
      level2: { repeated: number; instances: number };
    };
  };
}

type ConversationScore = Scoreboard["conversation"];

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function roundTokens(value: number): number {
  return Math.round(value);
}

function roundShare(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function getCommonPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let index = 0;
  while (index < limit && a.charCodeAt(index) === b.charCodeAt(index)) index += 1;
  return index;
}

/*
  One request as the provider receives it, in the order the prefix is
  compared: system text, then tool declarations, then messages.
*/
function serializeRequest({
  system,
  toolsJson,
  messages,
}: {
  system: string;
  toolsJson: string;
  messages: readonly unknown[];
}): string {
  return [system, toolsJson, ...messages.map((message) => JSON.stringify(message))].join("\n");
}

/*
  The order Gemini's implicit cache actually compares, measured on
  gemini-3.5-flash-lite on 2026-12-15: the same request twice was served
  6,057 tokens from cache, and the same request with one tool declaration
  appended at the END of the tool list was served none. So declarations
  come before the system text in the cached prefix, and any change in the
  active tool set invalidates the whole cache. serializeRequest above keeps
  the old system-first order so its budget stays comparable.
*/
function serializeRequestToolsFirst({
  system,
  toolsJson,
  messages,
}: {
  system: string;
  toolsJson: string;
  messages: readonly unknown[];
}): string {
  return [toolsJson, system, ...messages.map((message) => JSON.stringify(message))].join("\n");
}

function countSharedPrefixTokens(previous: string | null, text: string): number | null {
  return previous === null ? null : countTokens(text.slice(0, getCommonPrefixLength(previous, text)));
}

function scoreDocuments(htmlByName: ReadonlyMap<string, string>) {
  const perDocument = buildBenchDocuments().map(({ name, doc }) => {
    const markup = toMarkup(doc);
    return {
      name,
      json: countTokens(JSON.stringify(doc)),
      markup: countTokens(markup),
      outline: countTokens(generateDocumentOutline({ doc })),
      html: countTokens(htmlByName.get(name) ?? ""),
    };
  });
  return perDocument;
}

async function renderAllHtml(): Promise<Map<string, string>> {
  const entries = await Promise.all(
    buildBenchDocuments().map(async ({ name, doc }) => [name, await renderToHTML(doc)] as const),
  );
  return new Map(entries);
}

function renderMarkup(doc: Parameters<typeof toMarkup>[0], level: MarkupLevel): string {
  return level === 2 ? toMarkupLevel2(doc).markup : toMarkup(doc);
}

function scoreMarkupBreakdown(level: MarkupLevel = 1): MarkupBreakdown {
  const breakdowns = buildBenchDocuments().map(({ doc }) => breakDownMarkupTokens(renderMarkup(doc, level)));
  const meanBreakdown = {} as MarkupBreakdown;
  for (const category of MARKUP_CATEGORIES) {
    meanBreakdown[category] = roundTokens(mean(breakdowns.map((breakdown) => breakdown[category])));
  }
  return meanBreakdown;
}

function scoreConversation(markupLevel: MarkupLevel = 1): ConversationScore {
  const { doc } = getStarbucksHeroLaunch();
  const allDeclarations = buildAllMarkupToolDeclarations(doc);
  const serialized: string[] = [];
  const serializedToolsFirst: string[] = [];
  const requests = buildConversationRequests({ markupLevel }).map((request, index): ConversationRequestScore => {
    const toolsJson = serializeToolDeclarations(pickActiveDeclarations(allDeclarations, request.activeToolNames));
    const text = serializeRequest({ system: request.system, toolsJson, messages: request.messages });
    serialized.push(text);
    const textToolsFirst = serializeRequestToolsFirst({ system: request.system, toolsJson, messages: request.messages });
    serializedToolsFirst.push(textToolsFirst);
    const inputTokens = countTokens(text);
    const previous = index === 0 ? null : serialized[index - 1]!;
    const stablePrefixTokens =
      previous === null ? null : countTokens(text.slice(0, getCommonPrefixLength(previous, text)));
    return {
      request: index + 1,
      inputTokens,
      systemTokens: countTokens(request.system),
      toolTokens: countTokens(toolsJson),
      messageTokens: countTokens(request.messages.map((message) => JSON.stringify(message)).join("\n")),
      activeToolCount: request.activeToolNames.length,
      stablePrefixTokens,
      stablePrefixShare: stablePrefixTokens === null ? null : roundShare(stablePrefixTokens / inputTokens),
      stablePrefixTokensToolsFirst: countSharedPrefixTokens(index === 0 ? null : serializedToolsFirst[index - 1]!, textToolsFirst),
    };
  });
  const shares = requests.flatMap((request) => (request.stablePrefixShare === null ? [] : [request.stablePrefixShare]));
  return {
    requests,
    cumulativeInputTokens: requests.reduce((sum, request) => sum + request.inputTokens, 0),
    cumulativeUncachedInputTokens: requests.reduce(
      (sum, request) => sum + request.inputTokens - (request.stablePrefixTokens ?? 0),
      0,
    ),
    cumulativeUncachedInputTokensToolsFirst: requests.reduce(
      (sum, request) => sum + request.inputTokens - (request.stablePrefixTokensToolsFirst ?? 0),
      0,
    ),
    meanStablePrefixShare: roundShare(mean(shares)),
  };
}

function scoreLevel2(): Scoreboard["level2"] {
  const perDocument = buildBenchDocuments().map(({ name, doc }) => ({
    name,
    markup: countTokens(toMarkupLevel2(doc).markup),
  }));
  return {
    staticInstructionTokens: countTokens(getMarkupStaticInstructions(2)),
    documentTokens: { perDocument, meanMarkup: roundTokens(mean(perDocument.map((entry) => entry.markup))) },
    markupBreakdown: { mean: scoreMarkupBreakdown(2) },
    conversation: scoreConversation(2),
  };
}

/*
  A level 1 script with every stored id it names swapped for its level 2
  alias, which is what a model reading the level 2 view writes.
*/
function toLevel2Script({ script, doc }: { script: string; doc: Parameters<typeof toMarkup>[0] }): string {
  const { aliasById } = buildMarkupLevel2Context(doc).aliases;
  return script.replace(/\b[a-z]{3}_[a-z0-9]{4}\b/g, (id) => aliasById.get(id) ?? id);
}

function scoreComponentInstances(): Scoreboard["componentInstances"] {
  const repeated = buildRepeatedDocument();
  const instances = buildInstancesDocument();
  const benchDocuments = buildBenchDocuments();
  return {
    autoIncluded: {
      benchDocuments: benchDocuments.filter(({ doc }) => getShouldTeachComponents(doc)).length,
      totalBenchDocuments: benchDocuments.length,
      repeatedFixture: getShouldTeachComponents(repeated),
    },
    staticInstructionTokens: {
      level1: countTokens(getMarkupStaticInstructions(1, { shouldTeachComponents: getShouldTeachComponents(repeated) })),
      level2: countTokens(getMarkupStaticInstructions(2, { shouldTeachComponents: getShouldTeachComponents(repeated) })),
    },
    document: {
      level1: { repeated: countTokens(toMarkup(repeated)), instances: countTokens(toMarkup(instances)) },
      level2: {
        repeated: countTokens(toMarkupLevel2(repeated).markup),
        instances: countTokens(toMarkupLevel2(instances).markup),
      },
    },
    relabelScript: {
      level1: { repeated: countTokens(RELABEL_SCRIPT_REPEATED), instances: countTokens(RELABEL_SCRIPT_INSTANCES) },
      level2: {
        repeated: countTokens(toLevel2Script({ script: RELABEL_SCRIPT_REPEATED, doc: repeated })),
        instances: countTokens(toLevel2Script({ script: RELABEL_SCRIPT_INSTANCES, doc: instances })),
      },
    },
  };
}

export async function computeScoreboard(): Promise<Scoreboard> {
  const { doc: toolDoc } = getStarbucksHeroLaunch();
  const allDeclarations = buildAllMarkupToolDeclarations(toolDoc);
  const countDeclarations = (names: readonly string[]): number =>
    countTokens(serializeToolDeclarations(pickActiveDeclarations(allDeclarations, names)));

  const bySkill: Record<string, number> = {};
  for (const skill of MARKUP_SKILLS) bySkill[skill.name] = countDeclarations(getSkillToolNames(skill.name));

  const systemTokens = countTokens(MARKUP_STATIC_INSTRUCTIONS);
  const registryTokens = countTokens(serializeToolDeclarations(buildAllRegistryDeclarations()));
  const perToolTokens = allDeclarations.map((declaration) => ({
    name: declaration.name,
    tokens: countTokens(serializeToolDeclarations([declaration])),
  }));
  const worstTool = perToolTokens.reduce((worst, entry) => (entry.tokens > worst.tokens ? entry : worst));
  const editTool = perToolTokens.find((entry) => entry.name === "edit");

  const perDocument = scoreDocuments(await renderAllHtml());
  const documentMean: DocumentTokens = {
    json: roundTokens(mean(perDocument.map((entry) => entry.json))),
    markup: roundTokens(mean(perDocument.map((entry) => entry.markup))),
    outline: roundTokens(mean(perDocument.map((entry) => entry.outline))),
    html: roundTokens(mean(perDocument.map((entry) => entry.html))),
  };

  const brands = buildBenchBrands();
  const perKit = Object.fromEntries(brands.map((brand) => [brand.slug, countTokens(brand.brandBlock)]));

  return {
    schemaVersion: 1,
    tokenizer: "o200k_base (stand-in for Gemini's tokenizer)",
    staticInstructionTokens: countTokens(MARKUP_STATIC_INSTRUCTIONS),
    toolDeclarationTokens: {
      core: countDeclarations(getCoreToolNames()),
      bySkill,
      worstCase: countDeclarations(getMarkupActiveToolNames(MARKUP_SKILLS.map((skill) => skill.name))),
    },
    repairRound: {
      beforeInputTokens: systemTokens + registryTokens,
      afterWorstCaseInputTokens: systemTokens + worstTool.tokens,
      afterWorstCaseTool: worstTool.name,
      afterEditToolInputTokens: systemTokens + (editTool?.tokens ?? 0),
    },
    documentTokens: { perDocument, mean: documentMean },
    markupBreakdown: { mean: scoreMarkupBreakdown() },
    brandBlockTokens: { perKit, mean: roundTokens(mean(Object.values(perKit))) },
    conversation: scoreConversation(),
    scriptedToolSetChanges: countScriptedToolSetChanges(buildModelConversations()),
    level2: scoreLevel2(),
    componentInstances: scoreComponentInstances(),
  };
}

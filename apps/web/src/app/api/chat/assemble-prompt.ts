import type { BlockId, EmailDocument } from "@flock/email-sdk";
import type { ModelMessage } from "ai";
import {
  buildMarkupLoadedSkillsContext,
  getMarkupActiveToolNames,
  MARKUP_STATIC_INSTRUCTIONS,
  withMarkupDocumentView,
} from "./markup-variant";
import { buildSystemContext } from "./system-context";

/*
  The pure half of the markup variant's prompt assembly, lifted out of
  pipeline.ts so it can run with no network, model or Convex.

  Everything impure (fetching the brand kit, saved sections and the HTML
  import report, routing skills, converting UI messages to model messages)
  happens in the pipeline BEFORE this call and arrives here as plain values.
  What is left is string and array composition, which is what the token
  scoreboard (lib/bench) measures and what its ratchet tests guard.

  The order of the result is the caching contract: the static system text
  first, the conversation next, the per-request document context LAST.
*/

export interface AssembleMarkupPromptInput {
  /*
    The conversation already converted for the model (history plus the new
    user turn), before the document context is appended.
  */
  convertedMessages: readonly ModelMessage[];
  doc: EmailDocument;
  selectedBlockId?: BlockId;
  /*
    The brand block from resolveBrandContext, or null when no kit is bound.
  */
  brandContextBlock: string | null;
  savedSectionsContext: string | null;
  htmlImportContextLine: string | null;
  /*
    Skills the router picked for this request.
  */
  routedSkillNames: readonly string[];
  /*
    Skills loaded by loadSkill calls already in the history.
  */
  toolLoadedSkillNames: readonly string[];
}

export interface AssembledMarkupPrompt {
  system: string;
  messages: ModelMessage[];
  /*
    The tools active on the first step: core tools plus every loaded or
    routed skill's tools. The pipeline widens this live as loadSkill runs.
  */
  activeToolNames: string[];
  /*
    The fresh last-user-message text, returned even when it is not appended.
  */
  documentContext: string;
}

export function assembleMarkupPrompt({
  convertedMessages,
  doc,
  selectedBlockId,
  brandContextBlock,
  savedSectionsContext,
  htmlImportContextLine,
  routedSkillNames,
  toolLoadedSkillNames,
}: AssembleMarkupPromptInput): AssembledMarkupPrompt {
  const { documentContext: baseDocumentContext } = buildSystemContext({
    doc,
    selectedBlockId,
    brandContextLine: brandContextBlock,
    savedSectionsContext,
    htmlImportContextLine,
  });
  const documentContext = `${withMarkupDocumentView({ documentContext: baseDocumentContext, doc })}\n\n${buildMarkupLoadedSkillsContext({ routedSkillNames, toolLoadedSkillNames })}`;

  /*
    Approval collection only runs when the FINAL message is a tool message;
    appending the context after it would silently skip approved executions.
    An approval resubmission only completes already-approved calls, so it
    needs no fresh document context.
  */
  const hasTrailingToolMessage = convertedMessages.at(-1)?.role === "tool";
  const messages: ModelMessage[] = hasTrailingToolMessage
    ? [...convertedMessages]
    : [...convertedMessages, { role: "user", content: documentContext }];

  return {
    system: MARKUP_STATIC_INSTRUCTIONS,
    messages,
    activeToolNames: getMarkupActiveToolNames(new Set([...toolLoadedSkillNames, ...routedSkillNames])),
    documentContext,
  };
}

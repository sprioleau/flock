import "server-only";
import { ConvexError } from "convex/values";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { MAX_BRAND_NOTES_LENGTH } from "@/lib/brand-kit";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { buildPreviewUrl } from "./preview-link";
import { errorResult, type RegisterTools } from "./tool-kit";
import { buildEditorUrl, loadOwnedDraft } from "./tools";

/*
  Session tools: what makes Flock feel finished in a terminal agent.

  open_live_view hands the agent the link to the live editor (and the signed
  browser preview) so the person can watch edits land beside the chat.

  get_brand_notes and save_brand_notes read and write the free-text notes on a
  brand kit (voice rules, banned words, offer rules). The notes reach every
  later draft and review through the brand context, and over MCP they are
  also shown in list_brands and in the create_email_drafts result.
*/

/*
  ---------------------------------------------------------------------------
  open_live_view
  ---------------------------------------------------------------------------
*/

export interface LiveView {
  emailId: string;
  emailName: string;
  documentId: string;
  draftName: string;
  editorUrl: string;
  previewUrl: string | null;
}

async function listOwnedCanvases(caller: McpCaller) {
  return caller.convex.query(api.canvases.listMyCanvases, {});
}

async function firstDraftOf(caller: McpCaller, canvasId: Id<"canvases">) {
  const drafts = await caller.convex.query(api.documents.listDocumentsByCanvas, { canvasId });
  return drafts[0] ?? null;
}

/*
  Pick the draft to show. A documentId must be one of the caller's drafts, an
  emailId one of the caller's emails (its first draft), and with neither the
  caller's most recently updated email. Someone else's id reads as "not found".
*/
export async function resolveLiveView({
  caller,
  origin,
  emailId,
  documentId,
}: {
  caller: McpCaller;
  origin: string;
  emailId: string | undefined;
  documentId: string | undefined;
}): Promise<LiveView> {
  const canvases = await listOwnedCanvases(caller);
  let canvasId: string;
  let canvasTitle: string;
  let draft: { documentId: string; name: string };

  if (documentId !== undefined) {
    const owned = await loadOwnedDraft(caller, documentId);
    if (emailId !== undefined && emailId !== owned.canvasId) {
      throw new McpToolError(`Draft ${documentId} is not part of email ${emailId}.`, {
        code: "INVALID_INPUT",
        next: "Pass only one of them, or call list_emails to match them up.",
      });
    }
    canvasId = owned.canvasId;
    canvasTitle = canvases.find((canvas) => canvas.canvasId === owned.canvasId)?.title ?? "Untitled email";
    draft = { documentId: owned.documentId, name: owned.name };
  } else {
    const canvas =
      emailId === undefined
        ? [...canvases].sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0]
        : canvases.find((entry) => entry.canvasId === emailId);
    if (canvas === undefined) {
      throw emailId === undefined
        ? new McpToolError("You have no emails yet, so there is nothing to open.", {
            code: "NOT_FOUND",
            next: "Call create_email_drafts first, then open_live_view.",
          })
        : new McpToolError(`No email with id ${emailId}.`, {
            code: "NOT_FOUND",
            next: "Call list_emails for your email ids.",
          });
    }
    const first = await firstDraftOf(caller, canvas.canvasId);
    if (first === null) {
      throw new McpToolError(`The email "${canvas.title}" has no drafts yet.`, {
        code: "NOT_FOUND",
        next: "Call create_email_drafts to make a draft, then open_live_view.",
      });
    }
    canvasId = canvas.canvasId;
    canvasTitle = canvas.title;
    draft = { documentId: first._id, name: first.name };
  }

  return {
    emailId: canvasId,
    emailName: canvasTitle,
    documentId: draft.documentId,
    draftName: draft.name,
    editorUrl: buildEditorUrl({ origin, documentId: draft.documentId }),
    previewUrl: buildPreviewUrl({ origin, documentId: draft.documentId, userId: caller.userId }),
  };
}

export function describeLiveView(view: LiveView): string {
  const lines = [
    `Live editor for "${view.emailName}" (draft "${view.draftName}"): ${view.editorUrl}`,
    "The editor updates live as tools change the draft, so open it beside this chat.",
    "If your host has a built-in browser, open the link there. Otherwise offer to open it for the person: `open <url>` on macOS, `xdg-open <url>` on Linux or `start <url>` on Windows.",
  ];
  if (view.previewUrl !== null) {
    lines.push(`Read-only preview that works without signing in (valid for 7 days): ${view.previewUrl}`);
  }
  return lines.join("\n");
}

export const openLiveViewOutputSchema = z.object({
  summary: z.string(),
  emailId: z.string(),
  emailName: z.string(),
  documentId: z.string(),
  draftName: z.string(),
  editorUrl: z.string(),
  previewUrl: z.string().nullable(),
});

/*
  ---------------------------------------------------------------------------
  Brand notes
  ---------------------------------------------------------------------------
*/

export interface BrandNotes {
  brandKitId: string;
  brandName: string;
  notes: string;
}

/*
  The kit is read with getBrandKitById, which answers null for a kit the
  caller does not own, so someone else's id reads as "not found".
*/
export async function readBrandNotes(caller: McpCaller, brandKitId: string): Promise<BrandNotes> {
  const kit = await caller.convex
    .query(api.brandKits.getBrandKitById, { sessionId: caller.sessionId, kitId: brandKitId as Id<"brandKits"> })
    .catch(() => null);
  if (kit === null) {
    throw new McpToolError(`No brand kit with id ${brandKitId}.`, {
      code: "NOT_FOUND",
      next: "Call list_brands for your brand kit ids.",
    });
  }
  return { brandKitId: kit.kitId, brandName: kit.name, notes: kit.notes ?? "" };
}

export async function saveBrandNotes({
  caller,
  brandKitId,
  notes,
  mode,
}: {
  caller: McpCaller;
  brandKitId: string;
  notes: string;
  mode: "replace" | "append";
}): Promise<BrandNotes & { previousNotes: string }> {
  const before = await readBrandNotes(caller, brandKitId);
  try {
    const saved = await caller.convex.mutation(api.brandKits.updateBrandKitNotes, {
      sessionId: caller.sessionId,
      kitId: brandKitId as Id<"brandKits">,
      notes,
      mode,
    });
    return { ...before, notes: saved, previousNotes: before.notes };
  } catch (error) {
    if (error instanceof ConvexError && typeof error.data === "string") {
      throw new McpToolError(error.data, {
        code: "INVALID_INPUT",
        next: "Shorten the notes, or call save_brand_notes with mode replace to rewrite them more tightly.",
      });
    }
    throw error;
  }
}

function describeNotes(notes: string): string {
  return notes.length === 0 ? "(no notes saved)" : notes;
}

export const brandNotesOutputSchema = z.object({
  summary: z.string(),
  brandKitId: z.string(),
  brandName: z.string(),
  notes: z.string(),
  characterCount: z.number().int(),
  maxCharacters: z.number().int(),
});

/*
  ---------------------------------------------------------------------------
  Registration
  ---------------------------------------------------------------------------
*/

export const registerSessionTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "open_live_view",
    {
      title: "Open the live editor",
      description:
        "Get the link to the live Flock editor for a draft, plus a read-only preview link that works in any browser. The editor updates live as tools change the draft, so have the person open it beside the chat. Give a documentId for one draft, an emailId for that email's first draft, or nothing for your most recently updated email. Read-only.",
      inputSchema: z.object({
        emailId: z.string().optional().describe("The email (canvas id). Opens its first draft."),
        documentId: z.string().optional().describe("One draft's id."),
      }),
      outputSchema: openLiveViewOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ emailId, documentId }) => {
      try {
        const view = await resolveLiveView({ caller, origin, emailId, documentId });
        const text = describeLiveView(view);
        return {
          content: [{ type: "text", text }],
          structuredContent: { summary: text, ...view },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_brand_notes",
    {
      title: "Read brand notes",
      description:
        "Read the free-text notes saved on a brand kit: voice rules, banned words and offer rules. Read them before writing copy for the brand and keep every draft inside them. Get the brandKitId from list_brands.",
      inputSchema: z.object({ brandKitId: z.string().min(1).describe("A brand kit id from list_brands.") }),
      outputSchema: brandNotesOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ brandKitId }) => {
      try {
        const result = await readBrandNotes(caller, brandKitId);
        const summary = `Notes for ${result.brandName}:\n${describeNotes(result.notes)}`;
        return {
          content: [{ type: "text", text: summary }],
          structuredContent: { summary, ...result, characterCount: result.notes.length, maxCharacters: MAX_BRAND_NOTES_LENGTH },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "save_brand_notes",
    {
      title: "Save brand notes",
      description: `Save free-text notes on a brand kit (at most ${MAX_BRAND_NOTES_LENGTH} characters in all): voice, banned words, offer rules. They apply to every future draft and review for that brand. Use mode "append" to add a rule and keep the rest, or "replace" to rewrite everything (an empty string clears them; the previous notes come back in previousNotes). Returns the saved notes.`,
      inputSchema: z.object({
        brandKitId: z.string().min(1).describe("A brand kit id from list_brands."),
        notes: z.string().max(MAX_BRAND_NOTES_LENGTH).describe("The notes to save. Short rules, one per line, work best."),
        mode: z.enum(["replace", "append"]).describe('"append" adds after the existing notes; "replace" overwrites them.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ brandKitId, notes, mode }) => {
      try {
        const result = await saveBrandNotes({ caller, brandKitId, notes, mode });
        const summary = `Saved notes for ${result.brandName} (${mode}, ${result.notes.length} of ${MAX_BRAND_NOTES_LENGTH} characters):\n${describeNotes(result.notes)}`;
        return {
          content: [{ type: "text", text: summary }],
          structuredContent: {
            summary,
            brandKitId: result.brandKitId,
            brandName: result.brandName,
            notes: result.notes,
            previousNotes: result.previousNotes,
            characterCount: result.notes.length,
            maxCharacters: MAX_BRAND_NOTES_LENGTH,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};

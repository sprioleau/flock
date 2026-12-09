import "server-only";
import { McpServer, type CallToolResult, type ServerContext } from "@modelcontextprotocol/server";
import { createDraftInputSchema, emailActionRegistry, SECTION_TEMPLATES } from "@flock/email-sdk";
import { z } from "zod";
import type { McpCaller } from "./caller";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./config";
import {
  createDrafts,
  editDraft,
  getDraftOutline,
  McpToolError,
  previewDraft,
  readWebPage,
  scrapeBrand,
  sendTestEmail,
  type DraftPreview,
} from "./tools";

/*
  The MCP face of Flock: one McpServer per request (the 2026-07-28 spec is
  stateless, and createMcpHandler asks for a fresh instance each time), built
  around the caller the route already verified.

  Seven task-level tools rather than one per registry action. The registry
  has about 30 actions; an agent does better with a handful of tools shaped
  like the job (scrape a brand, draft an email, look at it, change it, send
  it), each of which runs registry actions inside.
*/

const INSTRUCTIONS = [
  "Flock designs marketing emails on a canvas that a person can also open and edit.",
  "Typical flow: scrape_brand on the company's site, read_web_page on the page the email is about,",
  "then create_email_drafts with 1 to 3 genuinely different drafts, using the page's real copy.",
  "Every draft result includes a screenshot; show it to the person and offer the editor link.",
  "To change a draft, call get_email_outline for block ids, then edit_email. send_test_email sends only to the signed-in person.",
].join(" ");

const CONTENT_ACTIONS = emailActionRegistry.actions.filter((action) => action.kind === "content");
const CONTENT_ACTION_NAMES = CONTENT_ACTIONS.map((action) => action.name);

const editActionSchema = z
  .looseObject({
    name: z
      .string()
      .describe(`Which edit. One of: ${CONTENT_ACTION_NAMES.join(", ")}.`),
  })
  .describe(
    "One edit, with its inputs as sibling fields, e.g. { \"name\": \"updateText\", \"blockId\": \"txt_ab12\", \"text\": {…} }. Field names and shapes follow the action; errors explain what to fix.",
  );

/*
  The section catalog an MCP client composes from. The in-app agent gets this
  in its system prompt; an MCP client has only tool descriptions and results,
  so the ids go in create_email_drafts' description and the exact params come
  from list_section_templates.
*/
function describeSectionTemplates(): string {
  return SECTION_TEMPLATES.map((template) => `- ${template.id}: ${template.useWhen}`).join("\n");
}

function listSectionTemplates(): string {
  return JSON.stringify(
    SECTION_TEMPLATES.map((template) => ({
      templateId: template.id,
      useWhen: template.useWhen,
      params: z.toJSONSchema(template.paramsSchema, { io: "input", unrepresentable: "any" }),
    })),
  );
}

/*
  The exact input schema of one edit. All of them together run to about 300k
  characters of JSON Schema (rich text and block trees are deep), far too
  much to inline in edit_email; the client asks for the one it needs.
*/
function readEditSchema(name: string): string | null {
  const action = CONTENT_ACTIONS.find((candidate) => candidate.name === name);
  if (action === undefined) {
    return null;
  }
  return JSON.stringify(z.toJSONSchema(action.agentInputSchema, { io: "input", unrepresentable: "any" }));
}

function describeContentActions(): string {
  return CONTENT_ACTIONS.map((action) => `- ${action.name}: ${action.description.split(". ")[0]}.`).join("\n");
}

function screenshotBlocks(preview: DraftPreview): CallToolResult["content"] {
  return [
    {
      type: "text",
      text: `Draft "${preview.name}" (id ${preview.documentId}). Open it in Flock: ${preview.editorUrl}${
        preview.screenshot.isTruncated ? "\nThe screenshot shows the top of a long email." : ""
      }`,
    },
    {
      type: "image",
      data: preview.screenshot.base64,
      mimeType: preview.screenshot.mimeType,
    },
  ];
}

function errorResult(error: unknown): CallToolResult {
  const message =
    error instanceof McpToolError
      ? error.message
      : "Flock hit an unexpected error running that tool. Try again, or open Flock to continue by hand.";
  if (!(error instanceof McpToolError)) {
    console.error("[mcp] tool failed", error);
  }
  return { isError: true, content: [{ type: "text", text: message }] };
}

/*
  Report progress when the client asked for it (it sent a progress token).
  Long steps (a brand scrape takes up to two minutes) stay visibly alive.
*/
function createProgressReporter(ctx: ServerContext): (message: string) => Promise<void> {
  const progressToken = ctx.mcpReq._meta?.progressToken;
  let progress = 0;
  return async (message: string) => {
    if (progressToken === undefined) {
      return;
    }
    progress += 1;
    await ctx.mcpReq
      .notify({ method: "notifications/progress", params: { progressToken, progress, message } })
      .catch(() => undefined);
  };
}

export function buildFlockMcpServer({ caller, origin }: { caller: McpCaller; origin: string }): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION, title: "Flock" },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    "scrape_brand",
    {
      title: "Scrape a brand",
      description:
        "Read a company's website and save its brand (colors, fonts, logo, voice, homepage images) as a Flock brand kit. Reuses the brand you already have for that site unless shouldRefresh is true. Takes up to two minutes. Returns the brand kit id to pass to create_email_drafts.",
      inputSchema: z.object({
        url: z.string().min(1).describe("The company's website, e.g. patagonia.com."),
        shouldRefresh: z.boolean().optional().describe("Scrape again even if this site's brand is saved."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ url, shouldRefresh }, ctx) => {
      try {
        const brand = await scrapeBrand({
          caller,
          url,
          shouldRefresh: shouldRefresh === true,
          onProgress: createProgressReporter(ctx),
        });
        return {
          content: [
            {
              type: "text",
              text: `${brand.isReused ? "Using your saved brand" : "Saved a new brand kit"} (brandKitId ${brand.kitId}).\n${brand.summary}`,
            },
          ],
          /*
            Clients that show structuredContent show it INSTEAD of the text
            (Claude Code does), so everything the text says is here too.
          */
          structuredContent: {
            brandKitId: brand.kitId,
            name: brand.name,
            isReused: brand.isReused,
            summary: brand.summary,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "read_web_page",
    {
      title: "Read a web page",
      description:
        "Read one public web page and return what is actually on it: title, prose in reading order, lists and lead image. Use its real copy when composing drafts; never invent facts the page does not state.",
      inputSchema: z.object({ url: z.string().min(1).describe("The page to read.") }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url }) => {
      try {
        return { content: [{ type: "text", text: await readWebPage({ url }) }] };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  const draftsSchema = createDraftInputSchema.shape.drafts.unwrap();
  server.registerTool(
    "create_email_drafts",
    {
      title: "Create email drafts",
      description: [
        "Create a new Flock email with 1 to 5 drafts, each composed from section templates and your copy, styled with the brand kit. For options, make drafts genuinely different (layout, section order, angle). Returns a screenshot of every draft and a link to open each in the Flock editor.",
        "Call list_section_templates first for each template's exact params; params that do not match are refused with the reason.",
        "Section templates:",
        describeSectionTemplates(),
      ].join("\n"),
      inputSchema: z.object({
        emailName: z.string().min(1).max(80).describe("Name for the email, e.g. \"Spring launch\"."),
        brandKitId: z.string().optional().describe("From scrape_brand. Omit for Flock's default look."),
        drafts: draftsSchema,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ emailName, brandKitId, drafts }, ctx) => {
      try {
        const created = await createDrafts({
          caller,
          origin,
          emailName,
          brandKitId: brandKitId ?? null,
          drafts,
          onProgress: createProgressReporter(ctx),
        });
        const content: CallToolResult["content"] = [
          {
            type: "text",
            text: `Created ${created.drafts.length} draft${created.drafts.length === 1 ? "" : "s"} in "${emailName}".${
              created.notes.length > 0 ? `\n${created.notes.join("\n")}` : ""
            }`,
          },
          ...created.drafts.flatMap(screenshotBlocks),
        ];
        return {
          content,
          structuredContent: {
            canvasId: created.canvasId,
            notes: created.notes,
            drafts: created.drafts.map((draft) => ({
              documentId: draft.documentId,
              name: draft.name,
              editorUrl: draft.editorUrl,
            })),
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "list_section_templates",
    {
      title: "List section templates",
      description:
        "Every section template create_email_drafts can use, with when to use it and the JSON Schema of its params (headline, body, features, stats, links and so on).",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => ({ content: [{ type: "text", text: listSectionTemplates() }] }),
  );

  server.registerTool(
    "preview_email",
    {
      title: "Preview an email",
      description: "Render a draft and return a screenshot, at desktop (default) or mobile width.",
      inputSchema: z.object({
        documentId: z.string().min(1).describe("The draft id."),
        width: z.enum(["desktop", "mobile"]).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ documentId, width }) => {
      try {
        const preview = await previewDraft({ caller, origin, documentId, width: width ?? "desktop" });
        return { content: screenshotBlocks(preview) };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_email_outline",
    {
      title: "Get an email's outline",
      description:
        "The draft's structure as an outline: every block with its id, type and a short text excerpt. Use the ids with edit_email.",
      inputSchema: z.object({ documentId: z.string().min(1) }),
      annotations: { readOnlyHint: true },
    },
    async ({ documentId }) => {
      try {
        const outline = await getDraftOutline({ caller, origin, documentId });
        return {
          content: [
            {
              type: "text",
              text: `Draft "${outline.name}" (${outline.editorUrl})\n\n${outline.outline}`,
            },
          ],
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "edit_email",
    {
      title: "Edit an email",
      description: [
        "Apply edits to a draft, in order, as one undoable step in Flock's history. Stops at the first edit that fails and says why. Returns a fresh screenshot.",
        "Call get_edit_schema for an edit's exact fields before using it the first time.",
        "Available edits:",
        describeContentActions(),
      ].join("\n"),
      inputSchema: z.object({
        documentId: z.string().min(1),
        edits: z.array(editActionSchema).min(1).max(20),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ documentId, edits }) => {
      try {
        const outcome = await editDraft({ caller, origin, documentId, actions: edits });
        const summary =
          outcome.failure === null
            ? `Applied ${outcome.appliedCount} edit${outcome.appliedCount === 1 ? "" : "s"}.`
            : `Applied ${outcome.appliedCount} edit${outcome.appliedCount === 1 ? "" : "s"}, then edit ${
                outcome.failure.index + 1
              } (${outcome.failure.action}) failed:\n${outcome.failure.messages.join("\n")}`;
        return {
          ...(outcome.failure === null ? {} : { isError: outcome.appliedCount === 0 }),
          content: [{ type: "text", text: summary }, ...screenshotBlocks(outcome.preview)],
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_edit_schema",
    {
      title: "Get an edit's schema",
      description: `The exact JSON Schema of one edit_email edit. Edits: ${CONTENT_ACTION_NAMES.join(", ")}.`,
      inputSchema: z.object({ name: z.string().min(1).describe("The edit's name, e.g. updateText.") }),
      annotations: { readOnlyHint: true },
    },
    async ({ name }) => {
      const schema = readEditSchema(name);
      return schema === null
        ? {
            isError: true,
            content: [{ type: "text", text: `No edit named "${name}". Edits: ${CONTENT_ACTION_NAMES.join(", ")}.` }],
          }
        : { content: [{ type: "text", text: schema }] };
    },
  );

  server.registerTool(
    "send_test_email",
    {
      title: "Send a test email",
      description:
        "Send the draft as a test email to the signed-in person's own address (the only recipient allowed).",
      inputSchema: z.object({
        documentId: z.string().min(1),
        subject: z.string().max(200).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ documentId, subject }) => {
      try {
        const to = await sendTestEmail({ caller, documentId, subject: subject ?? null });
        return { content: [{ type: "text", text: `Sent a test email to ${to}.` }] };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  return server;
}

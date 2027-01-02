import "server-only";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { createDraftInputSchema, emailActionRegistry, SECTION_TEMPLATES } from "@flock/email-sdk";
import { z } from "zod";
import { IMAGE_ASPECT_RATIOS, IMAGE_GENERATION_CREDIT_COST } from "@/app/api/generate-image/constants";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { applyImage, generateImages, setImageHeadline, uploadImage } from "./images";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./config";
import {
  createProgress,
  errorResult,
  IDEMPOTENCY_KEY_DESCRIPTION,
  idempotencyKeySchema,
  screenshotBlocks,
  withIdempotency,
  withPreviewLinks,
  type RegisterTools,
} from "./tool-kit";

import {
  createDrafts,
  editDraft,
  getDraftOutline,
  previewDraft,
  readWebPage,
  scrapeBrand,
  sendTestEmail,
} from "./tools";
import { registerBrandTools } from "./tools-brands";
import { registerFlowTools } from "./tools-flows";
import { registerImportTools } from "./tools-import";
import { registerCommentTools } from "./tools-comments";
import { registerVersionTools } from "./tools-versions";
import { registerLibraryTools } from "./tools-library";
import { registerReviewTools } from "./tools-review";
import { registerStudioTools } from "./tools-studio";
import { registerFlockPrompts } from "./prompts";
import { registerSessionTools } from "./tools-session";
import { registerComponentTools } from "./tools-components";
import { registerSliceTools } from "./tools-slices";
import { registerAnimateTools } from "./tools-animate";
import { registerGraphicTools } from "./tools-graphics";
import { registerLayerTools } from "./tools-layers";
import { registerStyleTools } from "./tools-style";

/*
  Tool areas that live in their own modules (./tools-<area>.ts). Each
  exports a RegisterTools function; add it here to serve its tools.
*/
const TOOL_AREAS: RegisterTools[] = [registerLibraryTools, registerBrandTools, registerStudioTools, registerFlowTools, registerImportTools, registerCommentTools, registerVersionTools, registerReviewTools, registerSessionTools, registerStyleTools, registerComponentTools, registerSliceTools, registerAnimateTools, registerGraphicTools, registerLayerTools, registerFlockPrompts];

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
  "If the client cannot display images (for example a terminal), give the person the previewUrl and, on a Mac, offer to run `open <url>`.",
  "At the start of a Flock session, call open_live_view after the first draft exists and offer to open it beside the chat.",
  "Before writing copy for a brand, call get_brand_notes and follow its voice, banned words and offer rules; save_brand_notes keeps new rules for every future draft.",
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

function listSectionTemplates() {
  return SECTION_TEMPLATES.map((template) => ({
    templateId: template.id,
    useWhen: template.useWhen,
    params: z.toJSONSchema(template.paramsSchema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>,
  }));
}

export const listSectionTemplatesOutputSchema = z.object({
  summary: z.string(),
  templates: z.array(z.object({ templateId: z.string(), useWhen: z.string(), params: z.record(z.string(), z.unknown()) })),
});

export const emailOutlineOutputSchema = z.object({
  summary: z.string(),
  documentId: z.string(),
  name: z.string(),
  editorUrl: z.string(),
  outline: z.string(),
});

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

export function buildFlockMcpServer({ caller, origin }: { caller: McpCaller; origin: string }): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION, title: "Flock" },
    {
      instructions: INSTRUCTIONS,
      /*
        The tool and prompt lists only change with a deploy, so there is
        nothing to notify about. The SDK advertises `listChanged: true` by
        default, and a client that sees it opens a `subscriptions/listen`
        stream, which holds a serverless function until it times out.
      */
      capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
    },
  );
  withPreviewLinks(server, { origin, userId: caller.userId });

  server.registerTool(
    "scrape_brand",
    {
      title: "Scrape a brand",
      description:
        "Read a company's website and save its brand (colors, fonts, logo, voice, homepage images) as a Flock brand kit. Reuses the brand you already have for that site unless shouldRefresh is true. Takes up to two minutes. Returns the brand kit id to pass to create_email_drafts.",
      inputSchema: z.object({
        url: z.string().min(1).describe("The company's website, e.g. patagonia.com."),
        shouldRefresh: z.boolean().optional().describe("Scrape again even if this site's brand is saved."),
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ url, shouldRefresh, idempotencyKey }, ctx) =>
      withIdempotency({
        caller,
        tool: "scrape_brand",
        key: idempotencyKey,
        run: async () => {
          try {
            const brand = await scrapeBrand({
              caller,
              url,
              shouldRefresh: shouldRefresh === true,
              progress: createProgress(ctx, 5),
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
      }),
  );

  server.registerTool(
    "read_web_page",
    {
      title: "Read a web page",
      description:
        "Read one public web page and return what is actually on it: title, prose in reading order, lists and lead image (never a logo; the page's logo comes separately as logos). Use its real copy when composing drafts; never invent facts the page does not state.",
      inputSchema: z.object({ url: z.string().min(1).describe("The page to read.") }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url }, ctx) => {
      try {
        return { content: [{ type: "text", text: await readWebPage({ url, progress: createProgress(ctx, 1) }) }] };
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
        "Compose like a designer: vary the lead across drafts (hero, hero-arch, hero-collage, hero-inset, hero-split, headline-product; hero-type with no strong photo; hero-corner or hero-overlay only with a real photo (imageSrc) and a headline under about 40 characters), with a short eyebrow; prefer picture-led sections (image-trio, image-rows, circle-list, quote-portrait; steps or link-index when photos are few) and four or more body sections; never repeat a layout; use one call-to-action verb, with the same label wherever it goes to the same place; keep one ground or one or two bands (quote-band, stats); write in the brand notes' voice and never invent a fact. When the brand has style docs (get_brand_style_docs), follow its email-design.md for section choice, order and photo treatment. Flock applies these too: a plain hero is re-cut to suit its photo and copy, sibling drafts get different leads and bodies, a draft on a neutral ground gets one brand-color band, a closing cta repeats the lead's action as a button, and a content section's button with another verb to another place becomes a text link.",
        "Section templates:",
        describeSectionTemplates(),
      ].join("\n"),
      inputSchema: z.object({
        emailName: z.string().min(1).max(80).describe("Name for the email, e.g. \"Spring launch\"."),
        brandKitId: z.string().optional().describe("From scrape_brand. Omit for Flock's default look."),
        drafts: draftsSchema,
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ emailName, brandKitId, drafts, idempotencyKey }, ctx) =>
      withIdempotency({
        caller,
        tool: "create_email_drafts",
        key: idempotencyKey,
        run: async () => {
          try {
            const created = await createDrafts({
              caller,
              origin,
              emailName,
              brandKitId: brandKitId ?? null,
              drafts,
              progress: createProgress(ctx),
            });
            const content: CallToolResult["content"] = [
              {
                type: "text",
                text: `Created ${created.drafts.length} draft${created.drafts.length === 1 ? "" : "s"} in "${emailName}" (email id ${created.canvasId}).${
                  created.notes.length > 0 ? `\n${created.notes.join("\n")}` : ""
                }`,
              },
              ...created.drafts.flatMap(screenshotBlocks),
            ];
            return {
              content,
              structuredContent: {
                emailId: created.canvasId,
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
      }),
  );

  server.registerTool(
    "list_section_templates",
    {
      title: "List section templates",
      description:
        "Every section template create_email_drafts can use, with when to use it and the JSON Schema of its params (headline, body, features, stats, links and so on).",
      inputSchema: z.object({}),
      outputSchema: listSectionTemplatesOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      const templates = listSectionTemplates();
      return {
        content: [{ type: "text", text: JSON.stringify(templates) }],
        structuredContent: { summary: `${templates.length} section templates.`, templates },
      };
    },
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
    async ({ documentId, width }, ctx) => {
      try {
        const preview = await previewDraft({ caller, origin, documentId, width: width ?? "desktop", progress: createProgress(ctx, 1) });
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
      outputSchema: emailOutlineOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ documentId }) => {
      try {
        const outline = await getDraftOutline({ caller, origin, documentId });
        const text = `Draft "${outline.name}" (${outline.editorUrl})\n\n${outline.outline}`;
        return {
          content: [{ type: "text", text }],
          structuredContent: {
            summary: text,
            documentId: outline.documentId,
            name: outline.name,
            editorUrl: outline.editorUrl,
            outline: outline.outline,
          },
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
    async ({ documentId, edits }, ctx) => {
      try {
        const outcome = await editDraft({ caller, origin, documentId, actions: edits, progress: createProgress(ctx) });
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
        ? errorResult(
            new McpToolError(`No edit named "${name}". Edits: ${CONTENT_ACTION_NAMES.join(", ")}.`, {
              code: "NOT_FOUND",
              next: "Pick one of the listed edit names and call get_edit_schema again.",
            }),
          )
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
    async ({ documentId, subject }, ctx) => {
      try {
        const to = await sendTestEmail({ caller, documentId, subject: subject ?? null, progress: createProgress(ctx, 1) });
        return { content: [{ type: "text", text: `Sent a test email to ${to}.` }] };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "generate_images",
    {
      title: "Generate images",
      description: [
        `Generate 1 to 3 images with Flock's image model (the one the editor's image panel uses). Costs ${IMAGE_GENERATION_CREDIT_COST} credits per image.`,
        "Nothing is saved: you get candidates to show the person, and only the one they pick is kept, with apply_image. Candidates expire after 30 minutes.",
        "Name an image block (documentId and blockId) to preview each candidate inside the email; that block's current photo is used as a reference unless shouldUseBlockImage is false.",
        "Without reference images the brand's image-style.md shapes the image, led by the Directions line of its \"## Image Build\" section (from analyze_campaigns).",
        "The model draws no lettering: when the brand sets headlines into its hero art, ask for the area the headline will use to be left clean, then call set_image_headline.",
        "To use an image the person made with their own tools instead, call upload_image.",
      ].join(" "),
      inputSchema: z.object({
        prompt: z.string().min(1).max(1000).describe("What the image shows. Describe the scene; the model adds no text."),
        count: z.number().int().min(1).max(3).optional().describe("How many options. Default 1."),
        aspectRatio: z.enum(IMAGE_ASPECT_RATIOS).optional().describe("Default 2:1, an email hero."),
        referenceImageUrls: z
          .array(z.string().url())
          .max(4)
          .optional()
          .describe("https images whose subject to keep, e.g. a product photo from the content studio."),
        documentId: z.string().optional().describe("The draft, for its brand and for in-email previews."),
        blockId: z.string().optional().describe("An image block to preview candidates in. Needs documentId."),
        shouldUseBlockImage: z.boolean().optional().describe("Use the block's current photo as a reference. Default true."),
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) =>
      withIdempotency({
        caller,
        tool: "generate_images",
        key: args.idempotencyKey,
        run: async () => {
          try {
            const result = await generateImages({
              caller,
              prompt: args.prompt,
              count: args.count ?? 1,
              aspectRatio: args.aspectRatio ?? null,
              referenceImageUrls: args.referenceImageUrls ?? [],
              documentId: args.documentId ?? null,
              blockId: args.blockId ?? null,
              shouldUseBlockImage: args.shouldUseBlockImage !== false,
              progress: createProgress(ctx),
            });
            const summary = [
              `Generated ${result.candidates.length} candidate${result.candidates.length === 1 ? "" : "s"} (${result.creditsCharged} credits${result.usedReference ? ", from the reference image" : ""}). None is saved yet.`,
              result.failedCount > 0 ? `${result.failedCount} more failed.` : null,
              `Show them to the person, then call apply_image with the chosen candidateId${args.blockId === undefined ? " and the image block to put it in" : ""}.`,
            ]
              .filter((line) => line !== null)
              .join(" ");
            return {
              content: [
                { type: "text", text: summary },
                ...result.candidates.flatMap((candidate, index): CallToolResult["content"] => [
                  { type: "text", text: `Option ${index + 1}: candidateId ${candidate.candidateId}. Alt: ${candidate.alt}` },
                  { type: "image", data: candidate.preview.base64, mimeType: candidate.preview.mimeType },
                ]),
              ],
              structuredContent: {
                summary,
                candidates: result.candidates.map((candidate) => ({ candidateId: candidate.candidateId, alt: candidate.alt })),
                failedCount: result.failedCount,
                creditsCharged: result.creditsCharged,
                expiresInMinutes: result.expiresInMinutes,
              },
            };
          } catch (error) {
            return errorResult(error);
          }
        },
      }),
  );

  server.registerTool(
    "apply_image",
    {
      title: "Apply an image",
      description:
        "Put the image the person picked into an image block. A candidateId from generate_images is saved to their content studio now (the only time it is stored); an imageUrl already in their content studio is used as is (call list_images to find content studio URLs to pass as imageUrl). Returns a fresh screenshot.",
      inputSchema: z.object({
        documentId: z.string().min(1),
        blockId: z.string().min(1).describe("An image block id from get_email_outline."),
        candidateId: z.string().optional(),
        imageUrl: z.string().url().optional(),
        alt: z.string().max(300).optional().describe("Alt text. Defaults to the candidate's."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args, ctx) => {
      try {
        const applied = await applyImage({
          caller,
          origin,
          documentId: args.documentId,
          blockId: args.blockId,
          candidateId: args.candidateId ?? null,
          imageUrl: args.imageUrl ?? null,
          alt: args.alt ?? null,
          progress: createProgress(ctx, 3),
        });
        const text = `Saved to the content studio and set on ${args.blockId}: ${applied.url}`;
        return {
          content: [{ type: "text", text }, ...screenshotBlocks(applied.preview)],
          structuredContent: { summary: text, url: applied.url, editorUrl: applied.preview.editorUrl },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "set_image_headline",
    {
      title: "Set a headline into an image",
      description: [
        "Set a headline into the picture of an image block, the way brands bake a hero's headline into its art (image-style.md's Image Build says when and where a brand does).",
        "Make the art first with generate_images, asking for the area the type will use to be left clean, and apply_image it to the block. The type is set in the brand's web font when the email loads one (or the fontFamily named, read from Google Fonts), otherwise in a clean sans, sized to fit its area, dark or light against the art.",
        "The alt text becomes the words set in the picture. Call again on the same block to change the words: it re-renders from the clean art, never on top of the old type. apply_image with another picture drops the headline.",
      ].join(" "),
      inputSchema: z.object({
        documentId: z.string().min(1),
        blockId: z.string().min(1).describe("An image block id from get_email_outline, holding the art."),
        headline: z.string().min(1).max(80).describe("The headline, set large. Keep it short: two to six words."),
        eyebrow: z.string().min(1).max(60).optional().describe("A short line above the headline, e.g. a product name."),
        subline: z.string().min(1).max(80).optional().describe("A short line below the headline."),
        side: z.enum(["left", "center", "right"]).optional().describe("Where the type sits across the picture; the art should leave that area clean. Default left."),
        vertical: z.enum(["top", "middle", "bottom"]).optional().describe("Where the type sits up and down. Default middle."),
        textColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("Type color as #rrggbb. Default: dark or light, whichever reads on the art."),
        fontFamily: z.string().min(1).max(60).optional().describe("Font family to set the type in. Default: the email's first brand web font."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const result = await setImageHeadline({
          caller,
          origin,
          documentId: args.documentId,
          blockId: args.blockId,
          headline: args.headline,
          eyebrow: args.eyebrow ?? null,
          subline: args.subline ?? null,
          side: args.side ?? "left",
          vertical: args.vertical ?? "middle",
          textColor: args.textColor ?? null,
          fontFamily: args.fontFamily ?? null,
          progress: createProgress(ctx),
        });
        const text = [
          `Set "${result.alt}" into the picture on ${args.blockId} (${result.isBrandFont ? `in ${result.fontFamily}` : "in the fallback sans: no brand font could be read"}). Alt text is now the headline.`,
          `Saved to the content studio: ${result.url}`,
        ].join(" ");
        return {
          content: [{ type: "text", text }, ...screenshotBlocks(result.preview)],
          structuredContent: { summary: text, url: result.url, alt: result.alt, fontFamily: result.fontFamily, editorUrl: result.preview.editorUrl },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "upload_image",
    {
      title: "Upload an image",
      description:
        "Save an image the person made with their own tools to their Flock content studio, from a public https URL or base64 (PNG, JPEG, WebP or GIF, up to 8 MB). Pass documentId and blockId to also put it in an image block.",
      inputSchema: z.object({
        url: z.string().url().optional().describe("A public https image URL."),
        base64: z.string().optional().describe("Image bytes as base64, for an image with no URL."),
        mimeType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]).optional(),
        name: z.string().max(80).optional().describe("Name shown in the content studio."),
        alt: z.string().max(300).optional(),
        documentId: z.string().optional(),
        blockId: z.string().optional(),
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) =>
      withIdempotency({
        caller,
        tool: "upload_image",
        key: args.idempotencyKey,
        run: async () => {
          try {
            const uploaded = await uploadImage({
              caller,
              origin,
              url: args.url ?? null,
              base64: args.base64 ?? null,
              mimeType: args.mimeType ?? null,
              name: args.name ?? null,
              alt: args.alt ?? null,
              documentId: args.documentId ?? null,
              blockId: args.blockId ?? null,
              progress: createProgress(ctx, args.blockId === undefined ? 2 : 4),
            });
            const text =
              uploaded.preview === null
                ? `Saved to the content studio: ${uploaded.url}`
                : `Saved to the content studio and set on ${args.blockId}: ${uploaded.url}`;
            return {
              content: [{ type: "text", text }, ...(uploaded.preview === null ? [] : screenshotBlocks(uploaded.preview))],
              structuredContent: { summary: text, url: uploaded.url },
            };
          } catch (error) {
            return errorResult(error);
          }
        },
      }),
  );

  for (const registerTools of TOOL_AREAS) {
    registerTools({ server, caller, origin });
  }

  return server;
}

import "server-only";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { ConvexError } from "convex/values";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { MAX_EMAIL_DESIGN_DOC_LENGTH } from "@/lib/brand-kit";
import { MAX_IMAGE_STYLE_DOC_LENGTH } from "@/lib/brand-kit-extraction/assemble-image-style-doc";
import { digestCampaigns, type CampaignSetDigest } from "@/lib/campaign-style/campaign-digest";
import {
  collectCampaignImageSources,
  readCampaignImageTraits,
  type CampaignImageSource,
  type MeasuredCampaignImage,
} from "@/lib/image-traits/read-campaign-image-traits";
import { summarizeImageTraits, type ImageBuildSummary } from "@/lib/image-traits/summarize-image-traits";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { errorResult, screenshotBlocks, type RegisterTools } from "./tool-kit";
import { buildEditorUrl, loadOwnedDraft, previewDoc, type DraftPreview } from "./tools";

/*
  Style tools: teach a brand's style from campaigns it already sent.

  The loop an agent runs:
  1. import_email each past campaign into ONE email (pass the first import's
     emailId to the rest), so the person sees them side by side on the canvas.
  2. analyze_campaigns on that email: a measured digest of what recurs across
     them (openings, section kinds and order, photo shapes, buttons, type,
     length), how the images are built (measured from their pixels, summed
     up as an "## Image Build" section) and a screenshot of each, for what
     only the eye can judge.
  3. get_brand_style_docs, fold the patterns into email-design.md and
     image-style.md, and save_brand_style_docs.
  4. create_email_drafts for the new campaign: the saved docs reach every
     later draft, review, image generation and the in-app chat agent.
*/

const MIN_CAMPAIGNS = 2;
const MAX_CAMPAIGNS = 12;

/*
  ---------------------------------------------------------------------------
  analyze_campaigns
  ---------------------------------------------------------------------------
*/

export interface CampaignAnalysis {
  digest: CampaignSetDigest;
  previews: DraftPreview[];
  documentIds: string[];
  imageTraits: MeasuredCampaignImage[];
  imageBuild: ImageBuildSummary | null;
}

export type CampaignImageTraitReader = (args: { sources: readonly CampaignImageSource[] }) => Promise<MeasuredCampaignImage[]>;

async function resolveCampaignDraftIds({
  caller,
  emailId,
  documentIds,
}: {
  caller: McpCaller;
  emailId: string | undefined;
  documentIds: string[] | undefined;
}): Promise<string[]> {
  if ((emailId === undefined) === (documentIds === undefined)) {
    throw new McpToolError("Pass exactly one of emailId or documentIds.", {
      code: "INVALID_INPUT",
      next: "Pass the emailId that holds the imported campaigns, or list their draft ids.",
    });
  }
  if (documentIds !== undefined) {
    return [...new Set(documentIds)];
  }
  const canvases = await caller.convex.query(api.canvases.listMyCanvases, {});
  if (!canvases.some((canvas) => canvas.canvasId === emailId)) {
    throw new McpToolError(`No email with id ${emailId}.`, { code: "NOT_FOUND", next: "Call list_emails for your email ids." });
  }
  const drafts = await caller.convex.query(api.documents.listDocumentsByCanvas, { canvasId: emailId as Id<"canvases"> });
  return drafts.map((draft) => draft._id);
}

export async function analyzeCampaigns({
  caller,
  origin,
  emailId,
  documentIds,
  includeScreenshots,
  includeImageTraits,
  readImageTraits = readCampaignImageTraits,
}: {
  caller: McpCaller;
  origin: string;
  emailId: string | undefined;
  documentIds: string[] | undefined;
  includeScreenshots: boolean;
  includeImageTraits: boolean;
  readImageTraits?: CampaignImageTraitReader;
}): Promise<CampaignAnalysis> {
  const ids = await resolveCampaignDraftIds({ caller, emailId, documentIds });
  if (ids.length < MIN_CAMPAIGNS) {
    throw new McpToolError(`Learning a style takes at least ${MIN_CAMPAIGNS} campaigns and this has ${ids.length}.`, {
      code: "INVALID_INPUT",
      next: "Import more of the brand's past emails with import_email (pass this emailId so they land together), then try again.",
    });
  }
  if (ids.length > MAX_CAMPAIGNS) {
    throw new McpToolError(`At most ${MAX_CAMPAIGNS} campaigns at once, and this has ${ids.length}.`, {
      code: "INVALID_INPUT",
      next: `Pass documentIds with the ${MAX_CAMPAIGNS} most representative drafts.`,
    });
  }
  const drafts = [];
  for (const id of ids) {
    drafts.push(await loadOwnedDraft(caller, id));
  }
  const digest = digestCampaigns(drafts.map((draft) => ({ name: draft.name, doc: draft.doc, documentId: draft.documentId })));
  const previews: DraftPreview[] = [];
  if (includeScreenshots) {
    for (const draft of drafts) {
      previews.push({
        documentId: draft.documentId,
        name: draft.name,
        editorUrl: buildEditorUrl({ origin, documentId: draft.documentId }),
        screenshot: await previewDoc({ doc: draft.doc, width: "mobile" }),
      });
    }
  }
  const imageTraits = includeImageTraits
    ? await readImageTraits({ sources: collectCampaignImageSources({ drafts }) })
    : [];
  const imageBuild = includeImageTraits ? summarizeImageTraits({ images: imageTraits, campaignCount: drafts.length }) : null;
  return { digest, previews, documentIds: drafts.map((draft) => draft.documentId), imageTraits, imageBuild };
}

export const LEARNING_GUIDE = [
  "Now write the brand's style from this:",
  "1. Look at the screenshots for what the digest cannot measure: photo subjects and crops, mood, colour of the photography, how much white space, how headlines are set, and which photos repeat.",
  "2. Call get_brand_style_docs and keep what is still true.",
  "3. In email-design.md, add or rewrite a \"## Campaign Patterns\" section: the usual opening, the section order that recurs, the section kinds to reach for (by the Flock section template that matches, from list_section_templates: for example hero-arch, hero-collage, hero-overlay, image-trio, image-rows, image-mosaic, product-grid, quote-band, letter), how photos are cut (shape, aspect, rounding), button shape and fill, headline case, typical length. Update Signature Moves where the campaigns show a stronger move.",
  "4. In image-style.md, describe the photography the campaigns use: subjects, framing, crops and shapes, light, colour and what never appears. If the digest finds GIFs, say what moves in them (a pour, a product turning, a ticker) and how often, so new campaigns animate the same kind of moment. If this result has an \"## Image Build\" section, put it into image-style.md word for word (replacing an older one): generate_images follows its Directions line for every new image. Correct it only where the screenshots plainly contradict it (its type and 3D-vs-photo calls are heuristic).",
  "5. Only write what at least two campaigns show, and say how many. Then save_brand_style_docs and show the person what changed.",
  "6. For each recurring module above, call save_brand_component with its documentId and sectionIds and a name and useWhen in the brand's terms (\"Product spotlight\", \"Recipe band\"). New emails for this brand are then built with create_brand_draft from these components, so they look like the brand's own sends.",
  "7. If the campaigns are image-sliced, their modules are pictures with the copy baked in, so components lifted from them cannot take new words. First rebuild each module worth reusing on one reference: inspect_slices on its slices, then rebuild_slices with the band color, the photos and art cut out, the copy retyped and the button rebuilt. Save the rebuilt section with save_brand_component.",
].join("\n");

export function describeCampaignAnalysis(analysis: CampaignAnalysis): string {
  return [analysis.digest.markdown, analysis.imageBuild?.markdown ?? null, LEARNING_GUIDE]
    .filter((part) => part !== null)
    .join("\n\n");
}

/*
  ---------------------------------------------------------------------------
  Brand style docs
  ---------------------------------------------------------------------------
*/

export interface BrandStyleDocs {
  brandKitId: string;
  brandName: string;
  emailDesign: string;
  emailDesignOrigin: "scraped" | "agent" | "user" | null;
  imageStyle: string;
  imageStyleOrigin: "scraped" | "agent" | "user" | null;
}

export async function readBrandStyleDocs(caller: McpCaller, brandKitId: string): Promise<BrandStyleDocs> {
  const kit = await caller.convex
    .query(api.brandKits.getBrandKitById, { sessionId: caller.sessionId, kitId: brandKitId as Id<"brandKits"> })
    .catch(() => null);
  if (kit === null) {
    throw new McpToolError(`No brand kit with id ${brandKitId}.`, { code: "NOT_FOUND", next: "Call list_brands for your brand kit ids." });
  }
  return {
    brandKitId: kit.kitId,
    brandName: kit.name,
    emailDesign: kit.emailDesignDoc?.markdown ?? "",
    emailDesignOrigin: kit.emailDesignDoc?.origin ?? null,
    imageStyle: kit.imageStyleDoc?.markdown ?? "",
    imageStyleOrigin: kit.imageStyleDoc?.origin ?? null,
  };
}

export async function saveBrandStyleDocs({
  caller,
  brandKitId,
  emailDesign,
  imageStyle,
}: {
  caller: McpCaller;
  brandKitId: string;
  emailDesign: string | undefined;
  imageStyle: string | undefined;
}): Promise<{ saved: BrandStyleDocs; previous: BrandStyleDocs }> {
  if (emailDesign === undefined && imageStyle === undefined) {
    throw new McpToolError("Nothing to save.", { code: "INVALID_INPUT", next: "Pass emailDesign, imageStyle or both." });
  }
  const previous = await readBrandStyleDocs(caller, brandKitId);
  try {
    await caller.convex.mutation(api.brandKits.updateBrandKitStyleDocs, {
      sessionId: caller.sessionId,
      kitId: brandKitId as Id<"brandKits">,
      ...(emailDesign === undefined ? {} : { emailDesignMarkdown: emailDesign }),
      ...(imageStyle === undefined ? {} : { imageStyleMarkdown: imageStyle }),
    });
  } catch (error) {
    if (error instanceof ConvexError && typeof error.data === "string") {
      throw new McpToolError(error.data, { code: "INVALID_INPUT", next: "Tighten the document and save again." });
    }
    throw error;
  }
  return { saved: await readBrandStyleDocs(caller, brandKitId), previous };
}

function describeDoc({ label, markdown, origin }: { label: string; markdown: string; origin: BrandStyleDocs["emailDesignOrigin"] }): string {
  if (markdown.length === 0) {
    return `## ${label}\n(none saved)`;
  }
  return `## ${label} (${origin === "user" ? "written or approved by the person" : `from the ${origin === "scraped" ? "site scrape" : "agent"}`})\n${markdown}`;
}

export function describeStyleDocs(docs: BrandStyleDocs): string {
  return [
    `Style docs for ${docs.brandName}:`,
    describeDoc({ label: "email-design.md", markdown: docs.emailDesign, origin: docs.emailDesignOrigin }),
    describeDoc({ label: "image-style.md", markdown: docs.imageStyle, origin: docs.imageStyleOrigin }),
  ].join("\n\n");
}

const styleDocsOutputSchema = z.object({
  summary: z.string(),
  brandKitId: z.string(),
  brandName: z.string(),
  emailDesign: z.string(),
  emailDesignOrigin: z.enum(["scraped", "agent", "user"]).nullable(),
  imageStyle: z.string(),
  imageStyleOrigin: z.enum(["scraped", "agent", "user"]).nullable(),
});

/*
  ---------------------------------------------------------------------------
  Registration
  ---------------------------------------------------------------------------
*/

export const registerStyleTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "analyze_campaigns",
    {
      title: "Analyze past campaigns",
      description: [
        `Learn a brand's style from ${MIN_CAMPAIGNS} to ${MAX_CAMPAIGNS} emails it already sent. First import each one with import_email, passing the first import's emailId to the rest so they sit side by side on one canvas. Then pass that emailId here (or the drafts' documentIds).`,
        "Returns a measured digest: what recurs across the emails (how they open, section kinds and order in Flock's vocabulary, photo shapes and proportions, button shape and fill, headline case, fonts, length) and a breakdown of each, how their images are built (measured from the pixels: flat color fills or photos, cut-out on a solid color or full-bleed, one subject or several, subject in the background's color, type in the picture) summed up as an \"## Image Build\" section for image-style.md, plus a mobile screenshot of each email for what only the eye can judge. Read-only.",
        "Then call get_brand_style_docs and save_brand_style_docs to write what you learned into the brand's email-design.md and image-style.md, which every later draft follows.",
      ].join("\n"),
      inputSchema: z.object({
        emailId: z.string().min(1).optional().describe("The email (canvas) holding the imported campaigns, one draft each."),
        documentIds: z
          .array(z.string().min(1))
          .min(MIN_CAMPAIGNS)
          .max(MAX_CAMPAIGNS)
          .optional()
          .describe("The imported campaigns' draft ids, if they are spread over several emails."),
        includeScreenshots: z.boolean().optional().describe("Default true. false returns the digest alone, which is faster."),
        includeImageTraits: z.boolean().optional().describe("Default true. false skips reading and measuring the campaigns' images."),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ emailId, documentIds, includeScreenshots, includeImageTraits }) => {
      try {
        const analysis = await analyzeCampaigns({
          caller,
          origin,
          emailId,
          documentIds,
          includeScreenshots: includeScreenshots ?? true,
          includeImageTraits: includeImageTraits ?? true,
        });
        const text = describeCampaignAnalysis(analysis);
        const content: CallToolResult["content"] = [{ type: "text", text }, ...analysis.previews.flatMap(screenshotBlocks)];
        return {
          content,
          structuredContent: {
            summary: text,
            documentIds: analysis.documentIds,
            campaignCount: analysis.digest.campaignCount,
            averages: analysis.digest.averages,
            patterns: analysis.digest.patterns,
            campaigns: analysis.digest.campaigns,
            imageBuild: analysis.imageBuild,
            imageTraits: analysis.imageTraits,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "get_brand_style_docs",
    {
      title: "Read a brand's style docs",
      description:
        "Read a brand kit's email-design.md (layout, sections, components, type, voice) and image-style.md (photography and image direction). Every draft, review and generated image for the brand follows them. Read them before drafting for the brand and before changing them. Get the brandKitId from list_brands.",
      inputSchema: z.object({ brandKitId: z.string().min(1).describe("A brand kit id from list_brands.") }),
      outputSchema: styleDocsOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ brandKitId }) => {
      try {
        const docs = await readBrandStyleDocs(caller, brandKitId);
        const summary = describeStyleDocs(docs);
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...docs } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "save_brand_style_docs",
    {
      title: "Save a brand's style docs",
      description: `Save a brand kit's email-design.md (up to ${MAX_EMAIL_DESIGN_DOC_LENGTH} characters) and/or image-style.md (up to ${MAX_IMAGE_STYLE_DOC_LENGTH}), each replaced whole. Pass the full markdown of every doc you change: read it first with get_brand_style_docs and keep what still holds. Omit a doc to leave it alone; an empty string clears it. They are saved as the person's own, so a later re-scrape of the site keeps them, and they reach every later draft, review, generated image and the in-app agent. Returns the saved docs and the previous ones.`,
      inputSchema: z.object({
        brandKitId: z.string().min(1).describe("A brand kit id from list_brands."),
        emailDesign: z.string().max(MAX_EMAIL_DESIGN_DOC_LENGTH).optional().describe("The whole new email-design.md."),
        imageStyle: z.string().max(MAX_IMAGE_STYLE_DOC_LENGTH).optional().describe("The whole new image-style.md."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ brandKitId, emailDesign, imageStyle }) => {
      try {
        const { saved, previous } = await saveBrandStyleDocs({ caller, brandKitId, emailDesign, imageStyle });
        const changed = [emailDesign === undefined ? null : "email-design.md", imageStyle === undefined ? null : "image-style.md"].filter(
          (name) => name !== null,
        );
        const summary = `Saved ${changed.join(" and ")} for ${saved.brandName}. Every later draft for this brand follows them.`;
        return {
          content: [{ type: "text", text: summary }],
          structuredContent: {
            summary,
            brandKitId: saved.brandKitId,
            brandName: saved.brandName,
            emailDesign: saved.emailDesign,
            imageStyle: saved.imageStyle,
            previousEmailDesign: previous.emailDesign,
            previousImageStyle: previous.imageStyle,
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};

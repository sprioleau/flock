import "server-only";
import { z } from "zod";
import {
  checkDocumentIntegrity,
  emailDocumentSchema,
  expandComponentInstances,
  getComponents,
  getInstanceIds,
  getSectionTemplate,
  renderToHTML,
  type CreateDraftInput,
  type EmailDocument,
} from "@flock/email-sdk";
import { generateDocumentOutline } from "@flock/agent";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { buildSaveBrandKitPayload, type BrandKit, type BrandSourceImage } from "@/lib/brand-kit";
import { generateBrandKit } from "@/lib/brand-kit-extraction/generate-brand-kit";
import { rehostBrandKitAssets } from "@/lib/brand-kit-extraction/rehost-brand-asset";
import { rehostSourceImages } from "@/lib/brand-kit-extraction/rehost-source-images";
import { normalizeWebsiteUrl, validateUrlSyntax } from "@/lib/brand-kit-extraction/url-guard";
import { createPageClassifier } from "@/lib/content-ingestion/classify-page-model";
import { ingestPage } from "@/lib/content-ingestion/ingest-page";
import { runStoredContentAction, type StoredDocumentBackend } from "@/lib/headless-content-action";
import { deriveRecipientKey } from "@/lib/auth/send-meter";
import { sendTestEmailWithResend } from "@/app/api/chat/send-test-email";
import { computeNextDraftName } from "@/components/studio/drafts/draft-naming";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { composeMcpDrafts } from "./compose-mcp-drafts";
import { after } from "next/server";
import { analyzeAndStoreImageRegions, createImageRegionsStore } from "@/lib/image-regions/store-image-regions";
import { buildSafeZoneMap, listUnanalyzedUrls, type StoredImageAnalysis } from "@/lib/image-regions/safe-zone-map";
import { prepareBrandKitLogo } from "./brand-logo-check";
import { silentProgress, type ToolProgress } from "./progress";
import { captureEmailScreenshot, type EmailScreenshot, type EmailScreenshotWidth } from "./email-screenshot";

/*
  What each MCP tool DOES, apart from the protocol. Every function here takes
  the verified caller and plain inputs, and returns plain data; server.ts
  turns that into MCP results. Keeping the two apart is what lets these be
  tested without a transport and reused by a future HTTP API or CLI.

  Every write goes through the same Convex functions the editor uses
  (createDocument, applyOperations, saveBrandKit, bindKitToCanvas), with
  `caller: "mcp"` on the op log, so the agent's work shows in History and
  the person can undo it in the editor.
*/

export { McpToolError };

/*
  ---------------------------------------------------------------------------
  Ownership
  ---------------------------------------------------------------------------
*/

interface LoadedDraft {
  documentId: Id<"documents">;
  canvasId: Id<"canvases">;
  name: string;
  doc: EmailDocument;
  /*
    The document as stored: component instances unexpanded.
  */
  storedDoc: EmailDocument;
}

/*
  A document id is a capability in the editor, but not here: an MCP tool
  that accepted any id would let one connected agent read or change anyone's
  email. So every tool that takes a draft id first checks that the draft's
  canvas is one of the caller's own.
*/
export async function loadOwnedDraft(caller: McpCaller, documentKey: string): Promise<LoadedDraft> {
  const payload = await caller.convex.query(api.documents.getDocumentByKey, { documentKey });
  if (payload === null) {
    throw new McpToolError(`No draft with id ${documentKey}.`, { code: "NOT_FOUND", next: "Call list_emails for your draft ids." });
  }
  const canvases = await caller.convex.query(api.canvases.listMyCanvases, {});
  const isOwned = canvases.some((canvas) => canvas.canvasId === payload.canvasId);
  if (!isOwned) {
    throw new McpToolError(`No draft with id ${documentKey}.`, { code: "NOT_FOUND", next: "Call list_emails for your draft ids." });
  }
  const parsed = emailDocumentSchema.safeParse(payload.doc);
  if (!parsed.success) {
    throw new McpToolError("That draft could not be read.", { code: "UPSTREAM_FAILED", next: "Try again, or open the draft in Flock to check it." });
  }
  return {
    documentId: payload.documentId,
    canvasId: payload.canvasId,
    name: payload.name,
    /*
      Component instances expanded into ordinary blocks: the outline, the
      previews, the export and every block lookup see the email as it
      renders, and an edit_email on one of those blocks is written back as
      an override or a detach (runStoredContentAction). The very same
      document when there are no components.
    */
    doc: expandComponentInstances(parsed.data),
    storedDoc: parsed.data,
  };
}

/*
  One line per component for the outline: where its copies are and what an
  edit inside one does. Empty for a document without components.
*/
export function describeComponentInstances(storedDoc: EmailDocument): string {
  const components = getComponents(storedDoc) ?? {};
  const lines = Object.entries(components).flatMap(([componentId, definition]) => {
    const instanceIds = getInstanceIds(storedDoc, componentId);
    return instanceIds.length === 0 ? [] : [`- "${definition.name}": sections ${instanceIds.join(", ")}`];
  });
  if (lines.length === 0) return "";
  return [
    "Repeated sections (component instances): editing words, images, links, button labels or colors inside one changes only that section; any other edit inside one turns that section into ordinary blocks first.",
    ...lines,
  ].join("\n");
}

export function buildEditorUrl({ origin, documentId }: { origin: string; documentId: string }): string {
  return `${origin}/studio?doc=${documentId}`;
}

/*
  ---------------------------------------------------------------------------
  Previews
  ---------------------------------------------------------------------------
*/

export interface DraftPreview {
  documentId: string;
  name: string;
  editorUrl: string;
  screenshot: EmailScreenshot;
}

export async function previewDoc({
  doc,
  width,
}: {
  doc: EmailDocument;
  width: EmailScreenshotWidth;
}): Promise<EmailScreenshot> {
  const html = await renderToHTML(doc);
  return captureEmailScreenshot({ html, width });
}

export async function previewDraft({
  caller,
  origin,
  documentId,
  width,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
  width: EmailScreenshotWidth;
  progress?: ToolProgress;
}): Promise<DraftPreview> {
  const draft = await loadOwnedDraft(caller, documentId);
  return {
    documentId: draft.documentId,
    name: draft.name,
    editorUrl: buildEditorUrl({ origin, documentId: draft.documentId }),
    screenshot: await progress.during("draft.rendering", () => previewDoc({ doc: draft.doc, width })),
  };
}

/*
  ---------------------------------------------------------------------------
  Reading
  ---------------------------------------------------------------------------
*/

export async function getDraftOutline({
  caller,
  origin,
  documentId,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
}): Promise<{ documentId: string; name: string; editorUrl: string; outline: string }> {
  const draft = await loadOwnedDraft(caller, documentId);
  return {
    documentId: draft.documentId,
    name: draft.name,
    editorUrl: buildEditorUrl({ origin, documentId: draft.documentId }),
    outline: [
      generateDocumentOutline({ doc: draft.doc, options: { maxTextChars: 160 } }),
      describeComponentInstances(draft.storedDoc),
    ]
      .filter((part) => part.length > 0)
      .join("\n\n"),
  };
}

const MAX_PAGE_TEXT_CHARS = 12_000;

export async function readWebPage({
  url,
  progress = silentProgress,
}: {
  url: string;
  progress?: ToolProgress;
}): Promise<string> {
  const normalizedUrl = normalizeWebsiteUrl(url);
  if (!validateUrlSyntax(normalizedUrl).isAllowed) {
    throw new McpToolError("That is not a public web address.", { code: "INVALID_INPUT", next: "Pass a public https address such as example.com." });
  }
  const result = await progress.during(
    { step: "page.reading", values: { host: hostOf(normalizedUrl) ?? normalizedUrl } },
    () =>
      ingestPage({
        url: normalizedUrl,
        sessionId: null,
        classify: createPageClassifier({ isMockRun: false }),
      }),
  );
  if (!result.isOk) {
    throw new McpToolError(result.message, { code: "UPSTREAM_FAILED", next: "Check the address, or try a different page on the site." });
  }
  const text = JSON.stringify(result.page, null, 1);
  return text.length > MAX_PAGE_TEXT_CHARS ? `${text.slice(0, MAX_PAGE_TEXT_CHARS)}\n…(truncated)` : text;
}

/*
  ---------------------------------------------------------------------------
  Brand
  ---------------------------------------------------------------------------
*/

export interface BrandSummary {
  kitId: string;
  name: string;
  sourceUrl: string | null;
  isReused: boolean;
  summary: string;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/*
  How much of a kit's notes the one-glance summary shows; get_brand_notes
  returns all of it.
*/
const NOTES_SUMMARY_CHARS = 300;

/*
  One line on the kit's web fonts, or null for a kit without them.
*/
function describeBrandWebFonts(webFonts: BrandKit["webFonts"]): string | null {
  if (webFonts === undefined || webFonts.length === 0) {
    return null;
  }
  const fonts = webFonts.map((font) => {
    const roles = font.roles.map((role) => (role === "heading" ? "headings" : "body text")).join(" and ");
    return `${font.family} for ${roles}`;
  });
  return `Web fonts: ${fonts.join(", ")} (Apple Mail shows it; Gmail and Outlook show the email-safe font)`;
}

export function summarizeBrandKit(kit: BrandKit): string {
  const variation = kit.variations?.[0];
  const lines = [
    `Brand: ${kit.name}`,
    kit.sourceUrl === undefined ? null : `Source: ${kit.sourceUrl}`,
    `Fonts: heading ${kit.fonts.heading}, body ${kit.fonts.body}`,
    describeBrandWebFonts(kit.webFonts),
    variation === undefined ? null : `Theme: ${variation.name}`,
    kit.logoUrl === undefined ? null : `Logo: ${kit.logoUrl}`,
    `Source images: ${kit.sourceImages?.length ?? 0}`,
    kit.notes === undefined || kit.notes.length === 0
      ? null
      : `Notes: ${kit.notes.length > NOTES_SUMMARY_CHARS ? `${kit.notes.slice(0, NOTES_SUMMARY_CHARS).trimEnd()}... (call get_brand_notes for all of it)` : kit.notes}`,
  ];
  return lines.filter((line): line is string => line !== null).join("\n");
}

async function uploadSourceImage({
  caller,
  brandName,
  sourceImage,
  binary,
  index,
}: {
  caller: McpCaller;
  brandName: string;
  sourceImage: BrandSourceImage;
  binary: { bytes: Uint8Array; contentType: string };
  index: number;
}): Promise<string | null> {
  const postUrl = await caller.convex.mutation(api.files.generateUploadUrl, {});
  const upload = await fetch(postUrl, {
    method: "POST",
    headers: { "Content-Type": binary.contentType },
    body: new Blob([binary.bytes.buffer as ArrayBuffer], { type: binary.contentType }),
  });
  if (!upload.ok) {
    return null;
  }
  const { storageId } = (await upload.json()) as { storageId: Id<"_storage"> };
  const alt = sourceImage.alt?.replace(/\s+/g, " ").trim() ?? "";
  const registered = await caller.convex.mutation(api.assets.register, {
    sessionId: caller.sessionId,
    storageId,
    kind: "scraped",
    name: alt.length > 0 ? alt.slice(0, 60) : `${brandName} source image ${index + 1}`,
    ...(sourceImage.alt === undefined ? {} : { alt: sourceImage.alt }),
    sourceUrl: sourceImage.url,
  });
  return registered.url;
}

/*
  Scrape a site into a brand kit, or reuse the caller's kit for that site.

  A NEW kit, never an overwrite: saveBrandKit patches the caller's ACTIVE
  kit in place, so the scrape first creates a fresh starter kit (which
  becomes active) and saves into that. The person's other brands are left
  exactly as they were.
*/
export async function scrapeBrand({
  caller,
  url,
  shouldRefresh,
  progress = silentProgress,
}: {
  caller: McpCaller;
  url: string;
  shouldRefresh: boolean;
  progress?: ToolProgress;
}): Promise<BrandSummary> {
  const normalizedUrl = normalizeWebsiteUrl(url);
  if (!validateUrlSyntax(normalizedUrl).isAllowed) {
    throw new McpToolError("That is not a public web address.", { code: "INVALID_INPUT", next: "Pass a public https address such as example.com." });
  }
  const host = hostOf(normalizedUrl);
  const hostLabel = host ?? normalizedUrl;
  if (!shouldRefresh && host !== null) {
    await progress.step("brand.lookup", { host: hostLabel });
    const kits = await caller.convex.query(api.brandKits.listBrandKits, { sessionId: caller.sessionId });
    const existing = kits.find((kit) => kit.sourceUrl !== undefined && hostOf(kit.sourceUrl) === host);
    if (existing !== undefined) {
      await caller.convex.mutation(api.brandKits.setActiveBrandKit, {
        sessionId: caller.sessionId,
        kitId: existing.kitId,
      });
      const active = await caller.convex.query(api.brandKits.getActiveBrandKit, {
        sessionId: caller.sessionId,
      });
      if (active !== null) {
        const kit = active as unknown as BrandKit;
        return {
          kitId: active.kitId,
          name: kit.name,
          sourceUrl: kit.sourceUrl ?? null,
          isReused: true,
          summary: summarizeBrandKit(kit),
        };
      }
    }
  }

  const charge = await caller.convex.mutation(api.authCredits.spend, { sessionId: caller.sessionId });
  if (!charge.isAllowed) {
    throw new McpToolError("You've used today's AI allowance. It refills automatically, try again later.", { code: "INSUFFICIENT_CREDITS", next: "Call list_brands and reuse a saved brand kit, or try scrape_brand again later." });
  }

  /*
    generateBrandKit reports three phases; each gets its own heartbeat so
    the minute-long model call still shows time passing.
  */
  let phaseDone: (() => void) | null = null;
  let phaseTracking: Promise<void> = Promise.resolve();
  function startPhase(step: "brand.reading-site" | "brand.finding-identity" | "brand.building-kit") {
    phaseDone?.();
    const settled = new Promise<void>((resolve) => {
      phaseDone = resolve;
    });
    phaseTracking = progress.during({ step, values: { host: hostLabel } }, () => settled);
  }
  const result = await generateBrandKit({
    url: normalizedUrl,
    onProgress: async (step) => {
      startPhase(`brand.${step}`);
    },
  }).finally(() => {
    phaseDone?.();
  });
  await phaseTracking;
  if (!result.isOk) {
    throw new McpToolError(result.message, { code: "UPSTREAM_FAILED", next: "Try scrape_brand again, or call list_brands to use a saved kit." });
  }

  await progress.step("brand.saving");
  await caller.convex.mutation(api.brandKits.createBrandKit, { sessionId: caller.sessionId });
  let imageIndex = 0;
  const rehosted = await rehostSourceImages({
    sourceImages: result.brandKit.sourceImages ?? [],
    rehost: async ({ sourceImage, binary }) => {
      const index = imageIndex;
      imageIndex += 1;
      return uploadSourceImage({ caller, brandName: result.brandKit.name, sourceImage, binary, index });
    },
  });
  const durableKit: BrandKit =
    result.brandKit.sourceImages === undefined
      ? result.brandKit
      : {
          ...result.brandKit,
          sourceImages: rehosted.map(({ sourceImage, url: rehostedUrl }) => ({
            ...sourceImage,
            url: rehostedUrl,
          })),
        };
  await caller.convex.mutation(api.brandKits.saveBrandKit, {
    sessionId: caller.sessionId,
    brandKit: buildSaveBrandKitPayload(durableKit),
  });
  /*
    The in-app scan copies the logo and social card into Flock's storage right
    after it saves (generate route). Without this an inline SVG logo (a
    data: URI found in the page) stays unusable in documents. Never throws; a
    failure leaves the scanned address, which is still used when public https.
  */
  await rehostBrandKitAssets({ convex: caller.convex, sessionId: caller.sessionId });
  const saved = await caller.convex.query(api.brandKits.getActiveBrandKit, {
    sessionId: caller.sessionId,
  });
  if (saved === null) {
    throw new McpToolError("The brand kit was generated but could not be saved.", { code: "UPSTREAM_FAILED", next: "Call scrape_brand again." });
  }
  const savedKit = saved as unknown as BrandKit;
  return {
    kitId: saved.kitId,
    name: savedKit.name,
    sourceUrl: savedKit.sourceUrl ?? null,
    isReused: false,
    summary: summarizeBrandKit(savedKit),
  };
}

/*
  ---------------------------------------------------------------------------
  Creating drafts
  ---------------------------------------------------------------------------
*/

export interface CreatedDrafts {
  canvasId: string;
  drafts: DraftPreview[];
  notes: string[];
}

/*
  A new email (canvas) holding one draft per plan, composed with the SDK's
  own composer (buildComposedDrafts), the function the in-app agent's
  createDraft runs in the browser. Same plans, same composition, same op
  log; only the place it runs differs.
*/
/*
  Catch a wrong or misspelled param before anything is created. The composer
  is forgiving by design (a section it cannot fill is swapped or dropped), and
  that hides the mistake from an MCP client that never saw the catalog: it
  asked for four sections and silently got two. Failing with the template's
  own validation message lets the client fix its call and retry.
*/
function assertSectionParamsAreValid(drafts: NonNullable<CreateDraftInput["drafts"]>): void {
  const problems: string[] = [];
  drafts.forEach((draft, draftIndex) => {
    draft.sections.forEach((section, sectionIndex) => {
      if (!("templateId" in section) || section.params === undefined) {
        return;
      }
      const template = getSectionTemplate(section.templateId);
      const parsed = template?.paramsSchema.safeParse(section.params);
      if (parsed !== undefined && !parsed.success) {
        problems.push(
          `Draft ${draftIndex + 1}, section ${sectionIndex + 1} (${section.templateId}): ${z.prettifyError(parsed.error).replaceAll("\n", " ")}`,
        );
      }
    });
  });
  if (problems.length > 0) {
    throw new McpToolError(
      `Some section params do not match their templates. Call list_section_templates for the exact params, then try again.\n${problems.join("\n")}`,
      { code: "INVALID_INPUT", next: "Call list_section_templates, fix the params named above, then call create_email_drafts again." },
    );
  }
}

export async function createDrafts({
  caller,
  origin,
  emailName,
  brandKitId,
  drafts,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  emailName: string;
  brandKitId: string | null;
  drafts: NonNullable<CreateDraftInput["drafts"]>;
  progress?: ToolProgress;
}): Promise<CreatedDrafts> {
  assertSectionParamsAreValid(drafts);
  progress.setTotal(1 + drafts.length * 2);
  await progress.step("drafts.preparing");
  const notes: string[] = [];

  const firstName = computeNextDraftName({
    existingNames: [],
    ...(drafts[0]?.name === undefined ? {} : { preferredName: drafts[0].name }),
  });
  const first = await caller.convex.mutation(api.documents.createDocument, {
    sessionId: caller.sessionId,
    canvasTitle: emailName,
    name: firstName,
    shouldSeedEmpty: true,
  });
  const canvasId = first.canvasId;

  let brandKit: BrandKit | null = null;
  if (brandKitId !== null) {
    const kitId = await caller.convex.query(api.brandKits.listBrandKits, { sessionId: caller.sessionId }).then(
      (kits) => kits.find((kit) => kit.kitId === brandKitId)?.kitId ?? null,
    );
    if (kitId === null) {
      notes.push("The brand kit id was not found among your brands, so the drafts use Flock's default look.");
    } else {
      await caller.convex.mutation(api.brandKits.bindKitToCanvas, {
        canvasId,
        sessionId: caller.sessionId,
        kitId,
      });
    }
  }
  const resolvedKit = await caller.convex.query(api.brandKits.getBrandKitForCanvas, { canvasId });
  if (resolvedKit !== null) {
    brandKit = await prepareBrandKitLogo({ brandKit: resolvedKit.kit as unknown as BrandKit });
    if (brandKit.notes !== undefined && brandKit.notes.length > 0) {
      notes.push(
        `Brand notes for ${brandKit.name} apply to these drafts. If a draft breaks one, fix it with edit_email:\n${brandKit.notes}`,
      );
    }
  }

  const seedPayload = await caller.convex.query(api.documents.getDocument, { documentId: first.documentId });
  const seedDoc = emailDocumentSchema.parse(seedPayload?.doc);

  /*
    The caller's library rows that belong to the active brand join the photo
    pool after the brand kit's; another brand's never do (see
    selectBrandLibraryImages in brand-images.ts). A failed lookup only
    narrows the pool.
  */
  const libraryRows = await caller.convex
    .query(api.assets.listForSession, { sessionId: caller.sessionId })
    .catch(() => []);
  /*
    Safe zones (lib/image-regions): the crop guard keeps masks and the
    banner crop off text, faces and logos baked into the photos. Photos not
    analysed yet are analysed after the response, for the next call.
  */
  const brandPhotos = brandKit?.sourceImages ?? [];
  const analysedImages: StoredImageAnalysis[] = [...brandPhotos, ...libraryRows];
  const safeZones = buildSafeZoneMap(analysedImages);
  scheduleImageRegions({ caller, urls: listUnanalyzedUrls(analysedImages) });
  const libraryImages = libraryRows.map((row) => ({
    url: row.url,
    kind: row.kind,
    name: row.name,
    ...(row.alt === undefined ? {} : { alt: row.alt }),
    ...(row.prompt === undefined ? {} : { prompt: row.prompt }),
    ...(row.sourceUrl === undefined ? {} : { sourceUrl: row.sourceUrl }),
  }));
  const composed = await composeMcpDrafts({ seedDoc, drafts, brandKit, libraryImages, safeZones });

  const existingNames = [firstName];
  const backend = createConvexBackend(caller);
  const previews: DraftPreview[] = [];
  for (let index = 0; index < composed.length; index += 1) {
    const entry = composed[index];
    if (entry === undefined) {
      continue;
    }
    const { plan, ops } = entry;
    const label = plan.name ?? `Draft ${index + 1}`;
    await progress.step("drafts.composing", { index: index + 1, count: composed.length, name: label });
    let documentId = first.documentId;
    let name = firstName;
    if (index > 0) {
      name = computeNextDraftName({
        existingNames,
        ...(plan.name === undefined ? {} : { preferredName: plan.name }),
      });
      existingNames.push(name);
      const created = await caller.convex.mutation(api.documents.createDocument, {
        sessionId: caller.sessionId,
        canvasId,
        name,
        shouldSeedEmpty: true,
      });
      documentId = created.documentId;
    }
    const applied = await backend.applyOperations({
      documentId,
      ops,
      context: {
        authorId: caller.userId,
        undoOwnerId: caller.sessionId,
        author: "agent",
        caller: "mcp",
        batchId: crypto.randomUUID(),
      },
    });
    if (!applied.isOk) {
      notes.push(`"${name}" was created but its sections could not be added.`);
      continue;
    }
    const { droppedSectionCount, substitutedSectionCount } = plan.composition;
    if (droppedSectionCount > 0 || substitutedSectionCount > 0) {
      notes.push(
        `"${name}": ${droppedSectionCount} section${droppedSectionCount === 1 ? " was" : "s were"} left out and ${substitutedSectionCount} rebuilt with a sibling template, because their copy did not fill the template you named.`,
      );
    }
    const payload = await caller.convex.query(api.documents.getDocument, { documentId });
    const doc = emailDocumentSchema.parse(payload?.doc);
    previews.push({
      documentId,
      name,
      editorUrl: buildEditorUrl({ origin, documentId }),
      screenshot: await progress.during({ step: "drafts.rendering", values: { name } }, () =>
        previewDoc({ doc, width: "desktop" }),
      ),
    });
  }
  return { canvasId, drafts: previews, notes };
}

/*
  ---------------------------------------------------------------------------
  Editing
  ---------------------------------------------------------------------------
*/

export function createConvexBackend(caller: McpCaller): StoredDocumentBackend {
  return {
    getDocument: (args) => caller.convex.query(api.documents.getDocument, args),
    applyOperations: (args) => caller.convex.mutation(api.documents.applyOperations, args),
  };
}

export interface EditOutcome {
  appliedCount: number;
  failure: { index: number; action: string; messages: string[] } | null;
  preview: DraftPreview;
}

/*
  Run content actions in order through the SAME executor and registry the
  editor uses (lib/headless-content-action.ts). Stops at the first failure
  so a later edit never lands on a document the agent did not expect; the
  error messages are the registry's own repair hints.
*/
export async function editDraft({
  caller,
  origin,
  documentId,
  actions,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  documentId: string;
  actions: Array<{ name: string } & Record<string, unknown>>;
  progress?: ToolProgress;
}): Promise<EditOutcome> {
  progress.setTotal(actions.length + 2);
  await progress.step("draft.loading");
  const draft = await loadOwnedDraft(caller, documentId);
  const backend = createConvexBackend(caller);
  const batchId = crypto.randomUUID();
  let appliedCount = 0;
  let failure: EditOutcome["failure"] = null;
  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index];
    if (action === undefined) {
      continue;
    }
    await progress.step("draft.editing", { index: index + 1, count: actions.length, action: action.name });
    const result = await runStoredContentAction({
      backend,
      documentId: draft.documentId,
      name: action.name,
      input: action,
      context: {
        authorId: caller.userId,
        undoOwnerId: caller.sessionId,
        author: "agent",
        caller: "mcp",
        batchId,
      },
    });
    if (!result.isOk) {
      failure = {
        index,
        action: action.name,
        messages: result.errors.map((error) => error.message),
      };
      break;
    }
    appliedCount += 1;
  }
  const preview = await previewDraft({ caller, origin, documentId: draft.documentId, width: "desktop", progress });
  return { appliedCount, failure, preview };
}

/*
  ---------------------------------------------------------------------------
  Sending
  ---------------------------------------------------------------------------
*/

/*
  A test send goes ONLY to the caller's own verified address. An agent can
  be talked into many things by the content it reads; sending a stranger
  an email should not be one of them. Wider sending waits for a confirm
  step the person sees.
*/
export async function sendTestEmail({
  caller,
  documentId,
  subject,
  progress = silentProgress,
}: {
  caller: McpCaller;
  documentId: string;
  subject: string | null;
  progress?: ToolProgress;
}): Promise<string> {
  if (caller.email === null || caller.isAnonymous) {
    throw new McpToolError("Sign in to Flock with an email address first; test sends go to your own inbox.", { code: "UNAUTHORIZED", next: "Sign in to Flock with an email address, then reconnect." });
  }
  const draft = await loadOwnedDraft(caller, documentId);
  const integrity = checkDocumentIntegrity(draft.doc);
  if (!integrity.isValid) {
    throw new McpToolError("This draft failed an integrity check, so it was not sent.", { code: "CONFLICT", next: "Call get_email_outline to inspect the draft, fix it with edit_email, then send again." });
  }
  const reservation = await caller.convex.mutation(api.authTestSends.reserveTestSend, {
    recipientKeys: [deriveRecipientKey(caller.email)],
  });
  if (!reservation.isAllowed) {
    throw new McpToolError(reservation.refusalMessage, { code: "RATE_LIMITED", next: "Wait a while before sending another test email." });
  }
  const email = caller.email;
  const outcome = await progress.during(
    { step: "send.sending", values: { email } },
    () =>
      sendTestEmailWithResend({
        doc: draft.doc,
        to: [email],
        ...(subject === null ? {} : { subject }),
      }),
  );
  if (!outcome.isSent) {
    throw new McpToolError(`The test email was not sent: ${outcome.message}`, { code: "UPSTREAM_FAILED", next: "Try send_test_email again in a moment." });
  }
  return caller.email;
}

/*
  Analyse the caller's unanalysed photos after the response (the MCP route
  runs inside a request, so after() is available; outside one, as in tests,
  it is skipped). Never delays or fails the tool call.
*/
export function scheduleImageRegions({ caller, urls }: { caller: McpCaller; urls: readonly string[] }): void {
  if (urls.length === 0) return;
  try {
    after(async () => {
      await analyzeAndStoreImageRegions({
        urls,
        sessionId: caller.sessionId,
        store: createImageRegionsStore({
          sessionId: caller.sessionId,
          query: (query, args) => caller.convex.query(query, args),
          mutation: (mutation, args) => caller.convex.mutation(mutation, args),
        }),
      });
    });
  } catch {
    /*
      No request scope: nothing to schedule.
    */
  }
}

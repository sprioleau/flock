import "server-only";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { fetchPage } from "@/lib/brand-kit-extraction/fetch-page";
import { validateUrlSyntax } from "@/lib/brand-kit-extraction/url-guard";
import {
  HtmlEmailImportError,
  MAX_HTML_IMPORT_BYTES,
  parseHtmlEmailImport,
  type HtmlEmailImportResult,
} from "@/lib/html-email-import";
import { fetchRemoteImage } from "@/lib/remote-image-fetch";
import { summarizeError } from "@/lib/observability/log";
import { importPicture, preparePicture } from "@/lib/picture-import/import-picture";
import { toImportWarnings } from "@/lib/picture-import/report";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { storeInContentStudio } from "./images";
import { silentProgress, type ToolProgress } from "./progress";
import {
  createProgress,
  IDEMPOTENCY_KEY_DESCRIPTION,
  idempotencyKeySchema,
  errorResult,
  screenshotBlocks,
  withIdempotency,
  type RegisterTools,
} from "./tool-kit";
import { assertOwnedCanvas } from "./tools-library";
import { buildEditorUrl, loadOwnedDraft, previewDoc, type DraftPreview } from "./tools";

/*
  Import an existing email into Flock as an editable draft. This runs the same
  pipeline as the Import an email dialog in the studio: parseHtmlEmailImport
  converts the HTML to blocks (and reports what it could not map), then the
  createImportedDocument mutation saves it as a new draft with the import
  report attached.

  createImportedDocument does not check who owns the destination canvas (in
  the editor a canvas id is a capability), so an emailId goes through
  assertOwnedCanvas first and someone else's id reads as "not found".
*/

const MAX_HTML_INPUT_CHARS = 1_000_000;
const MAX_NAME_LENGTH = 80;
/*
  The mutation rejects reports larger than these, so a noisy email has its
  report trimmed (and the agent is told) instead of failing the import.
*/
const MAX_REPORT_WARNINGS = 100;
const MAX_REPORT_UNSUPPORTED = 50;
const MAX_REPORT_ENTRY_LENGTH = 1_000;

function clip(text: string): string {
  return text.length > MAX_REPORT_ENTRY_LENGTH ? `${text.slice(0, MAX_REPORT_ENTRY_LENGTH - 1)}…` : text;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function cleanName(name: string, what: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new McpToolError(`The ${what} name cannot be blank.`, { code: "INVALID_INPUT", next: "Pass a name with at least one character." });
  }
  return trimmed.slice(0, MAX_NAME_LENGTH);
}

function assertSourceByteSize(html: string): void {
  if (Buffer.byteLength(html, "utf8") > MAX_HTML_IMPORT_BYTES) {
    throw new McpToolError("That email's HTML is larger than 512 KB, which is the most Flock can import.", {
      code: "INVALID_INPUT",
      next: "Send a smaller email, or remove inlined images and unused styles before importing.",
    });
  }
}

/*
  The HTML to import, from html or from a fetched page. Exactly one source.
*/
export async function readImportSource({
  html,
  url,
  progress = silentProgress,
}: {
  html: string | null;
  url: string | null;
  progress?: ToolProgress;
}): Promise<{ html: string; baseUrl: string | null }> {
  if ((html === null) === (url === null)) {
    throw new McpToolError("Pass exactly one of html or url.", {
      code: "INVALID_INPUT",
      next: "Send the email's HTML as html, or a public https link to it as url, not both.",
    });
  }
  if (html !== null) {
    assertSourceByteSize(html);
    return { html, baseUrl: null };
  }
  const address = (url as string).trim();
  if (!address.toLowerCase().startsWith("https://") || !validateUrlSyntax(address).isAllowed) {
    throw new McpToolError("That is not a public https address.", {
      code: "INVALID_INPUT",
      next: "Pass the email's public https link (for example its view in browser link) as url.",
    });
  }
  /*
    fetchPage guards every redirect hop against private hosts and caps the
    body (silently, at 2 MB), so anything over 512 KB is refused below.
  */
  const page = await progress.during({ step: "import.fetching", values: { host: hostOf(address) } }, () => fetchPage(address));
  if (!page.isOk) {
    const isRefused = page.reason === "blocked_host" || page.reason === "dns" || page.reason === "too_many_redirects";
    throw new McpToolError(page.message, {
      code: isRefused ? "INVALID_INPUT" : "UPSTREAM_FAILED",
      next: "Check the link opens in a browser, or paste the email's HTML as html instead.",
    });
  }
  assertSourceByteSize(page.html);
  return { html: page.html, baseUrl: page.finalUrl };
}

/*
  What createImportedDocument saves, from HTML or from a picture.
*/
interface ConvertedEmail {
  document: HtmlEmailImportResult["document"];
  sanitizedHtml: string;
  blockCount: number;
  warnings: Array<{ code: string; detail: string }>;
  unsupportedFeatures: string[];
}

const PICTURE_IMPORT_CREDIT_COST = 1;

function convertHtml(source: { html: string; baseUrl: string | null }): ConvertedEmail {
  try {
    const { document, sanitizedHtml, report } = parseHtmlEmailImport({ html: source.html, ...(source.baseUrl === null ? {} : { baseUrl: source.baseUrl }) });
    return { document, sanitizedHtml, blockCount: report.blockCount, warnings: report.warnings, unsupportedFeatures: report.unsupportedFeatures };
  } catch (error) {
    if (error instanceof HtmlEmailImportError) {
      throw new McpToolError(error.message, {
        code: "INVALID_INPUT",
        next: error.code === "too-large" ? "Send a smaller email." : "Check the HTML is a complete marketing email and try again.",
      });
    }
    throw error;
  }
}

/*
  A PNG or JPEG of an email, read the way the studio's import dialog reads it.
*/
async function convertPicture({ caller, imageUrl }: { caller: McpCaller; imageUrl: string }): Promise<ConvertedEmail> {
  const fetched = await fetchRemoteImage(imageUrl);
  if (!fetched.isOk) {
    throw new McpToolError(fetched.message, { code: "INVALID_INPUT", next: "Pass a public https link to a PNG or JPEG, or send the file through upload_image first." });
  }
  const prepared = await preparePicture(fetched.bytes);
  if (!prepared.isOk) {
    throw new McpToolError(prepared.message, { code: "INVALID_INPUT", next: "Pass a PNG or JPEG of the whole email." });
  }
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    const charge = await caller.convex.mutation(api.authCredits.spend, { sessionId: caller.sessionId, amount: PICTURE_IMPORT_CREDIT_COST });
    if (!charge.isAllowed) {
      throw new McpToolError("Not enough credits: importing a picture costs 1. They refill automatically.", {
        code: "INSUFFICIENT_CREDITS",
        next: "Wait for credits to refill, or import the email's HTML, which is free.",
      });
    }
  }
  const outcome = await importPicture({
    picture: prepared.picture,
    sessionId: caller.sessionId,
    storeCut: ({ bytes, contentType }) => storePictureCut({ caller, bytes, contentType }),
    /*
      A picture that can't be saved with its layers still comes in flat.
    */
    storeImage: async ({ base64, mimeType, registration }) => {
      try {
        const src = await storeInContentStudio({
          caller,
          bytes: new Uint8Array(Buffer.from(base64, "base64")),
          mimeType,
          kind: "generated",
          name: registration?.name ?? null,
          alt: registration?.alt ?? null,
          prompt: null,
          sourceUrl: null,
          ...(registration?.graphicRecipe === undefined ? {} : { graphicRecipe: registration.graphicRecipe }),
          progress: silentProgress,
        });
        return { isStored: true, src };
      } catch (error) {
        return { isStored: false, message: summarizeError(error).message };
      }
    },
  });
  if (!outcome.isOk) {
    throw new McpToolError(outcome.message, { code: "UPSTREAM_FAILED", next: "Try the import again in a moment." });
  }
  const { result } = outcome;
  return {
    document: result.document,
    sanitizedHtml: result.sourceHtml,
    blockCount: Object.keys(result.document).length - 1,
    warnings: toImportWarnings({ result, doc: result.document }),
    unsupportedFeatures: [],
  };
}

async function storePictureCut({ caller, bytes, contentType }: { caller: McpCaller; bytes: Uint8Array; contentType: string }): Promise<string | null> {
  const postUrl = await caller.convex.mutation(api.files.generateUploadUrl, {});
  const upload = await fetch(postUrl, { method: "POST", headers: { "Content-Type": contentType }, body: new Blob([bytes.buffer as ArrayBuffer], { type: contentType }) });
  if (!upload.ok) {
    return null;
  }
  const { storageId } = (await upload.json()) as { storageId: Id<"_storage"> };
  return caller.convex.query(api.files.getFileUrl, { storageId });
}

export interface ImportedEmail {
  emailId: string;
  documentId: string;
  name: string;
  emailName: string;
  isNewEmail: boolean;
  editorUrl: string;
  blockCount: number;
  warnings: Array<{ code: string; detail: string }>;
  unsupportedFeatures: string[];
  isReportTrimmed: boolean;
  isFromPicture: boolean;
  brandNote: string | null;
  preview: DraftPreview;
}

export async function importEmail({
  caller,
  origin,
  html,
  url,
  imageUrl = null,
  emailId,
  emailName,
  draftName,
  brandKitId,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  html: string | null;
  url: string | null;
  imageUrl?: string | null;
  emailId: string | null;
  emailName: string | null;
  draftName: string | null;
  brandKitId: string | null;
  progress?: ToolProgress;
}): Promise<ImportedEmail> {
  if ([html, url, imageUrl].filter((source) => source !== null).length !== 1) {
    throw new McpToolError("Pass exactly one of html, url or imageUrl.", {
      code: "INVALID_INPUT",
      next: "Send the email's HTML as html, a public https link to it as url or a link to a picture of it as imageUrl.",
    });
  }
  if (emailId !== null && emailName !== null) {
    throw new McpToolError("Pass emailId to add to an existing email or emailName for a new one, not both.", {
      code: "INVALID_INPUT",
      next: "Leave out one of emailId and emailName.",
    });
  }
  const cleanedDraftName = draftName === null ? null : cleanName(draftName, "draft");
  const cleanedEmailName = emailName === null ? null : cleanName(emailName, "email");
  /*
    Ownership before any fetch or write.
  */
  const existing = emailId === null ? null : await assertOwnedCanvas(caller, emailId);

  progress.setTotal(url === null ? 3 : 4);
  const source = imageUrl === null ? await readImportSource({ html, url, progress }) : null;

  await progress.step("import.converting");
  const converted = source === null ? await convertPicture({ caller, imageUrl: imageUrl! }) : convertHtml(source);
  const warnings = converted.warnings.slice(0, MAX_REPORT_WARNINGS).map((warning) => ({ code: clip(warning.code), detail: clip(warning.detail) }));
  const unsupportedFeatures = converted.unsupportedFeatures.slice(0, MAX_REPORT_UNSUPPORTED).map(clip);
  const isReportTrimmed =
    warnings.length < converted.warnings.length ||
    unsupportedFeatures.length < converted.unsupportedFeatures.length;

  let brandKit: { kitId: string; name: string } | null = null;
  if (brandKitId !== null) {
    const kits = await caller.convex.query(api.brandKits.listBrandKits, { sessionId: caller.sessionId });
    const found = kits.find((kit) => kit.kitId === brandKitId);
    if (found === undefined) {
      throw new McpToolError(`No brand kit with id ${brandKitId}.`, { code: "NOT_FOUND", next: "Call list_brands for your brand kit ids." });
    }
    brandKit = { kitId: found.kitId, name: found.name };
  }

  /*
    A new email starts from an empty seed draft so the canvas exists; that
    seed is removed once the import is in. Anything that fails after the
    canvas was created removes the canvas again so no empty email is left.
  */
  const isNewEmail = existing === null;
  let canvasId: string;
  let canvasTitle: string;
  let seedDocumentId: string | null = null;
  if (existing === null) {
    canvasTitle = cleanedEmailName ?? cleanedDraftName ?? "Imported email";
    const seed = await caller.convex.mutation(api.documents.createDocument, {
      sessionId: caller.sessionId,
      canvasTitle,
      name: "Seed",
      shouldSeedEmpty: true,
    });
    canvasId = seed.canvasId;
    seedDocumentId = seed.documentId;
  } else {
    canvasId = existing.canvasId;
    canvasTitle = existing.title;
  }

  let documentId: string;
  let finalName = "Imported HTML";
  try {
    await progress.step("import.saving");
    const created = await caller.convex.mutation(api.documents.createImportedDocument, {
      sessionId: caller.sessionId,
      canvasId: canvasId as never,
      ...(seedDocumentId === null ? {} : { sourceDocumentId: seedDocumentId as never }),
      doc: converted.document,
      sanitizedHtml: converted.sanitizedHtml,
      warnings,
      unsupportedFeatures,
    });
    documentId = created.documentId;
    if (cleanedDraftName !== null) {
      const isRenamed = await caller.convex.mutation(api.documents.renameDocument, { documentId: created.documentId, name: cleanedDraftName });
      if (isRenamed) {
        finalName = cleanedDraftName;
      }
    }
    if (seedDocumentId !== null) {
      await caller.convex.mutation(api.documents.deleteDocument, { documentId: seedDocumentId as never });
    }
  } catch {
    if (isNewEmail) {
      await caller.convex.mutation(api.canvases.deleteCanvas, { canvasId: canvasId as never }).catch(() => undefined);
    }
    throw new McpToolError("Flock could not save the imported email.", {
      code: "UPSTREAM_FAILED",
      next: "Try the import again, or paste the HTML into the Import an email dialog in Flock.",
    });
  }

  let brandNote: string | null = null;
  if (brandKit !== null) {
    await caller.convex.mutation(api.brandKits.bindKitToCanvas, { canvasId: canvasId as never, sessionId: caller.sessionId, kitId: brandKit.kitId as never });
    brandNote = `Bound the brand "${brandKit.name}" to the email. The imported blocks keep their own styling until you restyle them with use_brand.`;
  }

  const draft = await loadOwnedDraft(caller, documentId);
  const screenshot = await progress.during("import.rendering", () => previewDoc({ doc: draft.doc, width: "desktop" }));
  const editorUrl = buildEditorUrl({ origin, documentId });
  return {
    emailId: canvasId,
    documentId,
    name: finalName,
    emailName: canvasTitle,
    isNewEmail,
    editorUrl,
    blockCount: converted.blockCount,
    warnings,
    unsupportedFeatures,
    isReportTrimmed,
    isFromPicture: source === null,
    brandNote,
    preview: { documentId, name: finalName, editorUrl, screenshot },
  };
}

export function describeImport(result: ImportedEmail): string {
  const lines = [
    `Imported the email as the draft "${result.name}" ${result.isNewEmail ? `in the new email "${result.emailName}"` : `in "${result.emailName}"`} (email ${result.emailId}, draft ${result.documentId}). ${result.blockCount} editable blocks.`,
  ];
  if (result.warnings.length === 0 && result.unsupportedFeatures.length === 0) {
    lines.push("Everything mapped to editable blocks with no warnings.");
  } else {
    lines.push("Tell the person what did not carry over:");
    for (const warning of result.warnings) {
      lines.push(`- ${warning.detail}`);
    }
    if (result.unsupportedFeatures.length > 0) {
      lines.push(`Unsupported parts left out: ${result.unsupportedFeatures.join(", ")}.`);
    }
    if (result.isReportTrimmed) {
      lines.push("The list is trimmed: the email had more warnings than Flock keeps.");
    }
  }
  lines.push(
    result.isFromPicture
      ? "Compare the draft with the picture: a word may have been misread, and button links point to example.com until you set them."
      : "Remote images keep their original links and are not copied into the content studio.",
  );
  if (result.brandNote !== null) {
    lines.push(result.brandNote);
  }
  return lines.join("\n");
}

export const registerImportTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "import_email",
    {
      title: "Import an existing email",
      description:
        "Bring an email that already exists into Flock as an editable draft. Pass exactly one of html (the email's HTML, up to 512 KB), url (a public https page of the email, such as its view in browser link) or imageUrl (a PNG or JPEG of the whole email, which costs 1 credit). A picture comes back with live text, buttons and dividers where Flock can match them; a tilted note, card or sign comes back as a picture with layers, so its words, colors and tilt can still be changed with layer_picture (pass its block id or image URL). Overlapped or drawn words stay cut-out pictures. The result says which and why, so tell the person. Compare the draft with the picture and fix any misread words. The HTML is converted to Flock blocks with the same importer as the Import an email dialog. It is a best-effort conversion: the result lists what could not be mapped (scripts, unsupported tags, background images, tracking pixels, relative links), so tell the person. Remote images keep their links. By default a new email is created (name it with emailName); pass emailId to add the draft to an email the person already has. Optionally pass brandKitId to bind a brand to the email. To learn a brand's style from several past campaigns, import them into one email (pass the first import's emailId to the rest), then call analyze_campaigns. Returns the draft id, email id, editor link and a screenshot.",
      inputSchema: z.object({
        html: z.string().min(1).max(MAX_HTML_INPUT_CHARS).optional().describe("The email's full HTML. Use this or url."),
        url: z.string().min(1).max(2048).optional().describe("Public https link to the email as a web page. Use this or html."),
        imageUrl: z.string().url().max(2048).optional().describe("Public https link to a PNG or JPEG of the whole email, up to 10 MB. For a local file, call upload_image first."),
        emailId: z.string().min(1).optional().describe("Add the draft to this existing email (from list_emails). Leave out to create a new email."),
        emailName: z.string().min(1).max(MAX_NAME_LENGTH).optional().describe("Name for the new email. Not used with emailId."),
        draftName: z.string().min(1).max(MAX_NAME_LENGTH).optional().describe("Name for the imported draft. Default \"Imported HTML\"."),
        brandKitId: z.string().min(1).optional().describe("A brand kit id from list_brands to bind to the email."),
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ html, url, imageUrl, emailId, emailName, draftName, brandKitId, idempotencyKey }, ctx) =>
      withIdempotency({
        caller,
        tool: "import_email",
        key: idempotencyKey,
        run: async () => {
          try {
            const result = await importEmail({
              caller,
              origin,
              html: html ?? null,
              url: url ?? null,
              imageUrl: imageUrl ?? null,
              emailId: emailId ?? null,
              emailName: emailName ?? null,
              draftName: draftName ?? null,
              brandKitId: brandKitId ?? null,
              progress: createProgress(ctx, 3),
            });
            const text = describeImport(result);
            const content: CallToolResult["content"] = [{ type: "text", text }, ...screenshotBlocks(result.preview)];
            return {
              content,
              structuredContent: {
                summary: text,
                emailId: result.emailId,
                documentId: result.documentId,
                name: result.name,
                emailName: result.emailName,
                isNewEmail: result.isNewEmail,
                editorUrl: result.editorUrl,
                blockCount: result.blockCount,
                warnings: result.warnings,
                unsupportedFeatures: result.unsupportedFeatures,
                isReportTrimmed: result.isReportTrimmed,
              },
            };
          } catch (error) {
            return errorResult(error);
          }
        },
      }),
  );
};

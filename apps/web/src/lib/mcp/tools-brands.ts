import "server-only";
import { z } from "zod";
import { emailDocumentSchema, ROOT_BLOCK_ID, type EmailDocument, type GlobalStyles } from "@flock/email-sdk";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { areGlobalsEqual, getLiveThemeVariations, type BrandKit } from "@/lib/brand-kit";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { silentProgress, type ToolProgress } from "./progress";
import { createProgress, decodeCursor, errorResult, pageRows, screenshotBlocks, type RegisterTools } from "./tool-kit";
import {
  buildEditorUrl,
  loadOwnedDraft,
  previewDraft,
  summarizeBrandKit,
  type DraftPreview,
} from "./tools";

/*
  Brands and themes: see the caller's brand kits, put one on an email, and
  switch an email's draft between its brand's theme variations.

  Each write follows the editor's own sequence:
    - use_brand: BrandKitSwitcher / ThemeMenu call bindKitToCanvas (binds the
      canvas and makes the kit active), then the "Updated brand available"
      prompt (BrandApplyDialog) calls applyBrandToDocuments to restyle drafts.
      bindKitToCanvas already activates the kit, so syncActiveKitForCanvas
      (which only runs when a canvas is opened) has nothing left to do.
    - apply_theme: ThemeMenu dispatches an applyTheme op with the variation's
      globals, then calls recordDocumentBrandPointer so the draft stays linked
      to its theme through brand updates.
*/

const MAX_SCREENSHOTS = 4;
const MAX_CANVASES_SCANNED = 25;

/*
  ---------------------------------------------------------------------------
  Ownership and lookup
  ---------------------------------------------------------------------------
*/

interface ResolvedEmail {
  canvasId: Id<"canvases">;
  title: string;
  /*
    The one draft the caller named, or null when they named only the email.
  */
  documentId: Id<"documents"> | null;
}

async function findOwnedCanvas(caller: McpCaller, emailId: string) {
  const canvases = await caller.convex.query(api.canvases.listMyCanvases, {});
  const canvas = canvases.find((entry) => entry.canvasId === emailId);
  if (canvas === undefined) {
    throw new McpToolError(`No email with id ${emailId}.`, { code: "NOT_FOUND", next: "Call list_emails for your email ids." });
  }
  return canvas;
}

/*
  An email is a canvas and must be one of the caller's; a draft's canvas must
  be too (loadOwnedDraft checks). Someone else's id reads as "not found".
*/
export async function resolveEmail({
  caller,
  emailId,
  documentId,
}: {
  caller: McpCaller;
  emailId: string | undefined;
  documentId: string | undefined;
}): Promise<ResolvedEmail> {
  if (emailId === undefined && documentId === undefined) {
    throw new McpToolError("Give an emailId or a documentId.", { code: "INVALID_INPUT", next: "Call list_emails for ids, then pass one." });
  }
  if (documentId !== undefined) {
    const draft = await loadOwnedDraft(caller, documentId);
    if (emailId !== undefined && emailId !== draft.canvasId) {
      throw new McpToolError(`Draft ${documentId} is not part of email ${emailId}.`, { code: "INVALID_INPUT", next: "Pass only one of them, or call list_emails to match them up." });
    }
    const canvas = await findOwnedCanvas(caller, draft.canvasId);
    return { canvasId: draft.canvasId, title: canvas.title, documentId: draft.documentId };
  }
  const canvas = await findOwnedCanvas(caller, emailId as string);
  return { canvasId: canvas.canvasId, title: canvas.title, documentId: null };
}

async function listDraftIds(caller: McpCaller, canvasId: Id<"canvases">) {
  const drafts = await caller.convex.query(api.documents.listDocumentsByCanvas, { canvasId });
  return drafts.map((draft) => ({ documentId: draft._id, name: draft.name }));
}

function toKitThemes(kit: BrandKit): Array<{ id: string; name: string }> {
  return getLiveThemeVariations(kit.variations).map((variation) => ({ id: variation.id, name: variation.name }));
}

function readRootGlobals(doc: EmailDocument): GlobalStyles | undefined {
  const root = doc[ROOT_BLOCK_ID];
  return root !== undefined && root.type === "root" ? root.properties.globals : undefined;
}

function hasSectionBackgroundOverrides(doc: EmailDocument): boolean {
  return Object.values(doc).some(
    (block) =>
      block.type === "section" &&
      (block.properties.innerBackgroundColor !== undefined || block.properties.outerBackgroundColor !== undefined),
  );
}

/*
  ---------------------------------------------------------------------------
  list_brands
  ---------------------------------------------------------------------------
*/

export interface ListedBrand {
  brandKitId: string;
  name: string;
  sourceUrl: string | null;
  isActive: boolean;
  isStarterKit: boolean;
  /*
    Null when the themes of this kit could not be read without changing
    which kit is active (a kit that is neither active nor on any email).
  */
  themes: Array<{ id: string; name: string }> | null;
  summary: string;
}

/*
  The kit list has no theme variations, and no read-only query returns a kit
  by id. The kits whose themes CAN be read without side effects are the
  active one and the ones bound to the caller's emails.
*/
async function readKnownKits(caller: McpCaller): Promise<Map<string, BrandKit>> {
  const known = new Map<string, BrandKit>();
  const active = await caller.convex.query(api.brandKits.getActiveBrandKit, { sessionId: caller.sessionId });
  if (active !== null) {
    known.set(active.kitId, active as unknown as BrandKit);
  }
  const canvases = await caller.convex.query(api.canvases.listMyCanvases, {});
  const resolved = await Promise.all(
    canvases
      .slice(0, MAX_CANVASES_SCANNED)
      .map((canvas) =>
        caller.convex.query(api.brandKits.getBrandKitForCanvas, { canvasId: canvas.canvasId }).catch(() => null),
      ),
  );
  for (const entry of resolved) {
    if (entry !== null && !known.has(entry.kitId)) {
      known.set(entry.kitId, entry.kit as unknown as BrandKit);
    }
  }
  return known;
}

export async function listBrands({
  caller,
  progress = silentProgress,
}: {
  caller: McpCaller;
  progress?: ToolProgress;
}): Promise<ListedBrand[]> {
  await progress.step("brands.listing");
  const kits = await caller.convex.query(api.brandKits.listBrandKits, { sessionId: caller.sessionId });
  const known = await readKnownKits(caller);
  return kits.map((entry) => {
    const kit = known.get(entry.kitId);
    return {
      brandKitId: entry.kitId,
      name: entry.name,
      sourceUrl: entry.sourceUrl ?? null,
      isActive: entry.isActive,
      isStarterKit: entry.isStarterKit,
      themes: kit === undefined ? null : toKitThemes(kit),
      summary:
        kit === undefined
          ? [`Brand: ${entry.name}`, entry.sourceUrl === undefined ? null : `Source: ${entry.sourceUrl}`]
              .filter((line): line is string => line !== null)
              .join("\n")
          : summarizeBrandKit(kit),
    };
  });
}

/*
  ---------------------------------------------------------------------------
  use_brand
  ---------------------------------------------------------------------------
*/

export interface UseBrandOutcome {
  emailId: string;
  brandKitId: string;
  brandName: string;
  restyledDrafts: string[];
  unchangedDrafts: string[];
  failedDrafts: string[];
  preview: DraftPreview | null;
}

export async function useBrand({
  caller,
  origin,
  emailId,
  documentId,
  brandKitId,
  shouldRestyle,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  emailId: string | undefined;
  documentId: string | undefined;
  brandKitId: string;
  shouldRestyle: boolean;
  progress?: ToolProgress;
}): Promise<UseBrandOutcome> {
  progress.setTotal(shouldRestyle ? 4 : 3);
  const email = await resolveEmail({ caller, emailId, documentId });
  const kits = await caller.convex.query(api.brandKits.listBrandKits, { sessionId: caller.sessionId });
  const kit = kits.find((entry) => entry.kitId === brandKitId);
  if (kit === undefined) {
    throw new McpToolError(`No brand kit with id ${brandKitId}. Call list_brands for your brands.`, { code: "NOT_FOUND", next: "Call list_brands for your brand kit ids." });
  }

  await progress.step("brands.binding", { name: kit.name });
  await caller.convex.mutation(api.brandKits.bindKitToCanvas, {
    canvasId: email.canvasId,
    sessionId: caller.sessionId,
    kitId: kit.kitId,
  });

  const drafts = await listDraftIds(caller, email.canvasId);
  const nameById = new Map(drafts.map((draft) => [draft.documentId as string, draft.name]));
  const targets = email.documentId === null ? drafts.map((draft) => draft.documentId) : [email.documentId];
  const restyledDrafts: string[] = [];
  const unchangedDrafts: string[] = [];
  const failedDrafts: string[] = [];
  if (shouldRestyle && targets.length > 0) {
    await progress.during(
      { step: "brands.restyling", values: { count: targets.length === 1 ? "1 draft" : `${targets.length} drafts` } },
      async () => {
        const applied = await caller.convex.mutation(api.brandKits.applyBrandToDocuments, {
          canvasId: email.canvasId,
          documentIds: targets,
          sessionId: caller.sessionId,
        });
        for (const result of applied.results) {
          const name = nameById.get(result.documentId) ?? result.documentId;
          if (result.outcome === "updated") {
            restyledDrafts.push(name);
          } else if (result.outcome === "already-current") {
            unchangedDrafts.push(name);
          } else {
            failedDrafts.push(name);
          }
        }
      },
    );
  }

  const previewTarget = email.documentId ?? drafts[0]?.documentId ?? null;
  const preview =
    previewTarget === null
      ? null
      : await previewDraft({ caller, origin, documentId: previewTarget, width: "desktop", progress });
  return {
    emailId: email.canvasId,
    brandKitId: kit.kitId,
    brandName: kit.name,
    restyledDrafts,
    unchangedDrafts,
    failedDrafts,
    preview,
  };
}

/*
  ---------------------------------------------------------------------------
  list_themes and apply_theme
  ---------------------------------------------------------------------------
*/

export interface EmailThemes {
  emailId: string;
  brandKitId: string;
  brandName: string;
  themes: Array<{ id: string; name: string }>;
  drafts: Array<{ documentId: string; name: string; currentThemeName: string | null }>;
}

async function readEmailBrand(caller: McpCaller, canvasId: Id<"canvases">) {
  const resolved = await caller.convex.query(api.brandKits.getBrandKitForCanvas, { canvasId });
  if (resolved === null) {
    throw new McpToolError("This email has no brand yet. Call use_brand to put one on it.", { code: "CONFLICT", next: "Call use_brand with a brandKitId from list_brands." });
  }
  const kit = resolved.kit as unknown as BrandKit;
  return { kitId: resolved.kitId, kit, variations: getLiveThemeVariations(kit.variations) };
}

async function readDraftDoc(caller: McpCaller, documentId: Id<"documents">) {
  const payload = await caller.convex.query(api.documents.getDocument, { documentId });
  const parsed = emailDocumentSchema.safeParse(payload?.doc);
  if (payload === null || !parsed.success) {
    throw new McpToolError("A draft of this email could not be read.", { code: "UPSTREAM_FAILED", next: "Try again, or open the email in Flock to check it." });
  }
  return { name: payload.name, doc: parsed.data };
}

export async function listThemes({
  caller,
  emailId,
  documentId,
}: {
  caller: McpCaller;
  emailId: string | undefined;
  documentId: string | undefined;
}): Promise<EmailThemes> {
  const email = await resolveEmail({ caller, emailId, documentId });
  const brand = await readEmailBrand(caller, email.canvasId);
  const drafts = await listDraftIds(caller, email.canvasId);
  const described = await Promise.all(
    drafts.map(async (draft) => {
      const { doc } = await readDraftDoc(caller, draft.documentId);
      const globals = readRootGlobals(doc);
      const match = brand.variations.find((variation) => areGlobalsEqual({ a: variation.globals, b: globals }));
      return { documentId: draft.documentId as string, name: draft.name, currentThemeName: match?.name ?? null };
    }),
  );
  return {
    emailId: email.canvasId,
    brandKitId: brand.kitId,
    brandName: brand.kit.name,
    themes: toKitThemes(brand.kit),
    drafts: described,
  };
}

export interface ApplyThemeOutcome {
  emailId: string;
  themeId: string;
  themeName: string;
  appliedDrafts: string[];
  alreadyThemedDrafts: string[];
  previews: DraftPreview[];
  isScreenshotLimited: boolean;
}

export async function applyTheme({
  caller,
  origin,
  emailId,
  documentId,
  theme,
  progress = silentProgress,
}: {
  caller: McpCaller;
  origin: string;
  emailId: string | undefined;
  documentId: string | undefined;
  theme: string;
  progress?: ToolProgress;
}): Promise<ApplyThemeOutcome> {
  progress.setTotal(3);
  const email = await resolveEmail({ caller, emailId, documentId });
  await progress.step("brands.themes");
  const brand = await readEmailBrand(caller, email.canvasId);
  const wanted = theme.trim().toLowerCase();
  const variation =
    brand.variations.find((entry) => entry.id === theme) ??
    brand.variations.find((entry) => entry.name.toLowerCase() === wanted);
  if (variation === undefined) {
    const names = brand.variations.map((entry) => `${entry.name} (${entry.id})`).join(", ");
    throw new McpToolError(
      `"${theme}" is not a theme of ${brand.kit.name}. ${names.length > 0 ? `Its themes are ${names}.` : "It has no themes."}`,
      { code: "NOT_FOUND", next: "Call list_themes for the theme names and ids." },
    );
  }

  const drafts = await listDraftIds(caller, email.canvasId);
  const targets = email.documentId === null ? drafts : drafts.filter((draft) => draft.documentId === email.documentId);
  const batchId = crypto.randomUUID();
  const appliedDrafts: string[] = [];
  const alreadyThemedDrafts: string[] = [];
  const touched: Array<Id<"documents">> = [];
  await progress.step("brands.applying", {
    name: variation.name,
    count: targets.length === 1 ? "1 draft" : `${targets.length} drafts`,
  });
  for (const target of targets) {
    const { doc } = await readDraftDoc(caller, target.documentId);
    /*
      The theme menu skips a draft that already wears the theme verbatim,
      unless a section carries a background override that applyTheme strips.
    */
    const isAlreadyApplied =
      areGlobalsEqual({ a: readRootGlobals(doc), b: variation.globals }) && !hasSectionBackgroundOverrides(doc);
    if (!isAlreadyApplied) {
      const result = await caller.convex.mutation(api.documents.applyOperations, {
        documentId: target.documentId,
        ops: [{ name: "applyTheme", globals: variation.globals }],
        context: {
          authorId: caller.userId,
          undoOwnerId: caller.sessionId,
          author: "agent",
          caller: "mcp",
          batchId,
        },
      });
      if (!result.isOk) {
        throw new McpToolError(`The editor refused the theme on "${target.name}".`, { code: "CONFLICT", next: "Call get_email_outline on that draft, then try apply_theme on it alone." });
      }
      appliedDrafts.push(target.name);
    } else {
      alreadyThemedDrafts.push(target.name);
    }
    /*
      Records which theme the draft now is an instance of, so it survives a
      brand update. A no-op unless the email is bound to this kit.
    */
    await caller.convex.mutation(api.brandKits.recordDocumentBrandPointer, {
      documentId: target.documentId,
      variationId: variation.id,
    });
    touched.push(target.documentId);
  }

  const previews: DraftPreview[] = [];
  const toShow = touched.slice(0, MAX_SCREENSHOTS);
  for (const id of toShow) {
    previews.push(
      await progress.during(
        { step: "brands.rendering", values: { name: targets.find((draft) => draft.documentId === id)?.name ?? "the draft" } },
        () => previewDraft({ caller, origin, documentId: id, width: "desktop" }),
      ),
    );
  }
  return {
    emailId: email.canvasId,
    themeId: variation.id,
    themeName: variation.name,
    appliedDrafts,
    alreadyThemedDrafts,
    previews,
    isScreenshotLimited: touched.length > toShow.length,
  };
}

/*
  ---------------------------------------------------------------------------
  Registration
  ---------------------------------------------------------------------------
*/

function joinNames(names: string[]): string {
  const quoted = names.map((name) => `"${name}"`);
  if (quoted.length <= 1) {
    return quoted.join("");
  }
  return `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
}

const DEFAULT_BRAND_LIMIT = 20;
const MAX_BRAND_LIMIT = 50;

const themeRefSchema = z.object({ id: z.string(), name: z.string() });

export const listBrandsOutputSchema = z.object({
  summary: z.string(),
  totalBrands: z.number().int(),
  nextCursor: z.string().nullable(),
  brands: z.array(
    z.object({
      brandKitId: z.string(),
      name: z.string(),
      sourceUrl: z.string().nullable(),
      isActive: z.boolean(),
      isStarterKit: z.boolean(),
      themes: z.array(themeRefSchema).nullable(),
      summary: z.string(),
    }),
  ),
});

export const listThemesOutputSchema = z.object({
  summary: z.string(),
  emailId: z.string(),
  brandKitId: z.string(),
  brandName: z.string(),
  themes: z.array(themeRefSchema),
  drafts: z.array(z.object({ documentId: z.string(), name: z.string(), currentThemeName: z.string().nullable() })),
});

export const registerBrandTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "list_brands",
    {
      title: "List your brands",
      description:
        "List your saved brand kits: id, name, source site, which one is active, its theme names and ids and a short summary. Use a brandKitId with use_brand or create_email_drafts. Themes show null for a kit that is neither active nor on any of your emails. When nextCursor is not null there are more: pass it as cursor to get the next page.",
      inputSchema: z.object({
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_BRAND_LIMIT)
          .optional()
          .describe(`How many brands to return. Default ${DEFAULT_BRAND_LIMIT}, at most ${MAX_BRAND_LIMIT}.`),
        cursor: z.string().max(500).optional().describe("The nextCursor of the previous page, unchanged. Leave out for the first page."),
      }),
      outputSchema: listBrandsOutputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit, cursor }, ctx) => {
      try {
        const offset = decodeCursor({ tool: "list_brands", cursor, filters: {} });
        const allBrands = await listBrands({ caller, progress: createProgress(ctx, 1) });
        const { page: brands, nextCursor } = pageRows({
          rows: allBrands,
          offset,
          limit: limit ?? DEFAULT_BRAND_LIMIT,
          filters: {},
        });
        const summary =
          brands.length === 0
            ? allBrands.length === 0
              ? "You have no brand kits yet. Call scrape_brand on a company's site to make one."
              : "No more brand kits."
            : `Showing ${brands.length} of ${allBrands.length} brand kit${allBrands.length === 1 ? "" : "s"}: ${brands
                .map((brand) => `${brand.name}${brand.isActive ? " (active)" : ""} [${brand.brandKitId}]`)
                .join("; ")}.`;
        const details = brands
          .map(
            (brand) =>
              `${brand.name} [${brand.brandKitId}]${brand.isActive ? " (active)" : ""}${
                brand.themes === null ? "" : `\n  Themes: ${brand.themes.map((t) => `${t.name} (${t.id})`).join(", ")}`
              }\n  ${brand.summary.replaceAll("\n", "\n  ")}`,
          )
          .join("\n");
        return {
          content: [
            {
              type: "text",
              text: [
                details.length > 0 ? `${summary}\n${details}` : summary,
                ...(nextCursor === null ? [] : [`More: pass cursor "${nextCursor}" for the next page.`]),
              ].join("\n"),
            },
          ],
          structuredContent: { summary, totalBrands: allBrands.length, nextCursor, brands },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "use_brand",
    {
      title: "Use a brand on an email",
      description:
        "Put one of your brand kits on an existing email, the way the editor's brand switcher does, then restyle its drafts with the brand's theme (the editor's \"Updated brand available\" update). Give emailId to restyle every draft or documentId for one draft. Set shouldRestyleDrafts to false to only switch the email's brand and leave the drafts as they look. Returns a screenshot of a draft.",
      inputSchema: z.object({
        brandKitId: z.string().min(1).describe("From list_brands or scrape_brand."),
        emailId: z.string().optional().describe("The email (canvas id) from create_email_drafts. Restyles every draft."),
        documentId: z.string().optional().describe("One draft's id. Restyles only that draft."),
        shouldRestyleDrafts: z
          .boolean()
          .optional()
          .describe("Restyle the drafts with the brand's theme. Default true."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ brandKitId, emailId, documentId, shouldRestyleDrafts }, ctx) => {
      try {
        const outcome = await useBrand({
          caller,
          origin,
          emailId,
          documentId,
          brandKitId,
          shouldRestyle: shouldRestyleDrafts !== false,
          progress: createProgress(ctx),
        });
        const parts = [`Email now uses the brand "${outcome.brandName}".`];
        if (outcome.restyledDrafts.length > 0) {
          parts.push(`Restyled ${joinNames(outcome.restyledDrafts)}.`);
        }
        if (outcome.unchangedDrafts.length > 0) {
          parts.push(`Already matched the brand: ${joinNames(outcome.unchangedDrafts)}.`);
        }
        if (outcome.failedDrafts.length > 0) {
          parts.push(`Could not restyle ${joinNames(outcome.failedDrafts)}.`);
        }
        const summary = parts.join(" ");
        return {
          content: [
            { type: "text", text: summary },
            ...(outcome.preview === null ? [] : screenshotBlocks(outcome.preview)),
          ],
          structuredContent: {
            summary,
            emailId: outcome.emailId,
            brandKitId: outcome.brandKitId,
            brandName: outcome.brandName,
            restyledDrafts: outcome.restyledDrafts,
            unchangedDrafts: outcome.unchangedDrafts,
            failedDrafts: outcome.failedDrafts,
            ...(outcome.preview === null
              ? {}
              : {
                  previewDocumentId: outcome.preview.documentId,
                  editorUrl: buildEditorUrl({ origin, documentId: outcome.preview.documentId }),
                }),
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "list_themes",
    {
      title: "List an email's themes",
      description:
        "List the theme variations of the brand an email uses (names and ids) and which theme each draft currently wears (null when it was edited away from every theme). Give emailId or documentId. Pass a theme id or name to apply_theme.",
      inputSchema: z.object({
        emailId: z.string().optional().describe("The email (canvas id)."),
        documentId: z.string().optional().describe("Any draft of the email."),
      }),
      outputSchema: listThemesOutputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ emailId, documentId }) => {
      try {
        const result = await listThemes({ caller, emailId, documentId });
        const summary = `${result.brandName} has ${result.themes.length} theme${result.themes.length === 1 ? "" : "s"}: ${result.themes
          .map((theme) => `${theme.name} (${theme.id})`)
          .join(", ")}. ${result.drafts
          .map((draft) => `${draft.name} [${draft.documentId}] wears ${draft.currentThemeName ?? "no saved theme"}`)
          .join("; ")}.`;
        return { content: [{ type: "text", text: summary }], structuredContent: { summary, ...result } };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "apply_theme",
    {
      title: "Apply a theme to drafts",
      description:
        "Apply one of the email's brand themes (from list_themes) to a draft or to every draft, the way the editor's theme menu does. Give documentId for one draft, or emailId alone for every draft. The change appears in the draft's history and can be undone in the editor. Returns screenshots.",
      inputSchema: z.object({
        theme: z.string().min(1).describe("A theme id or name from list_themes."),
        emailId: z.string().optional().describe("The email (canvas id). With no documentId, themes every draft."),
        documentId: z.string().optional().describe("One draft's id. Themes only that draft."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ theme, emailId, documentId }, ctx) => {
      try {
        const outcome = await applyTheme({ caller, origin, emailId, documentId, theme, progress: createProgress(ctx) });
        const parts = [`Theme "${outcome.themeName}":`];
        if (outcome.appliedDrafts.length > 0) {
          parts.push(`applied to ${joinNames(outcome.appliedDrafts)}.`);
        }
        if (outcome.alreadyThemedDrafts.length > 0) {
          parts.push(`${joinNames(outcome.alreadyThemedDrafts)} already wore it, so nothing changed there.`);
        }
        if (outcome.isScreenshotLimited) {
          parts.push(`Showing the first ${MAX_SCREENSHOTS} drafts.`);
        }
        const summary = parts.join(" ");
        return {
          content: [{ type: "text", text: summary }, ...outcome.previews.flatMap(screenshotBlocks)],
          structuredContent: {
            summary,
            emailId: outcome.emailId,
            themeId: outcome.themeId,
            themeName: outcome.themeName,
            appliedDrafts: outcome.appliedDrafts,
            alreadyThemedDrafts: outcome.alreadyThemedDrafts,
            drafts: outcome.previews.map((preview) => ({
              documentId: preview.documentId,
              name: preview.name,
              editorUrl: preview.editorUrl,
            })),
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};

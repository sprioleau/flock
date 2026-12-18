import {
  ROOT_BLOCK_ID,
  webFontSchema,
  type Block,
  type GlobalStyles,
  type Operation,
  type WebFont,
} from "@flock/email-sdk";
import type { BrandKitFonts } from "./brand-kit";

/*
  Brand web fonts: a kit keeps the brand's own font (Inter, Poppins) with
  its email-safe backup. Apple Mail and iOS Mail load the web font and show
  it; Gmail and Outlook skip it and show the backup.

  The kit's `fonts` stay the email-safe backup stacks (brand-kit-fonts.ts
  still guards them). `webFonts` names the brand fonts, where each loads
  from, and which role each one sets. Everything a draft needs comes out of
  one pure function, applyBrandWebFonts: the root `webFonts` entries the
  renderer turns into <link> or @font-face, and the globals font stacks
  with the web font first and the backup after it.

  A kit without web fonts gets null back, and every caller leaves the draft
  exactly as it was before this existed.
*/

export const BRAND_WEB_FONT_ROLES = ["heading", "body"] as const;
export type BrandWebFontRole = (typeof BRAND_WEB_FONT_ROLES)[number];

export const MAX_BRAND_WEB_FONTS = 4;

export interface BrandWebFont {
  /*
    The family name the stacks use, e.g. "Poppins".
  */
  family: string;
  /*
    https address of a stylesheet (Google Fonts, Bunny Fonts) or a font file.
  */
  url: string;
  /*
    The kit roles this font sets: headings, or body text and buttons.
  */
  roles: BrandWebFontRole[];
}

export interface BrandWebFontPlan {
  /*
    What goes on root.properties.webFonts.
  */
  rootWebFonts: WebFont[];
  /*
    Globals font-family keys to set; only the roles that have a web font.
  */
  globals: Partial<GlobalStyles>;
  /*
    Per role: the email-safe backup stack and the web stack that replaces it.
  */
  stacks: Partial<Record<BrandWebFontRole, { fallback: string; web: string }>>;
  /*
    Every role's email-safe stack, with or without a web font, so a run can
    be matched to its own role before any other.
  */
  fallbacks: Record<BrandWebFontRole, string>;
}

const GENERIC_FAMILY_NAMES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "inherit",
  "initial",
  "unset",
  "default",
]);

/*
  A family name as a CSS font-family stack needs it: bare when it is a
  single plain identifier, single-quoted otherwise (spaces, a leading digit,
  a generic keyword). Single quotes, like every email-safe stack Flock ships,
  so the stack sits safely inside a double-quoted style attribute.
*/
export function quoteFontFamily(family: string): string {
  const isPlainIdentifier = /^-?[A-Za-z_][A-Za-z0-9_-]*$/.test(family);
  if (isPlainIdentifier && !GENERIC_FAMILY_NAMES.has(family.toLowerCase())) {
    return family;
  }
  return `'${family.replace(/'/g, "\\'")}'`;
}

export function buildWebFontStack({ family, fallback }: { family: string; fallback: string }): string {
  return `${quoteFontFamily(family)}, ${fallback}`;
}

/*
  Two stacks are the same font when they match ignoring whitespace, case and
  the kind of quote.
*/
export function isSameFontStack(left: string, right: string): boolean {
  function normalize(stack: string) {
    return stack.replace(/\s+/g, "").replace(/"/g, "'").toLowerCase();
  }
  return normalize(left) === normalize(right);
}

/*
  Each family-and-address pair once, first occurrence kept.
*/
function dedupeWebFonts(fonts: WebFont[]): WebFont[] {
  const unique: WebFont[] = [];
  for (const font of fonts) {
    if (!unique.some((other) => other.family === font.family && other.url === font.url)) {
      unique.push(font);
    }
  }
  return unique;
}

function isLoadable(font: BrandWebFont): boolean {
  return webFontSchema.safeParse({ family: font.family, url: font.url }).success;
}

/*
  Hard problems with a kit's web fonts, as messages a person can act on.
  Empty array = valid (and no web fonts at all is valid).
*/
export function getBrandWebFontsValidationErrors(webFonts: readonly BrandWebFont[] | undefined): string[] {
  if (webFonts === undefined) {
    return [];
  }
  const errors: string[] = [];
  if (webFonts.length > MAX_BRAND_WEB_FONTS) {
    errors.push(`A brand kit holds at most ${MAX_BRAND_WEB_FONTS} web fonts.`);
  }
  const claimedRoles = new Set<BrandWebFontRole>();
  for (const font of webFonts) {
    const parsed = webFontSchema.safeParse({ family: font.family, url: font.url });
    if (!parsed.success) {
      errors.push(`The web font "${font.family}" needs a plain family name and an https address.`);
    }
    if (font.roles.length === 0) {
      errors.push(`The web font "${font.family}" must set the heading or the body font.`);
    }
    for (const role of font.roles) {
      if (!BRAND_WEB_FONT_ROLES.includes(role)) {
        errors.push(`The web font "${font.family}" has an unknown role "${String(role)}".`);
        continue;
      }
      if (claimedRoles.has(role)) {
        errors.push(`Only one web font can set the ${role} font.`);
      }
      claimedRoles.add(role);
    }
  }
  return errors;
}

/*
  THE function: given the kit's email-safe fonts and its web fonts, what a
  draft made from the kit sets. Null when there is nothing to change.

  Heading roles set heading1–3FontFamily; body roles set paragraphFontFamily
  and buttonFontFamily, the same split brand-kit-fonts.ts and
  expand-variations.ts use. The first loadable font for a role wins.
*/
export function applyBrandWebFonts({
  fonts,
  webFonts,
}: {
  fonts: BrandKitFonts;
  webFonts: readonly BrandWebFont[] | undefined;
}): BrandWebFontPlan | null {
  const loadable = (webFonts ?? []).filter(isLoadable);
  const stacks: BrandWebFontPlan["stacks"] = {};
  const usedFonts: BrandWebFont[] = [];
  for (const role of BRAND_WEB_FONT_ROLES) {
    const font = loadable.find((entry) => entry.roles.includes(role));
    if (font === undefined) {
      continue;
    }
    stacks[role] = { fallback: fonts[role], web: buildWebFontStack({ family: font.family, fallback: fonts[role] }) };
    if (!usedFonts.includes(font)) {
      usedFonts.push(font);
    }
  }
  if (usedFonts.length === 0) {
    return null;
  }
  const globals: Partial<GlobalStyles> = {};
  if (stacks.heading !== undefined) {
    globals.heading1FontFamily = stacks.heading.web;
    globals.heading2FontFamily = stacks.heading.web;
    globals.heading3FontFamily = stacks.heading.web;
  }
  if (stacks.body !== undefined) {
    globals.paragraphFontFamily = stacks.body.web;
    globals.buttonFontFamily = stacks.body.web;
  }
  const rootWebFonts = dedupeWebFonts(usedFonts.map((font) => ({ family: font.family, url: font.url })));
  return { rootWebFonts, globals, stacks, fallbacks: { heading: fonts.heading, body: fonts.body } };
}

/*
  The kit's themes with the web stacks in their font keys, so a draft that
  wears a theme also wears the brand font and still matches the theme
  (theme identity is payload equality first: brand-theme-link.ts). The same
  array back for a kit without web fonts.
*/
export function applyBrandWebFontsToVariations<Variation extends { globals: Record<string, unknown> }>({
  variations,
  fonts,
  webFonts,
}: {
  variations: Variation[];
  fonts: BrandKitFonts;
  webFonts: readonly BrandWebFont[] | undefined;
}): Variation[] {
  const plan = applyBrandWebFonts({ fonts, webFonts });
  if (plan === null) {
    return variations;
  }
  return variations.map((variation) => ({ ...variation, globals: { ...variation.globals, ...plan.globals } }) as Variation);
}

/*
  The web stack for a run or button whose font is one of the kit's backup
  stacks, or null to leave it alone. A stack equal to the backup of the
  role the text sits in belongs to that role, even when the other role's
  backup is the same stack (most kits use one stack for both), so a
  heading-only web font never reaches body copy. Only a stack that is just
  the other role's backup takes that role's web stack.
*/
function pickWebStack({
  stack,
  preferredRole,
  plan,
}: {
  stack: string;
  preferredRole: BrandWebFontRole;
  plan: BrandWebFontPlan;
}): string | null {
  const otherRole: BrandWebFontRole = preferredRole === "heading" ? "body" : "heading";
  for (const role of [preferredRole, otherRole]) {
    if (isSameFontStack(stack, plan.fallbacks[role])) {
      return plan.stacks[role]?.web ?? null;
    }
  }
  return null;
}

type JsonNode = { type?: unknown; content?: unknown; marks?: unknown; [key: string]: unknown };

function rewriteTextNode({
  node,
  role,
  plan,
}: {
  node: JsonNode;
  role: BrandWebFontRole;
  plan: BrandWebFontPlan;
}): { node: JsonNode; hasChanged: boolean } {
  const nodeRole: BrandWebFontRole = node.type === "heading" ? "heading" : node.type === "paragraph" ? "body" : role;
  let hasChanged = false;
  let next: JsonNode = node;
  if (Array.isArray(node.marks)) {
    const marks = node.marks.map((mark: { type?: unknown; attrs?: { fontFamily?: unknown } }) => {
      if (mark.type !== "textStyle" || typeof mark.attrs?.fontFamily !== "string") {
        return mark;
      }
      const web = pickWebStack({ stack: mark.attrs.fontFamily, preferredRole: nodeRole, plan });
      if (web === null) {
        return mark;
      }
      hasChanged = true;
      return { ...mark, attrs: { ...mark.attrs, fontFamily: web } };
    });
    next = { ...next, marks };
  }
  if (Array.isArray(node.content)) {
    const content = node.content.map((child: JsonNode) => {
      const rewritten = rewriteTextNode({ node: child, role: nodeRole, plan });
      hasChanged = hasChanged || rewritten.hasChanged;
      return rewritten.node;
    });
    next = { ...next, content };
  }
  return hasChanged ? { node: next, hasChanged } : { node, hasChanged };
}

/*
  Text runs in saved components and rebuilt slices often carry a textStyle
  fontFamily mark equal to the kit's backup stack (an imported email set
  every run inline). That mark beats the globals, so the web font would
  never show. This moves exactly those runs, and button and link fonts set
  to a backup stack, onto the web stack. Any other font is a deliberate
  choice and stays. Blocks that change are copied; the rest come back as is.
*/
export function rewriteFallbackFontsInBlocks({
  blocks,
  fonts,
  webFonts,
}: {
  blocks: Block[];
  fonts: BrandKitFonts;
  webFonts: readonly BrandWebFont[] | undefined;
}): Block[] {
  const plan = applyBrandWebFonts({ fonts, webFonts });
  if (plan === null) {
    return blocks;
  }
  return blocks.map((block) => rewriteBlockFonts({ block, plan }));
}

function rewriteBlockFonts({ block, plan }: { block: Block; plan: BrandWebFontPlan }): Block {
  const properties = block.properties as Record<string, unknown>;
  if (block.type === "text") {
    const rewritten = rewriteTextNode({ node: properties.text as JsonNode, role: "body", plan });
    return rewritten.hasChanged ? ({ ...block, properties: { ...properties, text: rewritten.node } } as Block) : block;
  }
  if ((block.type === "button" || block.type === "link") && typeof properties.fontFamily === "string") {
    const web = pickWebStack({ stack: properties.fontFamily, preferredRole: "body", plan });
    return web === null ? block : ({ ...block, properties: { ...properties, fontFamily: web } } as Block);
  }
  return block;
}

/*
  A draft's ops made from a kit, with the kit's web fonts applied: every
  applyTheme takes the web stacks, every added block has its backup-stack
  fonts moved onto them, and one op puts the root web fonts in place. With
  no applyTheme in the ops the stacks are merged into the globals instead.
  The same ops back for a kit without web fonts.
*/
export function applyBrandWebFontsToOps({
  ops,
  fonts,
  webFonts,
}: {
  ops: Operation[];
  fonts: BrandKitFonts;
  webFonts: readonly BrandWebFont[] | undefined;
}): Operation[] {
  const plan = applyBrandWebFonts({ fonts, webFonts });
  if (plan === null) {
    return ops;
  }
  let hasTheme = false;
  const rewritten = ops.map((op): Operation => {
    if (op.name === "applyTheme") {
      hasTheme = true;
      return { ...op, globals: { ...op.globals, ...plan.globals } };
    }
    if (op.name === "addSection") {
      return {
        ...op,
        section: rewriteBlockFonts({ block: op.section as Block, plan }) as typeof op.section,
        ...(op.children === undefined
          ? {}
          : { children: op.children.map((block) => rewriteBlockFonts({ block: block as Block, plan })) as typeof op.children }),
      };
    }
    if (op.name === "addBlock") {
      return { ...op, block: rewriteBlockFonts({ block: op.block as Block, plan }) as typeof op.block };
    }
    return op;
  });
  return [
    ...rewritten,
    ...(hasTheme ? [] : [{ name: "updateDocumentSettings", globals: plan.globals } as Operation]),
    buildRootWebFontsOp(plan),
  ];
}

/*
  The op that puts the plan's fonts on root.properties.webFonts.
*/
export function buildRootWebFontsOp(plan: Pick<BrandWebFontPlan, "rootWebFonts">): Operation {
  return { name: "updateBlockProperties", blockId: ROOT_BLOCK_ID, properties: { webFonts: plan.rootWebFonts } } as Operation;
}

const GLOBAL_FONT_KEYS = [
  "heading1FontFamily",
  "heading2FontFamily",
  "heading3FontFamily",
  "paragraphFontFamily",
  "buttonFontFamily",
] as const;

/*
  The kit web fonts a set of globals actually names: a font counts when its
  family leads one of the font stacks. For paths that already apply a kit
  theme (a stored kit's themes carry the web stacks) and only need the root
  web fonts to go with it. A page style or any theme that names none of
  them gets an empty list, so nothing is loaded for a font nobody uses.
*/
export function pickBrandWebFontsForGlobals({
  globals,
  webFonts,
}: {
  globals: Partial<GlobalStyles> | undefined;
  webFonts: readonly BrandWebFont[] | undefined;
}): WebFont[] {
  if (globals === undefined || webFonts === undefined || webFonts.length === 0) {
    return [];
  }
  const leadingFamilies = new Set(
    GLOBAL_FONT_KEYS.flatMap((key) => {
      const stack = globals[key];
      if (typeof stack !== "string") {
        return [];
      }
      const first = stack.split(",")[0]?.trim().replace(/^['"]|['"]$/g, "") ?? "";
      return first.length === 0 ? [] : [first.toLowerCase()];
    }),
  );
  return dedupeWebFonts(
    webFonts
      .filter(isLoadable)
      .filter((font) => leadingFamilies.has(font.family.toLowerCase()))
      .map((font) => ({ family: font.family, url: font.url })),
  );
}

/*
  The root web-fonts op for globals that lead with kit web fonts, or no op.
  A draft that already loads other fonts keeps them: the kit's are added
  beside them (the SDK allows 8), and nothing is written when every font
  the globals need is already there.
*/
export function buildBrandWebFontOpsForGlobals({
  globals,
  webFonts,
  currentWebFonts = [],
}: {
  globals: Partial<GlobalStyles> | undefined;
  webFonts: readonly BrandWebFont[] | undefined;
  currentWebFonts?: readonly WebFont[];
}): Operation[] {
  const missing = pickBrandWebFontsForGlobals({ globals, webFonts }).filter(
    (font) => !currentWebFonts.some((current) => current.family === font.family && current.url === font.url),
  );
  return missing.length === 0 ? [] : [buildRootWebFontsOp({ rootWebFonts: [...currentWebFonts, ...missing].slice(0, MAX_ROOT_WEB_FONTS) })];
}

/*
  The SDK's cap on root.properties.webFonts.
*/
const MAX_ROOT_WEB_FONTS = 8;

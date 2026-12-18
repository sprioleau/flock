import { DIVIDER_IMAGE_PATH_PREFIX, type Block, type ImageBlock } from "@flock/email-sdk";

/*
  Does this photo show what its slot's copy says? The one matcher both image
  fill paths use (the in-app agent's agent-image-fill and the MCP composer's
  brand-images, which hands its ops to the same fill).

  WHY. Batch 02 of the MCP benchmark put a kettle under "Espresso Series 1",
  a mug under "Atmos Vacuum Canister" and a focaccia under "Frizzle High
  Heat Cooking Oil": the pool handed photos out in order and never read what
  they were. Scraped kit images carry their page's alt text, library images
  a name, alt text or prompt, and many addresses a readable file name; the
  slot carries its own alt text, its card's title and caption.

  THE RULES, per slot:
  - A slot that NAMES A PRODUCT (a card or row titled with a name, in a
    section that shows a price or lists two or more titled photos) takes the
    photo whose description shares the name's identifying words ("Frizzle"
    in "Frizzle High Heat Cooking Oil"; words every product name in the
    email shares, like "olive oil", do not identify one). Failing that it
    takes a neutral photo (no description, or one that names nothing). It
    NEVER takes a photo that names a different product: that slot keeps its
    sample instead (the MCP path then drops the photo, see brand-images).
  - Any other slot (a hero, a feature) prefers a photo that shares words
    with its copy, then a neutral one, then a named one, and last a photo
    that another slot in the email names: that photo is spoken for.

  With no descriptions at all every photo is neutral and the hand-out order
  decides, exactly as before.
*/

const STOP_WORDS: ReadonlySet<string> = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "into", "is", "it", "its", "of", "on",
  "or", "our", "the", "their", "this", "that", "to", "with", "you", "your", "new", "shop", "buy", "now",
  "image", "images", "photo", "photos", "picture", "product", "products", "shot", "view", "img", "jpg", "jpeg",
  "png", "webp", "gif", "svg", "avif", "copy", "final", "web", "large", "small", "hero", "banner", "logo",
  "dsc", "dscf", "pxl", "screenshot", "untitled", "upload", "uploaded", "generated",
]);

function normalize(text: string): string {
  return text.normalize("NFKD").replace(/[̀-ͯ]/g, "");
}

function singular(token: string): string {
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

/*
  Lowercase content words: no stop words, no single letters, plural "s"
  dropped so "bottles" meets "bottle".
*/
export function tokenizeImageText(text: string): string[] {
  return normalize(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token))
    .map(singular);
}

/*
  The readable words of an address's file name ("graza-frizzle-1.jpg"
  gives "graza frizzle"). Hash-like chunks (storage ids) say nothing.
*/
export function readFileNameWords(src: string): string {
  let fileName: string;
  try {
    fileName = decodeURIComponent(new URL(src).pathname.split("/").pop() ?? "");
  } catch {
    return "";
  }
  return fileName
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .split(/[^a-zA-Z0-9]+/)
    .filter((part) => /^[a-zA-Z]{3,}$/.test(part) && !/^[a-f]{6,}$/i.test(part))
    .join(" ");
}

/*
  Does a description name a specific thing? A quoted name, an acronym, a
  model number, or a capitalized word that does not start the description
  ("Corvo EKG Electric Kettle", "Carter Move Mug"). The brand's own name
  does not count: "Fellow holiday gifts" is a brand photo.
*/
export function isNamingDescription({ text, brandTokens }: { text: string; brandTokens: ReadonlySet<string> }): boolean {
  if (/["“”«»]\s*[^"“”«»\s][^"“”«»]*["“”«»]/.test(text)) return true;
  const words = normalize(text)
    .split(/\s+/)
    .map((word) => word.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, ""))
    .filter((word) => word.length > 0);
  const isCapitalized = (word: string): boolean => /^[A-Z][a-z]/.test(word) || /^[A-Z]{2,}$/.test(word);
  const isOwnWord = (word: string): boolean =>
    !brandTokens.has(singular(word.toLowerCase())) && !STOP_WORDS.has(word.toLowerCase());
  return words.some((word, index) => {
    if (!isOwnWord(word)) return false;
    if (/^[A-Z]{2,}$/.test(word)) return true;
    if (/\d/.test(word) && /[a-z]/i.test(word)) return true;
    if (!isCapitalized(word)) return false;
    if (index > 0) return true;
    const next = words[1];
    return next !== undefined && isCapitalized(next) && isOwnWord(next);
  });
}

/*
  What a slot's copy says about the photo it wants: the image's own alt
  text, its card's title (the first heading, else the first line) and the
  rest of the card's text.
*/
export interface SlotCopy {
  alt: string;
  title: string;
  caption: string;
}

interface TextNode {
  type?: string;
  text?: string;
  content?: TextNode[];
}

function inlineText(node: TextNode): string {
  if (typeof node.text === "string") return node.text;
  return (node.content ?? []).map(inlineText).join("");
}

function readTextBlock(block: Block): { heading: string; lines: string[] } {
  const doc = (block.properties as { text?: TextNode }).text;
  const nodes = doc?.content ?? [];
  const heading = nodes.find((node) => node.type === "heading");
  return {
    heading: heading === undefined ? "" : inlineText(heading).trim(),
    lines: nodes
      .filter((node) => node !== heading)
      .map((node) => inlineText(node).trim())
      .filter((line) => line.length > 0),
  };
}

function collectLeafTexts(block: Block, byId: ReadonlyMap<string, Block>): Block[] {
  if (block.type === "text") return [block];
  return ((block as { childrenIds?: readonly string[] }).childrenIds ?? []).flatMap((id) => {
    const child = byId.get(id);
    return child === undefined || child.type === "image" ? [] : collectLeafTexts(child, byId);
  });
}

function copyOfTexts({ alt, texts }: { alt: string; texts: readonly Block[] }): SlotCopy {
  const read = texts.map(readTextBlock);
  const heading = read.find((entry) => entry.heading.length > 0)?.heading;
  const lines = read.flatMap((entry) => [...(entry.heading.length > 0 && entry.heading !== heading ? [entry.heading] : []), ...entry.lines]);
  const title = heading ?? lines[0] ?? "";
  const caption = (heading === undefined ? lines.slice(1) : lines).join(" ");
  return { alt, title, caption };
}

/*
  The copy around one image of a section: the text in its own column (a
  product card), else the text in the other column of a two-column row (a
  photo beside its copy), else the section's own top-level text (a full
  width photo above a heading).
*/
export function readImageSlotCopy({
  image,
  section,
  children,
}: {
  image: ImageBlock;
  section: Block;
  children: readonly Block[];
}): SlotCopy {
  const byId = new Map<string, Block>([[section.id, section], ...children.map((block) => [block.id, block] as const)]);
  const alt = typeof image.properties.alt === "string" ? image.properties.alt : "";
  const parent = image.parentId === null ? undefined : byId.get(image.parentId);
  if (parent === undefined || parent.id === section.id) {
    const ownTexts = section.childrenIds.flatMap((id) => {
      const child = byId.get(id);
      return child?.type === "text" ? [child] : [];
    });
    return copyOfTexts({ alt, texts: ownTexts });
  }
  const ownTexts = collectLeafTexts(parent, byId);
  if (ownTexts.length > 0) return copyOfTexts({ alt, texts: ownTexts });
  const row = parent.parentId === null ? undefined : byId.get(parent.parentId);
  if (row?.type === "row" && row.childrenIds.length === 2) {
    const otherId = row.childrenIds.find((id) => id !== parent.id);
    const other = otherId === undefined ? undefined : byId.get(otherId);
    if (other !== undefined) return copyOfTexts({ alt, texts: collectLeafTexts(other, byId) });
  }
  return { alt, title: "", caption: "" };
}

/*
  The copy of a whole section, for a photo painted behind it.
*/
export function readSectionCopy({ section, children }: { section: Block; children: readonly Block[] }): SlotCopy {
  const byId = new Map<string, Block>([[section.id, section], ...children.map((block) => [block.id, block] as const)]);
  return copyOfTexts({ alt: "", texts: collectLeafTexts(section, byId) });
}

export interface ImageSlot {
  /*
    The image block's id, or the section's for a background photo.
  */
  id: string;
  copy: SlotCopy;
  isProductNamed: boolean;
}

export interface SlotMatch {
  /*
    0: the photo shows what the slot names. 1: it shares words with the
    slot's copy. 2: neutral. 3: it names something else. 4: another slot in
    the email names it.
  */
  tier: number;
  /*
    How many words it shares; more is better within a tier.
  */
  strength: number;
  /*
    True when the slot names a product and the photo names a different one.
  */
  isExcluded: boolean;
}

export const NEUTRAL_MATCH: SlotMatch = { tier: 2, strength: 0, isExcluded: false };

export interface SlotMatcher {
  match: (args: { slotId: string; src: string }) => SlotMatch;
}

interface DescribedImage {
  tokens: ReadonlySet<string>;
  isNamed: boolean;
  /*
    The description's runs of name-like words ("Pirch Espresso Glasses" in
    "Two green Pirch Espresso Glasses by Fellow"), as content tokens.
  */
  nameRuns: readonly ReadonlySet<string>[];
}

/*
  Words that say who a product is for, not which product it is: "Women's
  Tree Runner" and "Tree Runner" are the same shoe.
*/
const AUDIENCE_WORDS: ReadonlySet<string> = new Set(["men", "mens", "women", "womens", "kid", "kids", "unisex", "boy", "girl", "baby"]);

const CAMERA_FILE_PREFIXES: ReadonlySet<string> = new Set(["img", "dsc", "dscf", "dscn", "pxl", "gopr", "mvimg", "photo", "image"]);

/*
  A description that is only a camera's file name ("IMG_1019.JPG",
  "_87A1476.jpg") says nothing about the picture. A file name with a word
  in it ("frizzle.jpg") still does.
*/
export function isFileNameText(text: string): boolean {
  const match = /^([^\s]+)\.(jpe?g|png|gif|webp|heic|heif|avif|tiff?|bmp)$/i.exec(text.trim());
  if (match === null) return false;
  return !match[1]!
    .split(/[^a-zA-Z0-9]+/)
    .some((part) => /^[a-zA-Z]{3,}$/.test(part) && !CAMERA_FILE_PREFIXES.has(part.toLowerCase()) && !/^[a-f]{6,}$/i.test(part));
}

/*
  Runs of consecutive name-like words (capitalized, all capitals, quoted or
  with a digit). Lowercase words and separators such as dashes, brackets
  and commas end a run, so "Women's Tree Runner NZ - Medium Grey" gives
  "Women's Tree Runner NZ" and "Medium Grey".
*/
function readNameRuns({ text, brandTokens }: { text: string; brandTokens: ReadonlySet<string> }): Set<string>[] {
  const runs: Set<string>[] = [];
  let current: string[] = [];
  function close(): void {
    const tokens = new Set(
      tokenizeImageText(current.join(" ")).filter((token) => !brandTokens.has(token) && !AUDIENCE_WORDS.has(token)),
    );
    if (tokens.size > 0) runs.push(tokens);
    current = [];
  }
  for (const piece of normalize(text).split(/(\s+|[-–—(),|:;/])/)) {
    const word = piece.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "");
    if (piece.trim().length === 0) continue;
    if (word.length === 0) {
      close();
      continue;
    }
    const isNameLike = /^[A-Z]/.test(word) || /\d/.test(word);
    if (isNameLike) {
      current.push(word);
    } else {
      close();
    }
  }
  close();
  return runs;
}

/*
  A photo that names a product shares a word with the slot's product name,
  but is it the same product? Only when at least half of the words in the
  photo's own product name are in the slot's: "Pirch Espresso Glasses"
  shares only "espresso" with "Espresso Series 1" and is a different
  product, while "Corvo EKG Electric Kettle" is the kettle the slot names.
  A shared word that sits in no name run (a lowercase mention) is not
  judged here.
*/
function isSameNamedProduct({
  image,
  slotName,
  identifying,
}: {
  image: DescribedImage;
  slotName: ReadonlySet<string>;
  identifying: ReadonlySet<string>;
}): boolean {
  const runs = image.nameRuns.filter((run) => intersectionSize(run, identifying) > 0);
  if (runs.length === 0) return true;
  return runs.some((run) => intersectionSize(run, slotName) * 2 >= run.size);
}

function intersectionSize(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  let count = 0;
  for (const token of left) if (right.has(token)) count += 1;
  return count;
}

export function buildSlotMatcher({
  slots,
  descriptions,
  brandName,
}: {
  slots: readonly ImageSlot[];
  /*
    What is known of each photo by address: alt text, a library name or
    prompt. The address's file name words are read in as well.
  */
  descriptions?: ReadonlyMap<string, string>;
  brandName?: string;
}): SlotMatcher {
  const brandTokens = new Set(tokenizeImageText(brandName ?? ""));
  const withoutBrand = (tokens: readonly string[]): Set<string> => new Set(tokens.filter((token) => !brandTokens.has(token)));
  const copyTokens = new Map<string, Set<string>>();
  const nameTokens = new Map<string, Set<string>>();
  for (const slot of slots) {
    const { alt, title, caption } = slot.copy;
    copyTokens.set(slot.id, withoutBrand(tokenizeImageText(`${alt} ${title} ${caption}`)));
    if (slot.isProductNamed) nameTokens.set(slot.id, withoutBrand(tokenizeImageText(`${title} ${alt}`)));
  }
  /*
    The words that tell one named product from the others in this email.
  */
  const identifying = new Map<string, Set<string>>();
  for (const [slotId, tokens] of nameTokens) {
    const shared = new Set<string>();
    for (const [otherId, otherTokens] of nameTokens) {
      if (otherId === slotId) continue;
      for (const token of otherTokens) shared.add(token);
    }
    const own = new Set([...tokens].filter((token) => !shared.has(token)));
    identifying.set(slotId, own.size > 0 ? own : tokens);
  }
  const described = new Map<string, DescribedImage>();
  function describe(src: string): DescribedImage {
    const known = described.get(src);
    if (known !== undefined) return known;
    const description = descriptions?.get(src) ?? "";
    const text = `${description} ${readFileNameWords(src)}`.trim();
    const isNamed = text.length > 0 && isNamingDescription({ text, brandTokens });
    const image: DescribedImage = {
      tokens: withoutBrand(tokenizeImageText(text)),
      isNamed,
      nameRuns: isNamed ? readNameRuns({ text: description, brandTokens }) : [],
    };
    described.set(src, image);
    return image;
  }
  function isClaimedByOther({ slotId, tokens }: { slotId: string; tokens: ReadonlySet<string> }): boolean {
    for (const [otherId, otherIdentifying] of identifying) {
      if (otherId !== slotId && intersectionSize(otherIdentifying, tokens) > 0) return true;
    }
    return false;
  }
  return {
    match({ slotId, src }) {
      const image = describe(src);
      if (image.tokens.size === 0) return NEUTRAL_MATCH;
      const copy = copyTokens.get(slotId) ?? new Set<string>();
      const shared = intersectionSize(copy, image.tokens);
      const own = identifying.get(slotId);
      if (own !== undefined) {
        const named = intersectionSize(own, image.tokens);
        const slotName = nameTokens.get(slotId) ?? own;
        if (named > 0 && isSameNamedProduct({ image, slotName, identifying: own })) {
          return { tier: 0, strength: named * 2 + shared, isExcluded: false };
        }
        if (named > 0) return { tier: 3, strength: 0, isExcluded: true };
        if (image.isNamed || isClaimedByOther({ slotId, tokens: image.tokens })) {
          return { tier: 3, strength: 0, isExcluded: true };
        }
        return shared > 0 ? { tier: 1, strength: shared, isExcluded: false } : NEUTRAL_MATCH;
      }
      if (isClaimedByOther({ slotId, tokens: image.tokens })) return { tier: 4, strength: 0, isExcluded: false };
      if (shared > 0) return { tier: image.isNamed ? 1 : 0, strength: shared, isExcluded: false };
      return image.isNamed ? { tier: 3, strength: 0, isExcluded: false } : NEUTRAL_MATCH;
    },
  };
}

/*
  What each photo is known to show, by address, from both pools: the kit's
  scraped source images (their page's alt text) and library rows (alt
  text, display name and, for a generated image, its prompt).
*/
export function buildImageDescriptions({
  sourceImages = [],
  libraryImages = [],
}: {
  sourceImages?: readonly { url: string; alt?: string }[];
  libraryImages?: readonly { url: string; alt?: string; name?: string; prompt?: string }[];
}): Map<string, string> {
  const descriptions = new Map<string, string>();
  function add(url: string, parts: readonly (string | undefined)[]): void {
    const text = parts
      .filter((part): part is string => part !== undefined && part.trim().length > 0 && !isFileNameText(part))
      .join(". ");
    if (text.length === 0) return;
    const known = descriptions.get(url);
    descriptions.set(url, known === undefined ? text : `${known}. ${text}`);
  }
  for (const image of sourceImages) add(image.url, [image.alt]);
  for (const image of libraryImages) add(image.url, [image.alt, image.name, image.prompt]);
  return descriptions;
}

/*
  An image Flock's renderer draws (a shaped section divider at
  <origin>/d/v1/<shape>-...png) rather than a photo of anything. It is never
  a candidate for a photo slot: a slant divider once filled an arch photo
  tile because the MCP path took every image already in the ops for a
  caller's photo.
*/
export function isRendererAssetSrc(src: string): boolean {
  let path: string;
  try {
    path = new URL(src).pathname;
  } catch {
    return false;
  }
  return path.startsWith(DIVIDER_IMAGE_PATH_PREFIX) && /\.png$/i.test(path);
}

export function isRendererAssetImage(image: ImageBlock): boolean {
  return image.properties.divider !== undefined || isRendererAssetSrc(image.properties.src);
}

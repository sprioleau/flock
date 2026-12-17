import {
  DEFAULT_GLOBAL_STYLES,
  createTextDoc,
  type Block,
  type EmailDocument,
  type SectionBlock,
  type TextDoc,
} from "@flock/email-sdk";
import { cloneSubtreeWithFreshIds, collectSubtreeBlocks } from "../block-subtree";

/*
  Brand components: a module lifted out of one of the brand's own emails
  (an imported past campaign) and reused, with new copy and photos, in a new
  draft.

  Flock's catalog sections are theme-native on purpose, so a draft built only
  from them reads as "a Flock email" whatever the brand. A brand that already
  sends email has its own modules: the photo, two lines and a pill button on
  a colored band, the logo strip, the nickname rows. Reusing those modules,
  exactly as the brand built them, is what makes a new email look like the
  ones it sent. The agent picks the modules (analyze_campaigns lists the ones
  that recur), saves each as a component, then composes new drafts from
  them, filling every slot with the new campaign's copy and photos.

  A component is one section subtree in the saved-section (restoreBlocks)
  shape, so it inserts like any saved section. Its SLOTS are the leaves the
  new campaign fills: text, buttons, links and photos, addressed by the
  stored block id.

  Pure: no Convex, no network.
*/

export type SlotKind = "text" | "button" | "link" | "image";

export interface ComponentSlot {
  slotId: string;
  kind: SlotKind;
  /*
    "heading1" to "heading3" or "paragraph" for text; "logo" for a logo
    image; otherwise the kind.
  */
  role: string;
  /*
    What the reference said or showed, so the agent can write the same
    kind of thing: the copy (clamped), the button label, the photo's alt.
  */
  sample: string;
  wordCount: number;
  /*
    Images only: display width in pixels, when the reference set one.
  */
  width?: number;
  /*
    Images only: the reference's own picture, to pass to generate_images as
    a reference when making new lettering or art in the same hand.
  */
  src?: string;
}

export type SlotFill =
  | { keep: true }
  | { remove: true }
  | { text: string }
  | { label: string; href?: string }
  | { src: string; alt: string; href?: string };

export type SlotFills = Record<string, SlotFill>;

const SAMPLE_MAX_CHARS = 120;
export const MAX_COMPONENT_SECTIONS = 6;

/*
  ---------------------------------------------------------------------------
  Lifting a module out of a document
  ---------------------------------------------------------------------------
*/

function backgroundKey(section: SectionBlock): string {
  const { innerBackgroundColor, surface, backgroundImageUrl } = section.properties;
  return `${(innerBackgroundColor ?? "").toLowerCase()}|${surface ?? ""}|${backgroundImageUrl ?? ""}`;
}

export class ComponentError extends Error {}

/*
  One component from consecutive sections of a document. Email HTML imports
  as many thin sections (headline, paragraph and button each in their own),
  so a module is usually several; they are merged into one section, which
  needs them to share a background. The first section's properties win.
*/
/*
  A section with no color of its own shows the page ground of the email it
  sits in. A past campaign's ground is not the new draft's: a kit whose
  theme ground is dark would turn a white module dark under its own dark
  copy. The component keeps the ground it was seen on.
*/
function withSourceGround(section: SectionBlock, doc: EmailDocument): SectionBlock {
  const { innerBackgroundColor, surface, backgroundImageUrl } = section.properties;
  const hasOwnColor = innerBackgroundColor !== undefined && innerBackgroundColor.trim().toLowerCase() !== "transparent";
  if (hasOwnColor || surface !== undefined || backgroundImageUrl !== undefined) return section;
  const root = doc.root;
  const ground = (root?.type === "root" ? root.properties.globals?.contentBackgroundColor : undefined) ?? DEFAULT_GLOBAL_STYLES.contentBackgroundColor;
  return { ...section, properties: { ...section.properties, innerBackgroundColor: ground } };
}

export function liftComponent({ doc, sectionIds }: { doc: EmailDocument; sectionIds: string[] }): Block[] {
  if (sectionIds.length === 0 || sectionIds.length > MAX_COMPONENT_SECTIONS) {
    throw new ComponentError(`A component is 1 to ${MAX_COMPONENT_SECTIONS} consecutive sections.`);
  }
  const root = doc.root;
  const order = root?.type === "root" ? root.childrenIds : [];
  const positions = sectionIds.map((id) => order.indexOf(id as never));
  if (positions.some((position) => position < 0)) {
    throw new ComponentError("Every section id must be a section of that draft (see get_email_outline or analyze_campaigns).");
  }
  if (positions.some((position, index) => index > 0 && position !== positions[index - 1]! + 1)) {
    throw new ComponentError("The sections must be consecutive and in reading order.");
  }
  const sections = sectionIds.map((id) => doc[id] as SectionBlock);
  if (sections.length === 1) {
    const [section, ...rest] = collectSubtreeBlocks({ doc, blockId: sections[0]!.id });
    return [withSourceGround(section as SectionBlock, doc), ...rest];
  }
  const first = sections[0]!;
  if (sections.some((section) => backgroundKey(section) !== backgroundKey(first))) {
    throw new ComponentError("Those sections sit on different backgrounds, so they are separate modules. Save each as its own component.");
  }
  const merged: SectionBlock = withSourceGround(
    {
      ...structuredClone(first),
      childrenIds: sections.flatMap((section) => section.childrenIds),
    },
    doc,
  );
  const descendants = sections.flatMap((section) =>
    collectSubtreeBlocks({ doc, blockId: section.id })
      .slice(1)
      .map((block) => (block.parentId === section.id ? ({ ...block, parentId: first.id } as Block) : block)),
  );
  return keepSectionInsets({ merged, sections, descendants });
}

type Inset = { paddingTop: number; paddingBottom: number; paddingLeft: number; paddingRight: number };

function readInset(properties: Record<string, unknown>): Inset | null {
  const sides = ["paddingTop", "paddingBottom", "paddingLeft", "paddingRight"] as const;
  if (sides.some((side) => typeof properties[side] !== "number")) return null;
  return Object.fromEntries(sides.map((side) => [side, properties[side] as number])) as Inset;
}

/*
  Merged sections each kept their own inset in the source: a full-bleed
  picture over copy set in from the edges, a gap above the buttons. The
  merged section keeps the inset they share (the first's top, the last's
  bottom, the narrowest sides) and each section's rows take the rest of
  its own, so nothing runs to the edge or loses its gap.
*/
function keepSectionInsets({
  merged,
  sections,
  descendants,
}: {
  merged: SectionBlock;
  sections: SectionBlock[];
  descendants: Block[];
}): Block[] {
  const insets = sections.map((section) => readInset(section.properties as Record<string, unknown>));
  if (insets.some((inset) => inset === null)) return [merged, ...descendants];
  const known = insets as Inset[];
  /*
    A section holding only spacers has no visible width, so its side inset
    must not pull the shared one in (and push every other section's inset
    onto its rows, inside a card's border where a row is a card).
  */
  const byIdForLeaves = new Map(descendants.map((block) => [block.id, block] as const));
  /*
    Every leaf in a section at any depth: leaves may sit straight under the
    section or inside rows nested in columns.
  */
  function leavesUnder(blockId: string): (Block | undefined)[] {
    const block = byIdForLeaves.get(blockId);
    if (block === undefined) return [];
    if (block.type === "section" || block.type === "row" || block.type === "column") {
      return block.childrenIds.flatMap((childId) => leavesUnder(childId));
    }
    return [block];
  }
  function isSpacerOnly(section: SectionBlock): boolean {
    const leaves = section.childrenIds.flatMap((childId) => leavesUnder(childId));
    return leaves.length > 0 && leaves.every((leaf) => leaf?.type === "spacer");
  }
  const spacerOnly = sections.map(isSpacerOnly);
  const sided = known.filter((_, index) => !spacerOnly[index]);
  const sideSource = sided.length > 0 ? sided : known;
  const left = Math.min(...sideSource.map((inset) => inset.paddingLeft));
  const right = Math.min(...sideSource.map((inset) => inset.paddingRight));
  const mergedSection: SectionBlock = {
    ...merged,
    properties: {
      ...merged.properties,
      paddingTop: known[0]!.paddingTop,
      paddingBottom: known[known.length - 1]!.paddingBottom,
      paddingLeft: left,
      paddingRight: right,
    },
  };
  const byId = new Map(descendants.map((block) => [block.id, block] as const));
  sections.forEach((section, index) => {
    const inset = known[index]!;
    section.childrenIds.forEach((rowId, rowIndex) => {
      const row = byId.get(rowId);
      if (row === undefined) return;
      const properties = { ...(row.properties as Record<string, unknown>) };
      const add = (side: keyof Inset, extra: number) => {
        if (extra <= 0) return;
        properties[side] = (typeof properties[side] === "number" ? (properties[side] as number) : 0) + extra;
      };
      if (!spacerOnly[index]) {
        add("paddingLeft", inset.paddingLeft - left);
        add("paddingRight", inset.paddingRight - right);
      }
      if (index > 0 && rowIndex === 0) add("paddingTop", inset.paddingTop);
      if (index < sections.length - 1 && rowIndex === section.childrenIds.length - 1) add("paddingBottom", inset.paddingBottom);
      byId.set(rowId, { ...row, properties } as Block);
    });
  });
  return [mergedSection, ...descendants.map((block) => byId.get(block.id)!)];
}

/*
  ---------------------------------------------------------------------------
  Slots
  ---------------------------------------------------------------------------
*/

function plainText(textDoc: TextDoc): string {
  return textDoc.content
    .map((node) =>
      (node.content ?? [])
        .map((run) => (run.type === "text" ? run.text : " "))
        .join(""),
    )
    .join("\n")
    .trim();
}

function textRole(textDoc: TextDoc): string {
  const first = textDoc.content[0];
  return first?.type === "heading" ? `heading${first.attrs.level}` : "paragraph";
}

function countWords(text: string): number {
  return text.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

function clamp(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > SAMPLE_MAX_CHARS ? `${flat.slice(0, SAMPLE_MAX_CHARS - 1)}…` : flat;
}

export function describeSlots(blocks: readonly Block[]): ComponentSlot[] {
  const slots: ComponentSlot[] = [];
  for (const block of blocks) {
    if (block.type === "text") {
      const text = plainText(block.properties.text);
      if (countWords(text) === 0) {
        continue;
      }
      slots.push({ slotId: block.id, kind: "text", role: textRole(block.properties.text), sample: clamp(text), wordCount: countWords(text) });
    } else if (block.type === "button") {
      slots.push({ slotId: block.id, kind: "button", role: "button", sample: clamp(block.properties.label), wordCount: countWords(block.properties.label) });
    } else if (block.type === "link") {
      slots.push({ slotId: block.id, kind: "link", role: "link", sample: clamp(block.properties.text), wordCount: countWords(block.properties.text) });
    } else if (block.type === "image") {
      slots.push({
        slotId: block.id,
        kind: "image",
        role: block.properties.role === "logo" ? "logo" : "image",
        sample: clamp(block.properties.alt),
        wordCount: 0,
        ...(block.properties.width === undefined ? {} : { width: block.properties.width }),
        src: block.properties.src,
      });
    }
  }
  return slots;
}

/*
  A logo stays the logo unless the agent says otherwise; every other slot
  must be filled, kept or removed on purpose, so the reference's own copy
  ("Order by 12/15") never ships in a new campaign by accident.
*/
export function missingFills({ slots, fills }: { slots: ComponentSlot[]; fills: SlotFills }): string[] {
  return slots.filter((slot) => slot.role !== "logo" && fills[slot.slotId] === undefined).map((slot) => slot.slotId);
}

/*
  ---------------------------------------------------------------------------
  Filling a component
  ---------------------------------------------------------------------------
*/

interface Mark {
  type: string;
  attrs?: Record<string, unknown>;
}

/*
  New copy set the way the reference set it: the first node's type and
  attributes and the first run's marks (font, size, color) carry over, so a
  slab headline stays a slab headline. Blank lines start new paragraphs.
*/
export function rewriteTextDoc({ textDoc, text }: { textDoc: TextDoc; text: string }): TextDoc {
  const firstNode = textDoc.content[0];
  const firstRun = (firstNode?.content ?? []).find((run) => run.type === "text") as { marks?: Mark[] } | undefined;
  const marks = (firstRun?.marks ?? []).filter((mark) => mark.type !== "link");
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (firstNode === undefined || paragraphs.length === 0) {
    return createTextDoc(text);
  }
  return {
    type: "doc",
    content: paragraphs.map((paragraph) => {
      const lines = paragraph.split("\n");
      const content = lines.flatMap((line, index) => [
        ...(index > 0 ? [{ type: "hardBreak" as const }] : []),
        { type: "text" as const, text: line, ...(marks.length > 0 ? { marks } : {}) },
      ]);
      return { ...structuredClone(firstNode), content } as TextDoc["content"][number];
    }),
  } as TextDoc;
}

function isKind(fill: SlotFill, key: "keep" | "remove" | "text" | "label" | "src"): boolean {
  return key in fill;
}

/*
  Drop a leaf and any column, row or section it leaves empty.
*/
function removeBlock(byId: Map<string, Block>, blockId: string): void {
  const block = byId.get(blockId);
  if (block === undefined) {
    return;
  }
  byId.delete(blockId);
  const parent = block.parentId === null ? undefined : byId.get(block.parentId);
  if (parent === undefined) {
    return;
  }
  const remaining = parent.childrenIds.filter((id) => id !== blockId);
  byId.set(parent.id, { ...parent, childrenIds: remaining } as Block);
  if (remaining.length === 0 && (parent.type === "column" || parent.type === "row")) {
    removeBlock(byId, parent.id);
  }
}

export interface FilledComponent {
  section: SectionBlock;
  children: Block[];
}

/*
  A component filled for a new draft: fresh ids against the target
  document, every fill applied, removed slots pruned. Throws a
  ComponentError naming what is wrong, for the agent to repair.
*/
export function fillComponent({
  blocks,
  fills,
  usedIds,
}: {
  blocks: readonly Block[];
  fills: SlotFills;
  usedIds: ReadonlySet<string>;
}): FilledComponent {
  const slots = describeSlots(blocks);
  const slotsById = new Map(slots.map((slot) => [slot.slotId, slot]));
  const unknown = Object.keys(fills).filter((slotId) => !slotsById.has(slotId));
  if (unknown.length > 0) {
    throw new ComponentError(`Unknown slot ids: ${unknown.join(", ")}. Use the slot ids from list_brand_components.`);
  }
  const missing = missingFills({ slots, fills });
  if (missing.length > 0) {
    throw new ComponentError(
      `Fill, keep or remove every slot: ${missing.join(", ")} ${missing.length === 1 ? "has" : "have"} nothing. Write new copy for the new campaign rather than keeping the reference's.`,
    );
  }

  const byId = new Map<string, Block>(blocks.map((block) => [block.id, structuredClone(block)]));
  for (const [slotId, fill] of Object.entries(fills)) {
    const slot = slotsById.get(slotId)!;
    const block = byId.get(slotId)!;
    if (isKind(fill, "keep")) {
      continue;
    }
    if (isKind(fill, "remove")) {
      removeBlock(byId, slotId);
      continue;
    }
    if (slot.kind === "text" && block.type === "text" && "text" in fill) {
      byId.set(slotId, { ...block, properties: { ...block.properties, text: rewriteTextDoc({ textDoc: block.properties.text, text: fill.text }) } });
    } else if (slot.kind === "button" && block.type === "button" && "label" in fill) {
      byId.set(slotId, { ...block, properties: { ...block.properties, label: fill.label, ...(fill.href === undefined ? {} : { href: fill.href }) } });
    } else if (slot.kind === "link" && block.type === "link" && "label" in fill) {
      byId.set(slotId, { ...block, properties: { ...block.properties, text: fill.label, ...(fill.href === undefined ? {} : { href: fill.href }) } });
    } else if (slot.kind === "image" && block.type === "image" && "src" in fill) {
      const rest = { ...block.properties };
      delete rest.crop;
      byId.set(slotId, {
        ...block,
        properties: { ...rest, src: fill.src, alt: fill.alt, ...(fill.href === undefined ? {} : { href: fill.href }) },
      });
    } else {
      const expected = { text: "{ text }", button: "{ label, href? }", link: "{ label, href? }", image: "{ src, alt, href? }" }[slot.kind];
      throw new ComponentError(`Slot ${slotId} is ${slot.kind === "image" ? "an image" : `a ${slot.kind}`}: fill it with ${expected}, { keep: true } or { remove: true }.`);
    }
  }

  const rootId = blocks[0]!.id;
  const ordered: Block[] = [];
  const visit = (id: string) => {
    const block = byId.get(id);
    if (block === undefined) {
      return;
    }
    ordered.push(block);
    block.childrenIds.forEach((childId) => visit(childId));
  };
  visit(rootId);
  if (ordered.length <= 1) {
    throw new ComponentError("Every slot was removed, so nothing is left of this component.");
  }
  const [section, ...children] = cloneSubtreeWithFreshIds({ blocks: ordered, usedIds });
  return { section: { ...(section as SectionBlock), parentId: "root" }, children };
}

/*
  ---------------------------------------------------------------------------
  Describing a component for the agent
  ---------------------------------------------------------------------------
*/

export function describeComponent({
  componentId,
  name,
  useWhen,
  slots,
}: {
  componentId: string;
  name: string;
  useWhen?: string | undefined;
  slots: ComponentSlot[];
}): string {
  const lines = [`- **${name}** (componentId ${componentId})${useWhen === undefined ? "" : `: ${useWhen}`}`];
  for (const slot of slots) {
    const size = slot.kind === "image" ? (slot.width === undefined ? "" : `, ${slot.width}px`) : `, ${slot.wordCount} words`;
    lines.push(`  - ${slot.slotId} ${slot.role}${size}: "${slot.sample}"${slot.src === undefined ? "" : ` (${slot.src})`}`);
  }
  return lines.join("\n");
}

import { ROOT_BLOCK_ID, type Block, type BlockId, type BlockType, type EmailDocument } from "@flock/email-sdk";
import { BLOCK_TYPE_LABELS, getBlockDisplayLabel } from "./block-display-label";

/*
  The Layers tab's model: the draft's blocks as a tree in reading order,
  each with the name a person would call it and a short hint of what it
  holds, so "Heading · 20% off every jacket" can be found at a glance.
*/

export type LayerKind = Exclude<BlockType, "root"> | "heading" | "logo";

export type Layer = {
  id: BlockId;
  kind: LayerKind;
  label: string;
  detail: string | null;
  children: Layer[];
};

const MAX_DETAIL_LENGTH = 40;

type TextNode = { type?: string; text?: string; content?: TextNode[] };

function collectText(nodes: TextNode[] | undefined): string {
  return (nodes ?? [])
    .map((node) => (typeof node.text === "string" ? node.text : collectText(node.content)))
    .join(" ");
}

function shorten(text: string | undefined): string | null {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  if (flat.length === 0) {
    return null;
  }
  return flat.length <= MAX_DETAIL_LENGTH ? flat : `${flat.slice(0, MAX_DETAIL_LENGTH - 1).trimEnd()}…`;
}

function isHeadingText(block: Block): boolean {
  if (block.type !== "text") {
    return false;
  }
  const nodes = block.properties.text.content as TextNode[];
  return nodes.length > 0 && nodes.every((node) => node.type === "heading");
}

function describeBlock(block: Block): Omit<Layer, "id" | "children"> {
  switch (block.type) {
    case "text": {
      const isHeading = isHeadingText(block);
      return {
        kind: isHeading ? "heading" : "text",
        label: isHeading ? "Heading" : "Text",
        detail: shorten(collectText(block.properties.text.content as TextNode[])),
      };
    }
    case "button":
      return { kind: "button", label: "Button", detail: shorten(block.properties.label) };
    case "link":
      return { kind: "link", label: "Link", detail: shorten(block.properties.text) };
    case "image": {
      const isLogo = block.properties.role === "logo";
      return { kind: isLogo ? "logo" : "image", label: getBlockDisplayLabel({ block }), detail: shorten(block.properties.alt) };
    }
    case "row":
      return { kind: "row", label: `${block.childrenIds.length} columns`, detail: null };
    case "root":
      return { kind: "section", label: BLOCK_TYPE_LABELS.root, detail: null };
    default:
      return { kind: block.type, label: BLOCK_TYPE_LABELS[block.type], detail: null };
  }
}

export function buildLayerTree(doc: EmailDocument): Layer[] {
  function toLayer(id: BlockId): Layer[] {
    const block = doc[id];
    if (block === undefined) {
      return [];
    }
    return [{ id, ...describeBlock(block), children: block.childrenIds.flatMap((childId) => toLayer(childId)) }];
  }
  return doc[ROOT_BLOCK_ID]?.childrenIds.flatMap((id) => toLayer(id)) ?? [];
}

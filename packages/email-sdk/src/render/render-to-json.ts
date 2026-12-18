import type { Block } from "../schema/blocks";
import { expandComponentInstances } from "../components/expand";
import type { EmailDocument } from "../store/document";
import { suppressHairlinesAtShapedDividers } from "../dividers/hairlines";
import { stripEmptyColumnSlots } from "../store/empty-slots";
import { checkDocumentIntegrity } from "../store/integrity";
import { inflate, type EmailTreeNode } from "../store/tree";
import { DocumentIntegrityError } from "./errors";
import { resolveBlockStyles, type ResolvedBlockStyles } from "./styles";
import { resolveSurfaceGlobals } from "./surface";

/*
  A node of the render-ready JSON tree: the block, its fully-resolved styles
  (globals + overrides already merged), and its children in order. This is
  the wire format for non-JS renderers/callers.
*/
export interface RenderedEmailNode {
  block: Block;
  resolvedStyles: ResolvedBlockStyles;
  children: RenderedEmailNode[];
}

/*
  Inflate the document and attach resolved styles to every node.
  Throws DocumentIntegrityError when the document fails the integrity check.
*/
export function renderToJSON(storedDocument: EmailDocument): RenderedEmailNode {
  const integrity = checkDocumentIntegrity(storedDocument);
  if (!integrity.isValid) {
    throw new DocumentIntegrityError(integrity.errors);
  }
  const document = expandComponentInstances(storedDocument);

  /*
    Empty columns are editor drop zones, never email content: strip them
    (and any row they leave empty) before anything is rendered.
  */
  const tree = inflate(suppressHairlinesAtShapedDividers(stripEmptyColumnSlots(document)));
  const globals = tree.block.properties.globals;

  /*
    Children of a band or inverse section resolve against globals recolored
    for that surface, exactly as the HTML renderer does.
  */
  function attachStyles(node: EmailTreeNode, nodeGlobals: typeof globals): RenderedEmailNode {
    const childGlobals =
      node.block.type === "section" ? resolveSurfaceGlobals({ globals: nodeGlobals, section: node.block }) : nodeGlobals;
    return {
      block: node.block,
      resolvedStyles: resolveBlockStyles(nodeGlobals, node.block),
      children: node.children.map((child) => attachStyles(child, childGlobals)),
    };
  }

  return attachStyles(tree, globals);
}

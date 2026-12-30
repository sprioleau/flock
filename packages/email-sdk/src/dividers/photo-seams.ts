import type { ResolvedSectionStyles } from "../render/styles";
import { isSafeBackgroundImageUrl } from "../schema/blocks";
import type { EmailTreeNode } from "../store/tree";
import type { DividerCutsInto } from "./divider-spec";

/*
  Dividers that cut into a photo. In the document such a divider is an
  ordinary divider section in the seam, so it is added, selected, moved and
  undone like any other. Only drawing differs: email has no overlap, so the
  divider is laid out INSIDE the photo section, along its top or bottom
  edge, where the photo is behind it. The email renderer and the editor
  canvas both ask here, so they always agree on which section draws what.
*/

export interface PhotoSectionEdges {
  /*
    The divider drawn along the photo's top edge.
  */
  top?: EmailTreeNode;
  /*
    The divider drawn along the photo's bottom edge.
  */
  bottom?: EmailTreeNode;
}

export interface PhotoSeams {
  edgesBySectionId: ReadonlyMap<string, PhotoSectionEdges>;
  /*
    Divider sections drawn by a photo section, so skipped in their own place.
  */
  joinedDividerIds: ReadonlySet<string>;
}

function getCutsInto(node: EmailTreeNode | undefined): DividerCutsInto | undefined {
  if (node?.block.type !== "section" || node.children.length !== 1) {
    return undefined;
  }
  const child = node.children[0]!.block;
  return child.type === "image" ? child.properties.divider?.cutsInto : undefined;
}

function getIsPhotoSection(node: EmailTreeNode | undefined): boolean {
  if (node?.block.type !== "section") {
    return false;
  }
  const url = node.block.properties.backgroundImageUrl;
  return url !== undefined && isSafeBackgroundImageUrl(url);
}

export function findPhotoSeams(sections: readonly EmailTreeNode[]): PhotoSeams {
  const edgesBySectionId = new Map<string, PhotoSectionEdges>();
  const joinedDividerIds = new Set<string>();
  sections.forEach((node, index) => {
    const cutsInto = getCutsInto(node);
    if (cutsInto === undefined) {
      return;
    }
    const photo = sections[cutsInto === "above" ? index - 1 : index + 1];
    if (photo === undefined || !getIsPhotoSection(photo)) {
      return;
    }
    const edges = edgesBySectionId.get(photo.block.id) ?? {};
    edgesBySectionId.set(photo.block.id, cutsInto === "above" ? { ...edges, bottom: node } : { ...edges, top: node });
    joinedDividerIds.add(node.block.id);
  });
  return { edgesBySectionId, joinedDividerIds };
}

/*
  A joined divider section lets the photo behind it show.
*/
export function resolveJoinedDividerStyles(styles: ResolvedSectionStyles): ResolvedSectionStyles {
  return { ...styles, innerBackgroundColor: "transparent", outerBackgroundColor: "transparent" };
}

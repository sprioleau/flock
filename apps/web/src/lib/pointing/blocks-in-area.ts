/*
  Which blocks a dragged box is about. People drag loosely, so a block
  counts when most of it is inside, or when the box sits inside the block.
  A section with everything in it picked is named as the section, which is
  also where its background and spacing live.
*/

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface AreaBlock {
  id: string;
  type: string;
  rect: Rect;
}

const CONTAINER_TYPES = new Set(["section", "row", "column"]);
const MIN_BLOCK_SHARE = 0.45;
const MIN_AREA_SHARE = 0.6;

export function intersect(first: Rect, second: Rect): number {
  const width = Math.min(first.left + first.width, second.left + second.width) - Math.max(first.left, second.left);
  const height = Math.min(first.top + first.height, second.top + second.height) - Math.max(first.top, second.top);
  return width <= 0 || height <= 0 ? 0 : width * height;
}

function isInside({ inner, outer }: { inner: Rect; outer: Rect }): boolean {
  return intersect(inner, outer) > 0.9 * inner.width * inner.height;
}

export function pickBlocksInArea({ blocks, area }: { blocks: readonly AreaBlock[]; area: Rect }): string[] {
  const areaSize = area.width * area.height;
  const leaves = blocks.filter((block) => !CONTAINER_TYPES.has(block.type) && block.rect.width > 0 && block.rect.height > 0);
  const picked = new Set(
    leaves
      .filter((leaf) => {
        const shared = intersect(leaf.rect, area);
        return shared >= MIN_BLOCK_SHARE * leaf.rect.width * leaf.rect.height || shared >= MIN_AREA_SHARE * areaSize;
      })
      .map((leaf) => leaf.id),
  );
  const sections = blocks.filter((block) => block.type === "section");
  if (picked.size === 0) {
    const around = sections.find((section) => intersect(section.rect, area) >= areaSize / 2);
    return around === undefined ? [] : [around.id];
  }
  const ids: string[] = [];
  const covered = new Set<string>();
  for (const section of sections) {
    const own = leaves.filter((leaf) => isInside({ inner: leaf.rect, outer: section.rect }));
    if (own.length > 1 && own.every((leaf) => picked.has(leaf.id))) {
      ids.push(section.id);
      own.forEach((leaf) => covered.add(leaf.id));
    } else {
      ids.push(...own.filter((leaf) => picked.has(leaf.id) && !covered.has(leaf.id)).map((leaf) => leaf.id));
      own.forEach((leaf) => covered.add(leaf.id));
    }
  }
  ids.push(...[...picked].filter((id) => !covered.has(id)));
  return ids;
}

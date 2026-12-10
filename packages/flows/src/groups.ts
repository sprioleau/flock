import {
  FLOW_GROUP_LABEL_SPACE,
  FLOW_GROUP_PADDING,
  FLOW_NODE_ESTIMATED_SIZE,
  FLOW_NODE_MAX_SIZE,
  FLOW_NODE_MIN_SIZE,
  type FlowGraph,
  type FlowNode,
  type FlowPosition,
  type FlowSize,
} from "./model";
import type { FlowBox } from "./placement";

/*
  Groups as containers. A group lists its members in data.memberIds; a
  group saved before that holds the nodes wholly inside its frame. A node
  sits in one group at most and groups never hold groups.

  Everything here works on boxes so the canvas can pass measured sizes:
  most nodes store no size and grow with their content. A node missing
  from `boxes` falls back to its stored position and size, or an estimate.
  The functions only plan; the canvas or an agent applies the plan with
  the setGroup action.
*/

export type FlowBoxes = Readonly<Record<string, FlowBox>>;

export type FlowGroupFrame = { position: FlowPosition; size: FlowSize };

export type FlowGroupUpdate = { id: string; position: FlowPosition; size: FlowSize; memberIds: string[] };

export type FlowGroupNode = Extract<FlowNode, { kind: "group" }>;

export function isGroupNode(node: FlowNode): node is FlowGroupNode {
  return node.kind === "group";
}

export function getNodeBox({ node, boxes }: { node: FlowNode; boxes: FlowBoxes }): FlowBox {
  return boxes[node.id] ?? { ...node.position, ...(node.size ?? FLOW_NODE_ESTIMATED_SIZE) };
}

function containsBox(outer: FlowBox, inner: FlowBox): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function overlaps(a: FlowBox, b: FlowBox): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function containsPoint(box: FlowBox, point: FlowPosition): boolean {
  return point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
}

function area(box: FlowBox): number {
  return box.width * box.height;
}

function boundingBox(boxes: readonly FlowBox[]): FlowBox {
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/*
  Which group each node sits in, by node id. Listed members come first, in
  the order the groups appear; a node listed by two groups belongs to the
  first. Nodes no group lists then go to the smallest old group (one with no
  memberIds) whose frame wholly holds them.
*/
export function getGroupMembership({ graph, boxes }: { graph: FlowGraph; boxes: FlowBoxes }): Map<string, string> {
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const groups = graph.nodes.filter(isGroupNode);
  const membership = new Map<string, string>();
  for (const group of groups) {
    for (const memberId of group.data.memberIds ?? []) {
      const member = nodesById.get(memberId);
      if (member !== undefined && !isGroupNode(member) && !membership.has(memberId)) {
        membership.set(memberId, group.id);
      }
    }
  }
  const oldGroups = groups
    .filter((group) => group.data.memberIds === undefined)
    .map((group) => ({ id: group.id, frame: getNodeBox({ node: group, boxes }) }))
    .sort((a, b) => area(a.frame) - area(b.frame));
  if (oldGroups.length === 0) {
    return membership;
  }
  for (const node of graph.nodes) {
    if (isGroupNode(node) || membership.has(node.id)) {
      continue;
    }
    const box = getNodeBox({ node, boxes });
    const home = oldGroups.find((group) => containsBox(group.frame, box));
    if (home !== undefined) {
      membership.set(node.id, home.id);
    }
  }
  return membership;
}

function membersOf({
  graph,
  group,
  membership,
}: {
  graph: FlowGraph;
  group: FlowGroupNode;
  membership: Map<string, string>;
}): string[] {
  if (group.data.memberIds !== undefined) {
    return [...new Set(group.data.memberIds.filter((id) => membership.get(id) === group.id))];
  }
  return graph.nodes.filter((node) => membership.get(node.id) === group.id).map((node) => node.id);
}

export function getGroupMemberIds({
  graph,
  groupId,
  boxes,
}: {
  graph: FlowGraph;
  groupId: string;
  boxes: FlowBoxes;
}): string[] {
  const group = graph.nodes.find((node) => node.id === groupId);
  if (group === undefined || !isGroupNode(group)) {
    return [];
  }
  return membersOf({ graph, group, membership: getGroupMembership({ graph, boxes }) });
}

export function findGroupOfNode({
  graph,
  nodeId,
  boxes,
}: {
  graph: FlowGraph;
  nodeId: string;
  boxes: FlowBoxes;
}): FlowGroupNode | undefined {
  const groupId = getGroupMembership({ graph, boxes }).get(nodeId);
  return graph.nodes.filter(isGroupNode).find((group) => group.id === groupId);
}

function clampSize({ value, min, max }: { value: number; min: number; max: number }): number {
  return Math.min(max, Math.max(min, value));
}

/*
  A frame around the boxes: the padding on every side plus room for the
  label on top, in whole pixels and within the sizes a node may have. No
  boxes gives the smallest frame at the origin.
*/
export function fitGroupFrame({ memberBoxes }: { memberBoxes: readonly FlowBox[] }): FlowGroupFrame {
  if (memberBoxes.length === 0) {
    return { position: { x: 0, y: 0 }, size: { ...FLOW_NODE_MIN_SIZE } };
  }
  const bounds = boundingBox(memberBoxes);
  const left = Math.floor(bounds.x) - FLOW_GROUP_PADDING;
  const top = Math.floor(bounds.y) - FLOW_GROUP_PADDING - FLOW_GROUP_LABEL_SPACE;
  const right = Math.ceil(bounds.x + bounds.width) + FLOW_GROUP_PADDING;
  const bottom = Math.ceil(bounds.y + bounds.height) + FLOW_GROUP_PADDING;
  return {
    position: { x: left, y: top },
    size: {
      width: clampSize({ value: right - left, min: FLOW_NODE_MIN_SIZE.width, max: FLOW_NODE_MAX_SIZE.width }),
      height: clampSize({ value: bottom - top, min: FLOW_NODE_MIN_SIZE.height, max: FLOW_NODE_MAX_SIZE.height }),
    },
  };
}

/*
  The frame grown just enough to fit the boxes with padding. Never shrinks.
*/
export function growGroupFrame({
  frame,
  memberBoxes,
}: {
  frame: FlowGroupFrame;
  memberBoxes: readonly FlowBox[];
}): FlowGroupFrame {
  if (memberBoxes.length === 0) {
    return frame;
  }
  const fitted = fitGroupFrame({ memberBoxes });
  const left = Math.min(frame.position.x, fitted.position.x);
  const top = Math.min(frame.position.y, fitted.position.y);
  const right = Math.max(frame.position.x + frame.size.width, fitted.position.x + fitted.size.width);
  const bottom = Math.max(frame.position.y + frame.size.height, fitted.position.y + fitted.size.height);
  return {
    position: { x: left, y: top },
    size: {
      width: Math.min(right - left, FLOW_NODE_MAX_SIZE.width),
      height: Math.min(bottom - top, FLOW_NODE_MAX_SIZE.height),
    },
  };
}

function smallestGroupAt({
  groups,
  point,
  boxes,
}: {
  groups: readonly FlowGroupNode[];
  point: FlowPosition;
  boxes: FlowBoxes;
}): FlowGroupNode | undefined {
  let best: { group: FlowGroupNode; area: number } | undefined;
  for (const group of groups) {
    const frame = getNodeBox({ node: group, boxes });
    if (containsPoint(frame, point) && (best === undefined || area(frame) < best.area)) {
      best = { group, area: area(frame) };
    }
  }
  return best?.group;
}

/*
  The group a drag lands on: the smallest group whose frame holds the
  middle of the dragged nodes' bounding box. Dragged groups are never
  targets, and neither the groups nor the members that move with a dragged
  group count towards the middle, so a group is never dropped into a group.
  The group the nodes already sit in can be the target; that simply means
  they stayed home.
*/
export function findDropTargetGroup({
  graph,
  draggedIds,
  boxes,
}: {
  graph: FlowGraph;
  draggedIds: readonly string[];
  boxes: FlowBoxes;
}): FlowGroupNode | undefined {
  const dragged = new Set(draggedIds);
  const membership = getGroupMembership({ graph, boxes });
  const draggedBoxes = graph.nodes
    .filter((node) => dragged.has(node.id) && !isGroupNode(node) && !dragged.has(membership.get(node.id) ?? ""))
    .map((node) => getNodeBox({ node, boxes }));
  if (draggedBoxes.length === 0) {
    return undefined;
  }
  const bounds = boundingBox(draggedBoxes);
  return smallestGroupAt({
    groups: graph.nodes.filter(isGroupNode).filter((group) => !dragged.has(group.id)),
    point: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    boxes,
  });
}

type GroupDraft = { group: FlowGroupNode; memberIds: string[]; growBoxes: FlowBox[] };

function createDrafts({ graph, membership }: { graph: FlowGraph; membership: Map<string, string> }) {
  const groupsById = new Map(graph.nodes.filter(isGroupNode).map((group) => [group.id, group]));
  const drafts = new Map<string, GroupDraft>();
  const draftOf = (groupId: string): GroupDraft => {
    const existing = drafts.get(groupId);
    if (existing !== undefined) {
      return existing;
    }
    const group = groupsById.get(groupId) as FlowGroupNode;
    const draft = { group, memberIds: membersOf({ graph, group, membership }), growBoxes: [] };
    drafts.set(groupId, draft);
    return draft;
  };
  return { drafts, draftOf };
}

function sameIds(a: readonly string[] | undefined, b: readonly string[]): boolean {
  return a !== undefined && a.length === b.length && a.every((id, index) => id === b[index]);
}

/*
  Turn the drafts into updates, in graph order, keeping only groups whose
  frame or stored members change. An old group's first change always writes
  its members down.
*/
function finishDrafts({
  graph,
  drafts,
  boxes,
}: {
  graph: FlowGraph;
  drafts: Map<string, GroupDraft>;
  boxes: FlowBoxes;
}): FlowGroupUpdate[] {
  const updates: FlowGroupUpdate[] = [];
  for (const node of graph.nodes) {
    const draft = drafts.get(node.id);
    if (draft === undefined) {
      continue;
    }
    const current = getNodeBox({ node: draft.group, boxes });
    const frame = growGroupFrame({
      frame: { position: { x: current.x, y: current.y }, size: { width: current.width, height: current.height } },
      memberBoxes: draft.growBoxes,
    });
    const isFrameChanged =
      frame.position.x !== current.x ||
      frame.position.y !== current.y ||
      frame.size.width !== current.width ||
      frame.size.height !== current.height;
    if (!isFrameChanged && sameIds(draft.group.data.memberIds, draft.memberIds)) {
      continue;
    }
    updates.push({ id: draft.group.id, position: frame.position, size: frame.size, memberIds: draft.memberIds });
  }
  return updates;
}

/*
  What a finished drag does to groups. `graph` holds positions from before
  the drag (so an old group still knows the nodes it held) and `boxes` holds
  where the nodes are now. For each dragged node that isn't a group:
  - dropped on a group it isn't in (see findDropTargetGroup): it joins that
    group, leaves its old one and the new group grows to fit it
  - otherwise, still wholly inside its group: nothing changes
  - partly outside its group: the group grows to fit it
  - wholly outside its group: it leaves the group, unless it is wired to a
    fellow member that stays, in which case the group grows to keep it
  A dragged group is skipped, and so are the members that move with it.
*/
export function planGroupChangesAfterDrag({
  graph,
  draggedIds,
  boxes,
}: {
  graph: FlowGraph;
  draggedIds: readonly string[];
  boxes: FlowBoxes;
}): FlowGroupUpdate[] {
  const dragged = new Set(draggedIds);
  const boxesBefore: Record<string, FlowBox> = { ...boxes };
  for (const node of graph.nodes) {
    if (dragged.has(node.id)) {
      boxesBefore[node.id] = { ...getNodeBox({ node, boxes }), x: node.position.x, y: node.position.y };
    }
  }
  const membership = getGroupMembership({ graph, boxes: boxesBefore });
  const target = findDropTargetGroup({ graph, draggedIds, boxes });
  const { drafts, draftOf } = createDrafts({ graph, membership });
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  for (const node of graph.nodes) {
    if (!dragged.has(node.id) || isGroupNode(node)) {
      continue;
    }
    const currentId = membership.get(node.id);
    if (currentId !== undefined && dragged.has(currentId)) {
      continue;
    }
    const box = getNodeBox({ node, boxes });
    if (target !== undefined && target.id !== currentId) {
      if (currentId !== undefined) {
        const previous = draftOf(currentId);
        previous.memberIds = previous.memberIds.filter((id) => id !== node.id);
      }
      const next = draftOf(target.id);
      if (!next.memberIds.includes(node.id)) {
        next.memberIds.push(node.id);
      }
      next.growBoxes.push(box);
      continue;
    }
    if (currentId === undefined) {
      continue;
    }
    const frame = getNodeBox({ node: nodesById.get(currentId) as FlowNode, boxes });
    if (containsBox(frame, box)) {
      continue;
    }
    const current = draftOf(currentId);
    if (overlaps(frame, box)) {
      current.growBoxes.push(box);
      continue;
    }
    const isFellowStaying = (memberId: string): boolean => {
      const member = nodesById.get(memberId);
      if (member === undefined || memberId === node.id) {
        return false;
      }
      if (!dragged.has(memberId)) {
        return true;
      }
      return overlaps(frame, getNodeBox({ node: member, boxes })) && (target === undefined || target.id === currentId);
    };
    const isWiredToFellow = graph.edges.some(
      (edge) =>
        (edge.source === node.id && membership.get(edge.target) === currentId && isFellowStaying(edge.target)) ||
        (edge.target === node.id && membership.get(edge.source) === currentId && isFellowStaying(edge.source)),
    );
    if (isWiredToFellow) {
      current.growBoxes.push(box);
    } else {
      current.memberIds = current.memberIds.filter((id) => id !== node.id);
    }
  }
  return finishDrafts({ graph, drafts, boxes });
}

/*
  What adding or pasting nodes does to groups: a new node whose middle sits
  inside a group joins the smallest such group, which grows to fit it. New
  groups are skipped, and so are new nodes a new group already lists (a
  pasted group keeps its pasted members). `graph` already holds the new
  nodes.
*/
export function planGroupForNewNodes({
  graph,
  newIds,
  boxes,
}: {
  graph: FlowGraph;
  newIds: readonly string[];
  boxes: FlowBoxes;
}): FlowGroupUpdate[] {
  const fresh = new Set(newIds);
  const membership = getGroupMembership({ graph, boxes });
  const groups = graph.nodes.filter(isGroupNode);
  const listedIds = new Set(groups.flatMap((group) => group.data.memberIds ?? []));
  const targets = groups.filter((group) => !fresh.has(group.id));
  const { drafts, draftOf } = createDrafts({ graph, membership });
  for (const node of graph.nodes) {
    if (!fresh.has(node.id) || isGroupNode(node) || listedIds.has(node.id)) {
      continue;
    }
    const box = getNodeBox({ node, boxes });
    const target = smallestGroupAt({
      groups: targets,
      point: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      boxes,
    });
    if (target === undefined) {
      continue;
    }
    const draft = draftOf(target.id);
    if (!draft.memberIds.includes(node.id)) {
      draft.memberIds.push(node.id);
    }
    draft.growBoxes.push(box);
  }
  return finishDrafts({ graph, drafts, boxes });
}

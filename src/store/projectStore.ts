import {
  canAcceptChild,
  createStylePreset,
  createWidgetNode,
  createWindowNode,
  generateNodeId,
  isContainerType,
} from '../model/defaults';
import type {
  ImGuiColorSlot,
  ImGuiStyleConfig,
  ImGuiStylePresetId,
  ImGuiWidgetNode,
  ImGuiWidgetProps,
  ImGuiWindowFlags,
  ImGuiWindowNode,
  NodeType,
  ProjectState,
  RgbaColor,
  SceneNode,
  Vec2,
  ViewportConfig,
  WidgetType,
} from '../model/types';
import { normalizeTopLevelSelection, orderNodeIdsByTree } from './selection';

export type WrapContainerType = 'Group' | 'Child' | 'CollapsingHeader' | 'TreeNode';

export interface ClipboardPayload {
  rootIds: string[];
  nodes: Record<string, SceneNode>;
  isRootWindowPayload: boolean;
}

export const MAX_HISTORY_STEPS = 100;

export interface HistoryState {
  past: ProjectState[];
  present: ProjectState;
  future: ProjectState[];
  /** Snapshot captured before a transient drag/slider gesture begins */
  transactionBase: ProjectState | null;
  /** Active coalescing session ID for live C++ code sync */
  liveCodeSessionId?: string | null;
  /** Newly created node IDs from the most recent batch duplicate/paste action */
  lastBatchCreatedIds?: string[];
}

export function createHistoryState(initial: ProjectState): HistoryState {
  return {
    past: [],
    present: initial,
    future: [],
    transactionBase: null,
    liveCodeSessionId: null,
    lastBatchCreatedIds: undefined,
  };
}

function pushHistory(
  state: HistoryState,
  nextPresent: ProjectState,
  lastBatchCreatedIds?: string[],
): HistoryState {
  if (nextPresent === state.present) return state;
  const past = [...state.past, state.present];
  if (past.length > MAX_HISTORY_STEPS) {
    past.splice(0, past.length - MAX_HISTORY_STEPS);
  }
  return {
    past,
    present: nextPresent,
    future: [],
    transactionBase: null,
    liveCodeSessionId: null,
    lastBatchCreatedIds,
  };
}

/** Check if `potentialDescendantId` is inside the subtree rooted at `ancestorId` */
export function isDescendantOf(
  nodes: Record<string, SceneNode>,
  ancestorId: string,
  potentialDescendantId: string,
): boolean {
  if (ancestorId === potentialDescendantId) return true;
  const ancestor = nodes[ancestorId];
  if (!ancestor) return false;
  for (const childId of ancestor.children) {
    if (isDescendantOf(nodes, childId, potentialDescendantId)) {
      return true;
    }
  }
  return false;
}

function isNestedWidgetNode(node: SceneNode): node is ImGuiWidgetNode {
  return node.type !== 'Window' && node.parentId !== '';
}

/** Resolve the best valid container target for adding a new widget given a preferred target ID */
export function resolveTargetContainerId(
  project: ProjectState,
  childType: WidgetType,
  preferredId: string | null,
): string | null {
  if (preferredId && project.nodes[preferredId]) {
    let cursor: SceneNode | undefined = project.nodes[preferredId];
    while (cursor) {
      if (canAcceptChild(cursor.type, childType)) {
        return cursor.id;
      }
      if (!isNestedWidgetNode(cursor)) break;
      cursor = project.nodes[cursor.parentId];
    }
  }

  // Fallback searches for specialized Dear ImGui container children
  if (childType === 'TabItem') {
    for (const node of Object.values(project.nodes)) {
      if (node.type === 'TabBar') return node.id;
    }
    return null;
  }

  if (childType === 'Menu') {
    for (const node of Object.values(project.nodes)) {
      if (node.type === 'MenuBar' || node.type === 'Menu') return node.id;
    }
    return null;
  }

  if (childType === 'MenuItem') {
    for (const node of Object.values(project.nodes)) {
      if (node.type === 'Menu') return node.id;
    }
    return null;
  }

  if (childType === 'MenuBar') {
    for (const rootId of project.rootWindowIds) {
      const root = project.nodes[rootId];
      if (root && canAcceptChild(root.type, 'MenuBar')) return root.id;
    }
    for (const node of Object.values(project.nodes)) {
      if (canAcceptChild(node.type, 'MenuBar')) return node.id;
    }
    return null;
  }

  if (childType === 'PopupModal') {
    for (const rootId of project.rootWindowIds) {
      const root = project.nodes[rootId];
      if (root && root.type === 'Window') return root.id;
    }
    return null;
  }

  for (const rootId of project.rootWindowIds) {
    const root = project.nodes[rootId];
    if (root && canAcceptChild(root.type, childType)) return root.id;
  }
  return null;
}

export function addWindowToProject(
  project: ProjectState,
  overrides?: Partial<Omit<ImGuiWindowNode, 'type'>>,
  insertIndex?: number,
): ProjectState {
  const offset = (project.rootWindowIds.length % 6) * 28;
  const win = createWindowNode({
    label: `Window ${project.rootWindowIds.length + 1}`,
    pos: { x: 48 + offset, y: 40 + offset },
    ...overrides,
  });
  const nextRoots = [...project.rootWindowIds];
  if (insertIndex !== undefined && insertIndex >= 0 && insertIndex <= nextRoots.length) {
    nextRoots.splice(insertIndex, 0, win.id);
  } else {
    nextRoots.push(win.id);
  }
  return {
    ...project,
    rootWindowIds: nextRoots,
    nodes: {
      ...project.nodes,
      [win.id]: win,
    },
    selectedId: win.id,
  };
}

export function addWidgetToProject(
  project: ProjectState,
  widgetType: WidgetType,
  targetParentId?: string | null,
  insertIndex?: number,
): ProjectState {
  // PopupModal can be added at top-level root when explicitly requested (targetParentId === null)
  // or when no root Window exists yet.
  if (widgetType === 'PopupModal' && targetParentId === null) {
    const rootModal = createWidgetNode('PopupModal', '');
    const nextRoots = [...project.rootWindowIds];
    if (insertIndex !== undefined && insertIndex >= 0 && insertIndex <= nextRoots.length) {
      nextRoots.splice(insertIndex, 0, rootModal.id);
    } else {
      nextRoots.push(rootModal.id);
    }
    return {
      ...project,
      rootWindowIds: nextRoots,
      nodes: {
        ...project.nodes,
        [rootModal.id]: rootModal,
      },
      selectedId: rootModal.id,
    };
  }

  const parentId = resolveTargetContainerId(
    project,
    widgetType,
    targetParentId !== undefined ? targetParentId : project.selectedId,
  );

  if (!parentId) {
    if (widgetType === 'PopupModal') {
      const rootModal = createWidgetNode('PopupModal', '');
      return {
        ...project,
        rootWindowIds: [...project.rootWindowIds, rootModal.id],
        nodes: {
          ...project.nodes,
          [rootModal.id]: rootModal,
        },
        selectedId: rootModal.id,
      };
    }
    return project;
  }

  const parent = project.nodes[parentId];
  if (!parent || !canAcceptChild(parent.type, widgetType)) return project;

  const newWidget = createWidgetNode(widgetType, parentId);
  const nextNodes: Record<string, SceneNode> = {
    ...project.nodes,
    [newWidget.id]: newWidget,
  };

  // If inserting a TabBar, automatically seed two TabItem children so it's immediately usable
  if (widgetType === 'TabBar') {
    const tab1 = createWidgetNode('TabItem', newWidget.id, { label: 'General' });
    const tab2 = createWidgetNode('TabItem', newWidget.id, { label: 'Advanced' });
    newWidget.children = [tab1.id, tab2.id];
    nextNodes[tab1.id] = tab1;
    nextNodes[tab2.id] = tab2;
  }

  // If inserting a MenuBar, seed a default File -> Save menu structure so it's immediately usable
  if (widgetType === 'MenuBar') {
    const fileMenu = createWidgetNode('Menu', newWidget.id, { label: 'File' });
    const saveItem = createWidgetNode('MenuItem', fileMenu.id, {
      label: 'Save',
      props: { shortcut: 'Ctrl+S', selected: false, enabled: true },
    });
    fileMenu.children = [saveItem.id];
    newWidget.children = [fileMenu.id];
    nextNodes[fileMenu.id] = fileMenu;
    nextNodes[saveItem.id] = saveItem;
  }

  const nextParentChildren = [...parent.children];
  if (insertIndex !== undefined && insertIndex >= 0 && insertIndex <= nextParentChildren.length) {
    nextParentChildren.splice(insertIndex, 0, newWidget.id);
  } else {
    nextParentChildren.push(newWidget.id);
  }

  nextNodes[parentId] = {
    ...parent,
    children: nextParentChildren,
  };

  return {
    ...project,
    nodes: nextNodes,
    selectedId: newWidget.id,
  };
}

export function addNodeToProject(
  project: ProjectState,
  nodeType: NodeType,
  targetParentId?: string | null,
  insertIndex?: number,
): ProjectState {
  if (nodeType === 'Window') {
    return addWindowToProject(project, undefined, insertIndex);
  }
  return addWidgetToProject(project, nodeType, targetParentId, insertIndex);
}

/**
 * Strictly inserts a widget into `targetParentId` at `insertIndex`.
 * Unlike `addWidgetToProject`, returns `project` unchanged if `targetParentId`
 * does not directly accept `widgetType`.
 */
export function addWidgetAtInProject(
  project: ProjectState,
  widgetType: WidgetType,
  targetParentId: string,
  insertIndex: number,
): ProjectState {
  const parent = project.nodes[targetParentId];
  if (!parent || !canAcceptChild(parent.type, widgetType)) {
    return project;
  }
  const clampedIndex = Math.max(0, Math.min(parent.children.length, insertIndex));
  return addWidgetToProject(project, widgetType, targetParentId, clampedIndex);
}

function collectSubtreeIds(nodes: Record<string, SceneNode>, rootId: string, out: Set<string>): void {
  if (out.has(rootId)) return;
  out.add(rootId);
  const node = nodes[rootId];
  if (!node) return;
  for (const childId of node.children) {
    collectSubtreeIds(nodes, childId, out);
  }
}

export function deleteNodeFromProject(project: ProjectState, nodeId: string): ProjectState {
  const target = project.nodes[nodeId];
  if (!target) return project;

  const toDelete = new Set<string>();
  collectSubtreeIds(project.nodes, nodeId, toDelete);

  const nextNodes: Record<string, SceneNode> = {};
  for (const [id, node] of Object.entries(project.nodes)) {
    if (!toDelete.has(id)) {
      nextNodes[id] = node;
    }
  }

  let nextRootWindowIds = project.rootWindowIds;
  let fallbackSelectedId: string | null = project.selectedId;

  if (!isNestedWidgetNode(target)) {
    const idx = project.rootWindowIds.indexOf(nodeId);
    nextRootWindowIds = project.rootWindowIds.filter((id) => id !== nodeId);
    if (project.selectedId && toDelete.has(project.selectedId)) {
      fallbackSelectedId = nextRootWindowIds[Math.max(0, idx - 1)] ?? nextRootWindowIds[0] ?? null;
    }
  } else {
    const parent = nextNodes[target.parentId];
    if (parent) {
      nextNodes[parent.id] = {
        ...parent,
        children: parent.children.filter((id) => id !== nodeId),
      };
    }
    if (project.selectedId && toDelete.has(project.selectedId)) {
      fallbackSelectedId = parent ? parent.id : nextRootWindowIds[0] ?? null;
    }
  }

  return {
    ...project,
    rootWindowIds: nextRootWindowIds,
    nodes: nextNodes,
    selectedId: fallbackSelectedId,
  };
}

function cloneNodeProps(props: ImGuiWidgetProps): ImGuiWidgetProps {
  return {
    ...props,
    color: props.color ? { ...props.color } : undefined,
    size: props.size ? { ...props.size } : undefined,
    uv0: props.uv0 ? { ...props.uv0 } : undefined,
    uv1: props.uv1 ? { ...props.uv1 } : undefined,
    items: props.items ? [...props.items] : undefined,
    plotValues: props.plotValues ? [...props.plotValues] : undefined,
    columns: props.columns ? [...props.columns] : undefined,
  };
}

function cloneSubtree(
  sourceNodes: Record<string, SceneNode>,
  nodeId: string,
  newParentId: string | null,
  acc: Record<string, SceneNode>,
  isRootClone: boolean,
  offsetWindowPos = true,
): string {
  const original = sourceNodes[nodeId];
  const newId = generateNodeId(original.type.toLowerCase());

  if (original.type === 'Window') {
    const clonedChildren = original.children.map((cid) =>
      cloneSubtree(sourceNodes, cid, newId, acc, false, offsetWindowPos),
    );
    const cloned: ImGuiWindowNode = {
      ...original,
      id: newId,
      label: isRootClone ? `${original.label} Copy` : original.label,
      pos: offsetWindowPos
        ? { x: original.pos.x + 24, y: original.pos.y + 24 }
        : { ...original.pos },
      size: { ...original.size },
      flags: { ...original.flags },
      children: clonedChildren,
      cppVarName: undefined,
    };
    acc[newId] = cloned;
    return newId;
  }

  const clonedChildren = original.children.map((cid) =>
    cloneSubtree(sourceNodes, cid, newId, acc, false, offsetWindowPos),
  );
  const clonedWidget: ImGuiWidgetNode = {
    ...original,
    id: newId,
    parentId: newParentId ?? original.parentId,
    label: isRootClone ? `${original.label} Copy` : original.label,
    children: clonedChildren,
    props: cloneNodeProps(original.props),
    cppVarName: undefined,
  };
  acc[newId] = clonedWidget;
  return newId;
}

function snapshotSubtree(
  sourceNodes: Record<string, SceneNode>,
  nodeId: string,
  acc: Record<string, SceneNode>,
): void {
  if (acc[nodeId]) return;
  const original = sourceNodes[nodeId];
  if (!original) return;

  if (original.type === 'Window') {
    acc[nodeId] = {
      ...original,
      pos: { ...original.pos },
      size: { ...original.size },
      flags: { ...original.flags },
      children: [...original.children],
    };
  } else {
    acc[nodeId] = {
      ...original,
      children: [...original.children],
      props: cloneNodeProps(original.props),
    };
  }

  for (const cid of original.children) {
    snapshotSubtree(sourceNodes, cid, acc);
  }
}

export function duplicateNodeInProject(project: ProjectState, nodeId: string): ProjectState {
  const target = project.nodes[nodeId];
  if (!target) return project;

  const addedNodes: Record<string, SceneNode> = {};
  if (!isNestedWidgetNode(target)) {
    const clonedId = cloneSubtree(project.nodes, nodeId, '', addedNodes, true);
    const idx = project.rootWindowIds.indexOf(nodeId);
    const nextRoots = [...project.rootWindowIds];
    nextRoots.splice(idx + 1, 0, clonedId);
    return {
      ...project,
      rootWindowIds: nextRoots,
      nodes: { ...project.nodes, ...addedNodes },
      selectedId: clonedId,
    };
  }

  const parent = project.nodes[target.parentId];
  if (!parent) return project;

  const clonedId = cloneSubtree(project.nodes, nodeId, parent.id, addedNodes, true);
  const idx = parent.children.indexOf(nodeId);
  const nextChildren = [...parent.children];
  nextChildren.splice(idx + 1, 0, clonedId);

  return {
    ...project,
    nodes: {
      ...project.nodes,
      ...addedNodes,
      [parent.id]: {
        ...parent,
        children: nextChildren,
      },
    },
    selectedId: clonedId,
  };
}

export function moveNodeInProject(
  project: ProjectState,
  nodeId: string,
  targetParentId: string,
  targetIndex?: number,
): ProjectState {
  const node = project.nodes[nodeId];
  const targetParent = project.nodes[targetParentId];
  if (!node || !targetParent || node.type === 'Window') return project;
  if (!canAcceptChild(targetParent.type, node.type)) return project;
  if (isDescendantOf(project.nodes, nodeId, targetParentId)) return project;

  const nextNodes: Record<string, SceneNode> = { ...project.nodes };
  let nextRootWindowIds = project.rootWindowIds;

  if (node.parentId === '') {
    nextRootWindowIds = project.rootWindowIds.filter((id) => id !== nodeId);
    const newChildren = [...targetParent.children];
    const idx =
      targetIndex === undefined
        ? newChildren.length
        : Math.max(0, Math.min(newChildren.length, targetIndex));
    newChildren.splice(idx, 0, nodeId);
    nextNodes[targetParent.id] = { ...targetParent, children: newChildren };
    nextNodes[nodeId] = { ...node, parentId: targetParent.id };
    return {
      ...project,
      rootWindowIds: nextRootWindowIds,
      nodes: nextNodes,
    };
  }

  const oldParent = project.nodes[node.parentId];
  if (!oldParent) return project;

  if (oldParent.id === targetParent.id) {
    const filtered = oldParent.children.filter((id) => id !== nodeId);
    const idx =
      targetIndex === undefined
        ? filtered.length
        : Math.max(0, Math.min(filtered.length, targetIndex));
    filtered.splice(idx, 0, nodeId);
    nextNodes[oldParent.id] = { ...oldParent, children: filtered };
  } else {
    const oldChildren = oldParent.children.filter((id) => id !== nodeId);
    const newChildren = [...targetParent.children];
    const idx =
      targetIndex === undefined
        ? newChildren.length
        : Math.max(0, Math.min(newChildren.length, targetIndex));
    newChildren.splice(idx, 0, nodeId);

    nextNodes[oldParent.id] = { ...oldParent, children: oldChildren };
    nextNodes[targetParent.id] = { ...targetParent, children: newChildren };
    nextNodes[nodeId] = { ...node, parentId: targetParent.id };
  }

  return {
    ...project,
    rootWindowIds: nextRootWindowIds,
    nodes: nextNodes,
  };
}

export function reorderSiblingNode(
  project: ProjectState,
  nodeId: string,
  direction: 'up' | 'down',
): ProjectState {
  const node = project.nodes[nodeId];
  if (!node) return project;
  const delta = direction === 'up' ? -1 : 1;

  if (!isNestedWidgetNode(node)) {
    const idx = project.rootWindowIds.indexOf(nodeId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= project.rootWindowIds.length) return project;
    const nextRoots = [...project.rootWindowIds];
    [nextRoots[idx], nextRoots[targetIdx]] = [nextRoots[targetIdx], nextRoots[idx]];
    return { ...project, rootWindowIds: nextRoots };
  }

  const parent = project.nodes[node.parentId];
  if (!parent) return project;
  const idx = parent.children.indexOf(nodeId);
  const targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= parent.children.length) return project;

  const nextChildren = [...parent.children];
  [nextChildren[idx], nextChildren[targetIdx]] = [nextChildren[targetIdx], nextChildren[idx]];

  return {
    ...project,
    nodes: {
      ...project.nodes,
      [parent.id]: { ...parent, children: nextChildren },
    },
  };
}

/**
 * Reorders a root Window or root PopupModal within `rootWindowIds`.
 * `targetIndex` is the pre-removal insertion slot in [0..rootWindowIds.length].
 */
export function reorderRootWindow(
  project: ProjectState,
  nodeId: string,
  targetIndex: number,
): ProjectState {
  const oldIdx = project.rootWindowIds.indexOf(nodeId);
  if (oldIdx === -1) return project;

  const clampedRaw = Math.max(0, Math.min(project.rootWindowIds.length, targetIndex));
  const adjustedIdx = oldIdx < clampedRaw ? clampedRaw - 1 : clampedRaw;
  if (adjustedIdx === oldIdx) return project;

  const nextRoots = project.rootWindowIds.filter((id) => id !== nodeId);
  nextRoots.splice(adjustedIdx, 0, nodeId);

  return {
    ...project,
    rootWindowIds: nextRoots,
  };
}

/**
 * Moves a normalized set of top-level nodes into `targetParentId` at `targetIndex`
 * (pre-removal slot index in `targetParent.children`).
 * Preserves relative tree order and aborts as a no-op if ANY node fails validation.
 */
export function moveNodesInProject(
  project: ProjectState,
  nodeIds: readonly string[],
  targetParentId: string,
  targetIndex?: number,
): ProjectState {
  const targetParent = project.nodes[targetParentId];
  if (!targetParent) return project;

  const normalized = orderNodeIdsByTree(
    project,
    normalizeTopLevelSelection(project.nodes, nodeIds),
  );
  if (normalized.length === 0) return project;

  for (const id of normalized) {
    const node = project.nodes[id];
    if (!node || node.type === 'Window') return project;
    if (!canAcceptChild(targetParent.type, node.type)) return project;
    if (isDescendantOf(project.nodes, id, targetParentId)) return project;
  }

  const moveSet = new Set(normalized);
  const rawTargetIdx =
    targetIndex === undefined
      ? targetParent.children.length
      : Math.max(0, Math.min(targetParent.children.length, targetIndex));

  const removedBefore = targetParent.children
    .slice(0, rawTargetIdx)
    .filter((cid) => moveSet.has(cid)).length;
  const adjustedIdx = rawTargetIdx - removedBefore;

  const nextTargetChildren = targetParent.children.filter((cid) => !moveSet.has(cid));
  nextTargetChildren.splice(adjustedIdx, 0, ...normalized);

  // Detect no-op move (all nodes already in targetParent and resulting order is identical)
  const allAlreadyInTarget = normalized.every((id) => {
    const n = project.nodes[id];
    return n && n.type !== 'Window' && n.parentId === targetParentId;
  });
  if (
    allAlreadyInTarget &&
    nextTargetChildren.length === targetParent.children.length &&
    nextTargetChildren.every((cid, idx) => cid === targetParent.children[idx])
  ) {
    return project;
  }

  const nextNodes: Record<string, SceneNode> = { ...project.nodes };
  let nextRootWindowIds = project.rootWindowIds;
  let rootsChanged = false;

  for (const id of normalized) {
    const node = project.nodes[id];
    if (!node || node.type === 'Window') continue;
    if (node.parentId === '') {
      rootsChanged = true;
    } else if (node.parentId !== targetParentId) {
      const oldParent = nextNodes[node.parentId];
      if (oldParent) {
        nextNodes[oldParent.id] = {
          ...oldParent,
          children: oldParent.children.filter((cid) => !moveSet.has(cid)),
        };
      }
    }
    nextNodes[id] = { ...node, parentId: targetParentId };
  }

  if (rootsChanged) {
    nextRootWindowIds = project.rootWindowIds.filter((id) => !moveSet.has(id));
  }

  nextNodes[targetParentId] = {
    ...nextNodes[targetParentId],
    children: nextTargetChildren,
  };

  return {
    ...project,
    rootWindowIds: nextRootWindowIds,
    nodes: nextNodes,
  };
}

/**
 * Deletes a normalized set of subtrees in one atomic step and computes a safe fallback `selectedId`.
 */
export function deleteNodesFromProject(
  project: ProjectState,
  nodeIds: readonly string[],
): ProjectState {
  const normalized = orderNodeIdsByTree(
    project,
    normalizeTopLevelSelection(project.nodes, nodeIds),
  );
  if (normalized.length === 0) return project;

  const toDelete = new Set<string>();
  for (const id of normalized) {
    collectSubtreeIds(project.nodes, id, toDelete);
  }

  const nextNodes: Record<string, SceneNode> = {};
  for (const [id, node] of Object.entries(project.nodes)) {
    if (!toDelete.has(id)) {
      const hasDeletedChild = node.children.some((cid) => toDelete.has(cid));
      nextNodes[id] = hasDeletedChild
        ? { ...node, children: node.children.filter((cid) => !toDelete.has(cid)) }
        : node;
    }
  }

  const nextRootWindowIds = project.rootWindowIds.filter((id) => !toDelete.has(id));

  let fallbackSelectedId: string | null = project.selectedId;
  if (project.selectedId && toDelete.has(project.selectedId)) {
    const firstDeleted = project.nodes[normalized[0]];
    if (firstDeleted && !isNestedWidgetNode(firstDeleted)) {
      const idx = project.rootWindowIds.indexOf(firstDeleted.id);
      fallbackSelectedId =
        nextRootWindowIds[Math.max(0, Math.min(nextRootWindowIds.length - 1, idx - 1))] ??
        nextRootWindowIds[0] ??
        null;
    } else if (firstDeleted && isNestedWidgetNode(firstDeleted)) {
      const survivingParent = nextNodes[firstDeleted.parentId];
      fallbackSelectedId = survivingParent ? survivingParent.id : nextRootWindowIds[0] ?? null;
    } else {
      fallbackSelectedId = nextRootWindowIds[0] ?? null;
    }
  }

  return {
    ...project,
    rootWindowIds: nextRootWindowIds,
    nodes: nextNodes,
    selectedId: fallbackSelectedId,
  };
}

/**
 * Duplicates a normalized set of subtrees in one atomic step, inserting copies
 * right after the last selected sibling within each parent, and returns the newly created IDs.
 */
export function duplicateNodesInProject(
  project: ProjectState,
  nodeIds: readonly string[],
): { project: ProjectState; duplicatedIds: string[] } {
  const normalized = orderNodeIdsByTree(
    project,
    normalizeTopLevelSelection(project.nodes, nodeIds),
  );
  if (normalized.length === 0) {
    return { project, duplicatedIds: [] };
  }

  const addedNodes: Record<string, SceneNode> = {};
  const duplicatedIds: string[] = [];
  const nextNodes: Record<string, SceneNode> = { ...project.nodes };
  let nextRoots = project.rootWindowIds;

  const rootGroup: string[] = [];
  const byParent = new Map<string, string[]>();

  for (const id of normalized) {
    const node = project.nodes[id];
    if (!node) continue;
    if (!isNestedWidgetNode(node)) {
      rootGroup.push(id);
    } else {
      const bucket = byParent.get(node.parentId) ?? [];
      bucket.push(id);
      byParent.set(node.parentId, bucket);
    }
  }

  if (rootGroup.length > 0) {
    const clonedRoots: string[] = [];
    let lastIdx = -1;
    for (const id of rootGroup) {
      const idx = project.rootWindowIds.indexOf(id);
      if (idx > lastIdx) lastIdx = idx;
      const clonedId = cloneSubtree(project.nodes, id, '', addedNodes, true);
      clonedRoots.push(clonedId);
      duplicatedIds.push(clonedId);
    }
    const updatedRoots = [...nextRoots];
    const insertAt = lastIdx >= 0 ? lastIdx + 1 : updatedRoots.length;
    updatedRoots.splice(insertAt, 0, ...clonedRoots);
    nextRoots = updatedRoots;
  }

  for (const [parentId, ids] of byParent.entries()) {
    const parent = nextNodes[parentId];
    if (!parent) continue;
    const clonedForParent: string[] = [];
    let lastIdx = -1;
    for (const id of ids) {
      const idx = parent.children.indexOf(id);
      if (idx > lastIdx) lastIdx = idx;
      const clonedId = cloneSubtree(project.nodes, id, parentId, addedNodes, true);
      clonedForParent.push(clonedId);
      duplicatedIds.push(clonedId);
    }
    const updatedChildren = [...parent.children];
    const insertAt = lastIdx >= 0 ? lastIdx + 1 : updatedChildren.length;
    updatedChildren.splice(insertAt, 0, ...clonedForParent);
    nextNodes[parentId] = {
      ...parent,
      children: updatedChildren,
    };
  }

  if (duplicatedIds.length === 0) {
    return { project, duplicatedIds: [] };
  }

  return {
    project: {
      ...project,
      rootWindowIds: nextRoots,
      nodes: { ...nextNodes, ...addedNodes },
      selectedId: duplicatedIds[duplicatedIds.length - 1],
    },
    duplicatedIds,
  };
}

/**
 * Sets `visible` across a batch of nodes in one atomic mutation.
 */
export function setNodesVisibleInProject(
  project: ProjectState,
  nodeIds: readonly string[],
  visible: boolean,
): ProjectState {
  const uniqueIds = Array.from(new Set(nodeIds)).filter((id) => Boolean(project.nodes[id]));
  if (uniqueIds.length === 0) return project;

  let changed = false;
  const nextNodes: Record<string, SceneNode> = { ...project.nodes };
  for (const id of uniqueIds) {
    const node = nextNodes[id];
    if (node && node.visible !== visible) {
      nextNodes[id] = { ...node, visible };
      changed = true;
    }
  }

  if (!changed) return project;
  return {
    ...project,
    nodes: nextNodes,
  };
}

/**
 * Updates `disabled` and/or `fullWidth` across all selected widget nodes in one atomic mutation.
 */
export function updateNodesWidgetPropsInProject(
  project: ProjectState,
  nodeIds: readonly string[],
  patch: Pick<ImGuiWidgetProps, 'disabled' | 'fullWidth'>,
): ProjectState {
  const uniqueIds = Array.from(new Set(nodeIds)).filter((id) => {
    const n = project.nodes[id];
    return Boolean(n && n.type !== 'Window');
  });
  if (uniqueIds.length === 0) return project;

  let changed = false;
  const nextNodes: Record<string, SceneNode> = { ...project.nodes };

  for (const id of uniqueIds) {
    const node = nextNodes[id];
    if (!node || node.type === 'Window') continue;
    const nextDisabled =
      patch.disabled !== undefined ? patch.disabled : node.props.disabled;
    const nextFullWidth =
      patch.fullWidth !== undefined ? patch.fullWidth : node.props.fullWidth;

    if (nextDisabled !== node.props.disabled || nextFullWidth !== node.props.fullWidth) {
      nextNodes[id] = {
        ...node,
        props: {
          ...node.props,
          ...(patch.disabled !== undefined ? { disabled: patch.disabled } : {}),
          ...(patch.fullWidth !== undefined ? { fullWidth: patch.fullWidth } : {}),
        },
      };
      changed = true;
    }
  }

  if (!changed) return project;
  return {
    ...project,
    nodes: nextNodes,
  };
}

/**
 * Checks whether all normalized nodes share a common parent and can legally be wrapped
 * inside `containerType` under Dear ImGui hierarchy rules.
 */
export function canWrapNodes(
  project: ProjectState,
  nodeIds: readonly string[],
  containerType: WrapContainerType,
): boolean {
  const normalized = normalizeTopLevelSelection(project.nodes, nodeIds);
  if (normalized.length === 0) return false;

  let sharedParentId: string | null = null;
  for (const id of normalized) {
    const node = project.nodes[id];
    if (!node || !isNestedWidgetNode(node)) return false;
    if (sharedParentId === null) {
      sharedParentId = node.parentId;
    } else if (sharedParentId !== node.parentId) {
      return false;
    }
    if (!canAcceptChild(containerType, node.type)) return false;
  }

  if (!sharedParentId) return false;
  const parent = project.nodes[sharedParentId];
  if (!parent) return false;
  if (!canAcceptChild(parent.type, containerType)) return false;

  return normalized.every((id) => parent.children.includes(id));
}

/**
 * Wraps normalized sibling nodes inside a newly created container placed at the index
 * of the first selected sibling, preserving their original relative order.
 */
export function wrapNodesInProject(
  project: ProjectState,
  nodeIds: readonly string[],
  containerType: WrapContainerType,
): ProjectState {
  if (!canWrapNodes(project, nodeIds, containerType)) return project;

  const normalized = normalizeTopLevelSelection(project.nodes, nodeIds);
  const firstNode = project.nodes[normalized[0]] as ImGuiWidgetNode;
  const parent = project.nodes[firstNode.parentId];
  if (!parent) return project;

  const selectedSet = new Set(normalized);
  const orderedIds = parent.children.filter((cid) => selectedSet.has(cid));
  if (orderedIds.length === 0) return project;

  const firstIdx = parent.children.indexOf(orderedIds[0]);
  if (firstIdx < 0) return project;

  const wrapper = createWidgetNode(containerType, parent.id, {
    children: orderedIds,
  });

  const nextParentChildren = parent.children.filter((cid) => !selectedSet.has(cid));
  nextParentChildren.splice(firstIdx, 0, wrapper.id);

  const nextNodes: Record<string, SceneNode> = {
    ...project.nodes,
    [wrapper.id]: wrapper,
    [parent.id]: {
      ...parent,
      children: nextParentChildren,
    },
  };

  for (const cid of orderedIds) {
    const child = project.nodes[cid];
    if (child && child.type !== 'Window') {
      nextNodes[cid] = { ...child, parentId: wrapper.id };
    }
  }

  return {
    ...project,
    nodes: nextNodes,
    selectedId: wrapper.id,
  };
}

/**
 * Checks whether a non-Window container can be unwrapped into its parent
 * without violating `canAcceptChild` for any of its children.
 */
export function canUnwrapNode(project: ProjectState, nodeId: string): boolean {
  const node = project.nodes[nodeId];
  if (!node || !isContainerType(node.type) || !isNestedWidgetNode(node)) {
    return false;
  }
  const parent = project.nodes[node.parentId];
  if (!parent || !parent.children.includes(nodeId)) return false;

  return node.children.every((cid) => {
    const child = project.nodes[cid];
    return Boolean(child && canAcceptChild(parent.type, child.type));
  });
}

/**
 * Replaces a container with its direct children in its parent and deletes the container.
 */
export function unwrapNodeInProject(project: ProjectState, nodeId: string): ProjectState {
  if (!canUnwrapNode(project, nodeId)) return project;

  const node = project.nodes[nodeId] as ImGuiWidgetNode;
  const parent = project.nodes[node.parentId];
  if (!parent) return project;

  const idx = parent.children.indexOf(nodeId);
  if (idx < 0) return project;

  const nextParentChildren = [...parent.children];
  nextParentChildren.splice(idx, 1, ...node.children);

  const nextNodes: Record<string, SceneNode> = {};
  for (const [id, existing] of Object.entries(project.nodes)) {
    if (id !== nodeId) {
      nextNodes[id] = existing;
    }
  }

  nextNodes[parent.id] = {
    ...parent,
    children: nextParentChildren,
  };

  for (const cid of node.children) {
    const child = nextNodes[cid];
    if (child && child.type !== 'Window') {
      nextNodes[cid] = { ...child, parentId: parent.id };
    }
  }

  return {
    ...project,
    nodes: nextNodes,
    selectedId: node.children[0] ?? parent.id,
  };
}

/**
 * Serializes a deep snapshot of normalized selected subtrees into an internal clipboard payload.
 */
export function createClipboardPayload(
  project: ProjectState,
  nodeIds: readonly string[],
): ClipboardPayload | null {
  const normalized = orderNodeIdsByTree(
    project,
    normalizeTopLevelSelection(project.nodes, nodeIds),
  );
  if (normalized.length === 0) return null;

  const nodes: Record<string, SceneNode> = {};
  for (const id of normalized) {
    snapshotSubtree(project.nodes, id, nodes);
  }

  const isRootWindowPayload = normalized.every((id) => {
    const n = project.nodes[id];
    return Boolean(n && !isNestedWidgetNode(n));
  });

  return {
    rootIds: normalized,
    nodes,
    isRootWindowPayload,
  };
}

/**
 * Pastes deep-cloned subtrees (with fresh IDs and cleared `cppVarName`) from a ClipboardPayload.
 */
export function pasteNodesIntoProject(
  project: ProjectState,
  payload: ClipboardPayload,
  targetParentId?: string | null,
  insertIndex?: number,
): { project: ProjectState; pastedIds: string[] } {
  if (!payload || payload.rootIds.length === 0) {
    return { project, pastedIds: [] };
  }

  const validSourceIds = payload.rootIds.filter((id) => Boolean(payload.nodes[id]));
  if (validSourceIds.length === 0) {
    return { project, pastedIds: [] };
  }

  const addedNodes: Record<string, SceneNode> = {};
  const pastedIds: string[] = [];

  // Root windows / root PopupModals
  const hasExplicitParent = typeof targetParentId === 'string' && targetParentId.length > 0;
  const shouldPasteAsRoots =
    payload.isRootWindowPayload &&
    (!hasExplicitParent || validSourceIds.some((id) => payload.nodes[id]?.type === 'Window'));

  if (shouldPasteAsRoots) {
    const nextRoots = [...project.rootWindowIds];
    let insertAt =
      insertIndex !== undefined
        ? Math.max(0, Math.min(nextRoots.length, insertIndex))
        : project.selectedId && nextRoots.includes(project.selectedId)
        ? nextRoots.indexOf(project.selectedId) + 1
        : nextRoots.length;

    for (const srcId of validSourceIds) {
      const srcNode = payload.nodes[srcId];
      if (!srcNode) continue;
      if (srcNode.type !== 'Window' && srcNode.type !== 'PopupModal') continue;
      const clonedId = cloneSubtree(payload.nodes, srcId, '', addedNodes, false, true);
      nextRoots.splice(insertAt, 0, clonedId);
      insertAt += 1;
      pastedIds.push(clonedId);
    }

    if (pastedIds.length === 0) {
      return { project, pastedIds: [] };
    }

    return {
      project: {
        ...project,
        rootWindowIds: nextRoots,
        nodes: { ...project.nodes, ...addedNodes },
        selectedId: pastedIds[pastedIds.length - 1],
      },
      pastedIds,
    };
  }

  // Nested widget paste
  const nextNodes: Record<string, SceneNode> = { ...project.nodes };
  const parentInsertOffsets = new Map<string, number>();

  for (const srcId of validSourceIds) {
    const srcNode = payload.nodes[srcId];
    if (!srcNode || srcNode.type === 'Window') continue;

    let resolvedParentId: string | null = null;
    let baseInsertIdx: number | null = null;

    if (hasExplicitParent && targetParentId) {
      const explicitParent = nextNodes[targetParentId];
      if (explicitParent && canAcceptChild(explicitParent.type, srcNode.type)) {
        resolvedParentId = explicitParent.id;
        baseInsertIdx =
          insertIndex !== undefined
            ? Math.max(0, Math.min(explicitParent.children.length, insertIndex))
            : explicitParent.children.length;
      }
    } else {
      const selected = project.selectedId ? nextNodes[project.selectedId] : undefined;
      if (selected && isContainerType(selected.type) && canAcceptChild(selected.type, srcNode.type)) {
        resolvedParentId = selected.id;
        baseInsertIdx = selected.children.length;
      } else if (
        selected &&
        isNestedWidgetNode(selected) &&
        nextNodes[selected.parentId] &&
        canAcceptChild(nextNodes[selected.parentId].type, srcNode.type)
      ) {
        const selParent = nextNodes[selected.parentId];
        resolvedParentId = selParent.id;
        const selIdx = project.nodes[selParent.id]?.children.indexOf(selected.id) ?? -1;
        baseInsertIdx = selIdx >= 0 ? selIdx + 1 : selParent.children.length;
      } else {
        const fallbackId = resolveTargetContainerId(project, srcNode.type, project.selectedId);
        if (fallbackId && nextNodes[fallbackId] && canAcceptChild(nextNodes[fallbackId].type, srcNode.type)) {
          resolvedParentId = fallbackId;
          baseInsertIdx = nextNodes[fallbackId].children.length;
        }
      }
    }

    if (!resolvedParentId) continue;
    const parent = nextNodes[resolvedParentId];
    if (!parent || !canAcceptChild(parent.type, srcNode.type)) continue;

    const priorOffset = parentInsertOffsets.get(resolvedParentId) ?? 0;
    const computedIdx =
      baseInsertIdx !== null
        ? Math.max(0, Math.min(parent.children.length, baseInsertIdx + priorOffset))
        : parent.children.length;

    const clonedId = cloneSubtree(payload.nodes, srcId, resolvedParentId, addedNodes, false, false);
    const updatedChildren = [...parent.children];
    updatedChildren.splice(computedIdx, 0, clonedId);
    nextNodes[resolvedParentId] = {
      ...parent,
      children: updatedChildren,
    };
    parentInsertOffsets.set(resolvedParentId, priorOffset + 1);
    pastedIds.push(clonedId);
  }

  if (pastedIds.length === 0) {
    return { project, pastedIds: [] };
  }

  return {
    project: {
      ...project,
      nodes: { ...nextNodes, ...addedNodes },
      selectedId: pastedIds[pastedIds.length - 1],
    },
    pastedIds,
  };
}

export type ProjectAction =
  | { type: 'SELECT_NODE'; nodeId: string | null }
  | { type: 'SET_PROJECT_NAME'; name: string }
  | { type: 'ADD_NODE'; nodeType: NodeType; targetParentId?: string | null; insertIndex?: number }
  | { type: 'ADD_WIDGET_AT'; widgetType: WidgetType; targetParentId: string; insertIndex: number }
  | { type: 'DELETE_NODE'; nodeId: string }
  | { type: 'DELETE_NODES'; nodeIds: string[] }
  | { type: 'DUPLICATE_NODE'; nodeId: string }
  | { type: 'DUPLICATE_NODES'; nodeIds: string[] }
  | { type: 'MOVE_NODE'; nodeId: string; targetParentId: string; targetIndex?: number }
  | { type: 'MOVE_NODES'; nodeIds: string[]; targetParentId: string; targetIndex?: number }
  | { type: 'REORDER_NODE'; nodeId: string; direction: 'up' | 'down' }
  | { type: 'REORDER_ROOT_WINDOW'; nodeId: string; targetIndex: number }
  | { type: 'SET_NODES_VISIBLE'; nodeIds: string[]; visible: boolean }
  | {
      type: 'UPDATE_NODES_WIDGET_PROPS';
      nodeIds: string[];
      patch: Pick<ImGuiWidgetProps, 'disabled' | 'fullWidth'>;
    }
  | { type: 'WRAP_NODES'; nodeIds: string[]; containerType: WrapContainerType }
  | { type: 'UNWRAP_NODE'; nodeId: string }
  | {
      type: 'PASTE_NODES';
      payload: ClipboardPayload;
      targetParentId?: string | null;
      insertIndex?: number;
    }
  | {
      type: 'UPDATE_NODE_META';
      nodeId: string;
      patch: { label?: string; visible?: boolean; cppVarName?: string };
      transient?: boolean;
    }
  | {
      type: 'UPDATE_WINDOW';
      nodeId: string;
      patch: { pos?: Vec2; size?: Vec2; collapsed?: boolean; flags?: Partial<ImGuiWindowFlags> };
      transient?: boolean;
    }
  | {
      type: 'UPDATE_WIDGET_PROPS';
      nodeId: string;
      patch: Partial<ImGuiWidgetProps>;
      transient?: boolean;
    }
  | { type: 'APPLY_STYLE_PRESET'; preset: ImGuiStylePresetId }
  | {
      type: 'UPDATE_STYLE_FIELDS';
      patch: Partial<Omit<ImGuiStyleConfig, 'colors'>>;
      transient?: boolean;
    }
  | {
      type: 'UPDATE_STYLE_COLOR';
      slot: ImGuiColorSlot;
      color: RgbaColor;
      transient?: boolean;
    }
  | { type: 'UPDATE_VIEWPORT'; patch: Partial<ViewportConfig> }
  | { type: 'RESET_WINDOWS_IN_VIEW' }
  | { type: 'LOAD_PROJECT'; project: ProjectState; clearHistory?: boolean }
  | { type: 'IMPORT_CPP_REPLACE'; project: ProjectState; applyStyle?: boolean }
  | { type: 'IMPORT_CPP_APPEND'; project: ProjectState; applyStyle?: boolean }
  | { type: 'APPLY_LIVE_CODE_SYNC'; project: ProjectState; sessionId: string }
  | { type: 'BEGIN_TRANSACTION' }
  | { type: 'COMMIT_TRANSACTION' }
  | { type: 'UNDO' }
  | { type: 'REDO' };

function applyProjectMutation(project: ProjectState, action: ProjectAction): ProjectState {
  switch (action.type) {
    case 'SET_PROJECT_NAME':
      return { ...project, name: action.name };
    case 'ADD_NODE':
      return addNodeToProject(project, action.nodeType, action.targetParentId, action.insertIndex);
    case 'ADD_WIDGET_AT':
      return addWidgetAtInProject(
        project,
        action.widgetType,
        action.targetParentId,
        action.insertIndex,
      );
    case 'DELETE_NODE':
      return deleteNodeFromProject(project, action.nodeId);
    case 'DELETE_NODES':
      return deleteNodesFromProject(project, action.nodeIds);
    case 'DUPLICATE_NODE':
      return duplicateNodeInProject(project, action.nodeId);
    case 'DUPLICATE_NODES':
      return duplicateNodesInProject(project, action.nodeIds).project;
    case 'MOVE_NODE':
      return moveNodeInProject(project, action.nodeId, action.targetParentId, action.targetIndex);
    case 'MOVE_NODES':
      return moveNodesInProject(
        project,
        action.nodeIds,
        action.targetParentId,
        action.targetIndex,
      );
    case 'REORDER_NODE':
      return reorderSiblingNode(project, action.nodeId, action.direction);
    case 'REORDER_ROOT_WINDOW':
      return reorderRootWindow(project, action.nodeId, action.targetIndex);
    case 'SET_NODES_VISIBLE':
      return setNodesVisibleInProject(project, action.nodeIds, action.visible);
    case 'UPDATE_NODES_WIDGET_PROPS':
      return updateNodesWidgetPropsInProject(project, action.nodeIds, action.patch);
    case 'WRAP_NODES':
      return wrapNodesInProject(project, action.nodeIds, action.containerType);
    case 'UNWRAP_NODE':
      return unwrapNodeInProject(project, action.nodeId);
    case 'PASTE_NODES':
      return pasteNodesIntoProject(
        project,
        action.payload,
        action.targetParentId,
        action.insertIndex,
      ).project;
    case 'UPDATE_NODE_META': {
      const node = project.nodes[action.nodeId];
      if (!node) return project;
      const updated: SceneNode = {
        ...node,
        ...(action.patch.label !== undefined ? { label: action.patch.label } : {}),
        ...(action.patch.visible !== undefined ? { visible: action.patch.visible } : {}),
        ...(action.patch.cppVarName !== undefined ? { cppVarName: action.patch.cppVarName || undefined } : {}),
      };
      return {
        ...project,
        nodes: { ...project.nodes, [node.id]: updated },
      };
    }
    case 'UPDATE_WINDOW': {
      const node = project.nodes[action.nodeId];
      if (!node || node.type !== 'Window') return project;
      const clampedSize = action.patch.size
        ? {
            x: Math.max(160, Math.round(action.patch.size.x)),
            y: Math.max(100, Math.round(action.patch.size.y)),
          }
        : node.size;
      const clampedPos = action.patch.pos
        ? {
            x: Math.round(action.patch.pos.x),
            y: Math.round(action.patch.pos.y),
          }
        : node.pos;

      const updated: ImGuiWindowNode = {
        ...node,
        pos: clampedPos,
        size: clampedSize,
        collapsed: action.patch.collapsed ?? node.collapsed,
        flags: action.patch.flags ? { ...node.flags, ...action.patch.flags } : node.flags,
      };
      return {
        ...project,
        nodes: { ...project.nodes, [node.id]: updated },
      };
    }
    case 'UPDATE_WIDGET_PROPS': {
      const node = project.nodes[action.nodeId];
      if (!node || node.type === 'Window') return project;
      const updated: ImGuiWidgetNode = {
        ...node,
        props: { ...node.props, ...action.patch },
      };
      return {
        ...project,
        nodes: { ...project.nodes, [node.id]: updated },
      };
    }
    case 'APPLY_STYLE_PRESET':
      return {
        ...project,
        style: createStylePreset(action.preset),
      };
    case 'UPDATE_STYLE_FIELDS':
      return {
        ...project,
        style: {
          ...project.style,
          ...action.patch,
        },
      };
    case 'UPDATE_STYLE_COLOR':
      return {
        ...project,
        style: {
          ...project.style,
          colors: {
            ...project.style.colors,
            [action.slot]: {
              r: Math.min(1, Math.max(0, action.color.r)),
              g: Math.min(1, Math.max(0, action.color.g)),
              b: Math.min(1, Math.max(0, action.color.b)),
              a: Math.min(1, Math.max(0, action.color.a)),
            },
          },
        },
      };
    case 'RESET_WINDOWS_IN_VIEW': {
      const nextNodes: Record<string, SceneNode> = { ...project.nodes };
      project.rootWindowIds.forEach((winId, idx) => {
        const win = nextNodes[winId];
        if (win && win.type === 'Window') {
          nextNodes[winId] = {
            ...win,
            pos: { x: 32 + idx * 36, y: 28 + idx * 28 },
          };
        }
      });
      return {
        ...project,
        nodes: nextNodes,
        viewport: {
          ...project.viewport,
          zoom: 1,
          pan: { x: 0, y: 0 },
        },
      };
    }
    case 'IMPORT_CPP_REPLACE': {
      return {
        ...action.project,
        style: action.applyStyle === false ? project.style : action.project.style,
        viewport: { ...project.viewport, pan: { ...project.viewport.pan } },
      };
    }
    case 'IMPORT_CPP_APPEND': {
      const addedNodes: Record<string, SceneNode> = {};
      const appendedRootIds: string[] = [];
      const existingWinCount = project.rootWindowIds.length;

      action.project.rootWindowIds.forEach((rootId, idx) => {
        const origRoot = action.project.nodes[rootId];
        if (!origRoot) return;
        const clonedRootId = cloneSubtree(action.project.nodes, rootId, '', addedNodes, false);
        const clonedRoot = addedNodes[clonedRootId];
        if (clonedRoot && clonedRoot.type === 'Window' && existingWinCount > 0) {
          addedNodes[clonedRootId] = {
            ...clonedRoot,
            pos: {
              x: clonedRoot.pos.x + 28 * (existingWinCount + idx),
              y: clonedRoot.pos.y + 24 * (existingWinCount + idx),
            },
          };
        }
        appendedRootIds.push(clonedRootId);
      });

      if (appendedRootIds.length === 0) {
        return action.applyStyle ? { ...project, style: action.project.style } : project;
      }

      return {
        ...project,
        rootWindowIds: [...project.rootWindowIds, ...appendedRootIds],
        nodes: { ...project.nodes, ...addedNodes },
        selectedId: appendedRootIds[0] ?? project.selectedId,
        style: action.applyStyle ? action.project.style : project.style,
      };
    }
    default:
      return project;
  }
}

export function historyReducer(state: HistoryState, action: ProjectAction): HistoryState {
  switch (action.type) {
    case 'SELECT_NODE': {
      const nextSelectedId =
        action.nodeId && state.present.nodes[action.nodeId] ? action.nodeId : null;
      if (state.present.selectedId === nextSelectedId && !state.lastBatchCreatedIds) {
        return state;
      }
      return {
        ...state,
        present: {
          ...state.present,
          selectedId: nextSelectedId,
        },
        lastBatchCreatedIds: undefined,
      };
    }

    case 'UPDATE_VIEWPORT':
      return {
        ...state,
        present: {
          ...state.present,
          viewport: { ...state.present.viewport, ...action.patch },
        },
        lastBatchCreatedIds: undefined,
      };

    case 'LOAD_PROJECT':
      if (action.clearHistory) {
        return createHistoryState(action.project);
      }
      return pushHistory(state, action.project);

    case 'APPLY_LIVE_CODE_SYNC': {
      const nextPresent: ProjectState = {
        ...action.project,
        viewport: { ...state.present.viewport, pan: { ...state.present.viewport.pan } },
      };

      // Coalesce repeated live code edits within the same editing session into a single Undo step
      if (state.liveCodeSessionId === action.sessionId && state.past.length > 0) {
        return {
          ...state,
          present: nextPresent,
          future: [],
          transactionBase: null,
          liveCodeSessionId: action.sessionId,
          lastBatchCreatedIds: undefined,
        };
      }

      const snapshotToPush = state.transactionBase ?? state.present;
      const past = [...state.past, snapshotToPush];
      if (past.length > MAX_HISTORY_STEPS) {
        past.splice(0, past.length - MAX_HISTORY_STEPS);
      }
      return {
        past,
        present: nextPresent,
        future: [],
        transactionBase: null,
        liveCodeSessionId: action.sessionId,
        lastBatchCreatedIds: undefined,
      };
    }

    case 'BEGIN_TRANSACTION':
      return {
        ...state,
        transactionBase: state.transactionBase ?? state.present,
        liveCodeSessionId: null,
        lastBatchCreatedIds: undefined,
      };

    case 'COMMIT_TRANSACTION': {
      if (!state.transactionBase) return state;
      if (state.transactionBase === state.present) {
        return {
          ...state,
          transactionBase: null,
          liveCodeSessionId: null,
          lastBatchCreatedIds: undefined,
        };
      }
      const past = [...state.past, state.transactionBase];
      if (past.length > MAX_HISTORY_STEPS) {
        past.splice(0, past.length - MAX_HISTORY_STEPS);
      }
      return {
        past,
        present: state.present,
        future: [],
        transactionBase: null,
        liveCodeSessionId: null,
        lastBatchCreatedIds: undefined,
      };
    }

    case 'UNDO': {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      const nextPast = state.past.slice(0, -1);
      return {
        past: nextPast,
        present: previous,
        future: [state.present, ...state.future].slice(0, MAX_HISTORY_STEPS),
        transactionBase: null,
        liveCodeSessionId: null,
        lastBatchCreatedIds: undefined,
      };
    }

    case 'REDO': {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      const nextFuture = state.future.slice(1);
      return {
        past: [...state.past, state.present].slice(-MAX_HISTORY_STEPS),
        present: next,
        future: nextFuture,
        transactionBase: null,
        liveCodeSessionId: null,
        lastBatchCreatedIds: undefined,
      };
    }

    case 'DUPLICATE_NODES': {
      const { project: nextPresent, duplicatedIds } = duplicateNodesInProject(
        state.present,
        action.nodeIds,
      );
      if (nextPresent === state.present) return state;
      if (state.transactionBase) {
        const past = [...state.past, state.transactionBase];
        if (past.length > MAX_HISTORY_STEPS) {
          past.splice(0, past.length - MAX_HISTORY_STEPS);
        }
        return {
          past,
          present: nextPresent,
          future: [],
          transactionBase: null,
          liveCodeSessionId: null,
          lastBatchCreatedIds: duplicatedIds,
        };
      }
      return pushHistory(state, nextPresent, duplicatedIds);
    }

    case 'PASTE_NODES': {
      const { project: nextPresent, pastedIds } = pasteNodesIntoProject(
        state.present,
        action.payload,
        action.targetParentId,
        action.insertIndex,
      );
      if (nextPresent === state.present) return state;
      if (state.transactionBase) {
        const past = [...state.past, state.transactionBase];
        if (past.length > MAX_HISTORY_STEPS) {
          past.splice(0, past.length - MAX_HISTORY_STEPS);
        }
        return {
          past,
          present: nextPresent,
          future: [],
          transactionBase: null,
          liveCodeSessionId: null,
          lastBatchCreatedIds: pastedIds,
        };
      }
      return pushHistory(state, nextPresent, pastedIds);
    }

    default: {
      const nextPresent = applyProjectMutation(state.present, action);
      if (nextPresent === state.present) return state;

      const isTransient = 'transient' in action && action.transient === true;
      if (isTransient) {
        return {
          ...state,
          transactionBase: state.transactionBase ?? state.present,
          present: nextPresent,
          liveCodeSessionId: null,
          lastBatchCreatedIds: undefined,
        };
      }

      // If a non-transient action fires while a transaction is open, commit from transactionBase
      if (state.transactionBase) {
        const past = [...state.past, state.transactionBase];
        if (past.length > MAX_HISTORY_STEPS) {
          past.splice(0, past.length - MAX_HISTORY_STEPS);
        }
        return {
          past,
          present: nextPresent,
          future: [],
          transactionBase: null,
          liveCodeSessionId: null,
          lastBatchCreatedIds: undefined,
        };
      }

      return pushHistory(state, nextPresent);
    }
  }
}

export function canNodeHaveChildren(node: SceneNode): boolean {
  return isContainerType(node.type);
}

import type { ProjectState, SceneNode } from '../model/types';

export interface SelectionState {
  selectedIds: string[];
  primaryId: string | null;
  anchorId: string | null;
}

export interface SelectionClickParams {
  project: ProjectState;
  currentSelectedIds: readonly string[];
  anchorId: string | null;
  clickedId: string | null;
  ctrlOrMeta: boolean;
  shift: boolean;
  visibleOrderedIds: readonly string[];
}

export interface HoverTargets {
  hoveredId: string | null;
  parentId: string | null;
}

/**
 * Resolves the active hovered node and its immediate parent node ID.
 * Returns `{ hoveredId: null, parentId: null }` if `hoveredId` is null or missing from `nodes`.
 * Root nodes (`Window` or nodes with `parentId === ''`) yield `parentId: null`.
 */
export function resolveHoverTargets(
  nodes: Record<string, SceneNode>,
  hoveredId: string | null,
): HoverTargets {
  if (!hoveredId) {
    return { hoveredId: null, parentId: null };
  }
  const node = nodes[hoveredId];
  if (!node) {
    return { hoveredId: null, parentId: null };
  }
  if (node.type === 'Window' || node.parentId === '') {
    return { hoveredId: node.id, parentId: null };
  }
  const parent = nodes[node.parentId];
  return {
    hoveredId: node.id,
    parentId: parent && parent.id !== node.id ? parent.id : null,
  };
}

/**
 * Returns the ID of the root element (Window or root PopupModal with parentId === '')
 * that contains `nodeId`. Returns `null` if `nodeId` is null or missing.
 */
export function getRootWindowId(
  nodes: Record<string, SceneNode>,
  nodeId: string | null,
): string | null {
  if (!nodeId) return null;
  let cursor: SceneNode | undefined = nodes[nodeId];
  if (!cursor) return null;

  const visited = new Set<string>();
  while (cursor) {
    if (visited.has(cursor.id)) return null;
    visited.add(cursor.id);

    if (cursor.type === 'Window' || cursor.parentId === '') {
      return cursor.id;
    }

    const parent: SceneNode | undefined = nodes[cursor.parentId];
    if (!parent) {
      return cursor.id;
    }
    cursor = parent;
  }

  return null;
}

/**
 * Returns a flat list of node IDs in exact visual tree order,
 * skipping descendants of collapsed containers.
 */
export function flattenVisibleTreeIds(
  project: ProjectState,
  collapsedNodes: Readonly<Record<string, boolean>>,
): string[] {
  const result: string[] = [];
  const visited = new Set<string>();

  const visit = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    const node = project.nodes[nodeId];
    if (!node) return;
    visited.add(nodeId);
    result.push(nodeId);

    if (!collapsedNodes[nodeId] && node.children.length > 0) {
      for (const childId of node.children) {
        visit(childId);
      }
    }
  };

  for (const rootId of project.rootWindowIds) {
    visit(rootId);
  }

  return result;
}

/**
 * Deduplicates `selectedIds`, removes non-existent IDs, and filters out any node
 * whose ancestor is already present in `selectedIds`, preserving input order.
 */
export function normalizeTopLevelSelection(
  nodes: Record<string, SceneNode>,
  selectedIds: readonly string[],
): string[] {
  const uniqueValid: string[] = [];
  const validSet = new Set<string>();

  for (const id of selectedIds) {
    if (nodes[id] && !validSet.has(id)) {
      validSet.add(id);
      uniqueValid.push(id);
    }
  }

  if (uniqueValid.length <= 1) {
    return uniqueValid;
  }

  return uniqueValid.filter((id) => {
    let cursor: SceneNode | undefined = nodes[id];
    const visited = new Set<string>([id]);
    while (cursor && cursor.type !== 'Window' && cursor.parentId !== '') {
      const parentId: string = cursor.parentId;
      if (visited.has(parentId)) break;
      visited.add(parentId);
      if (validSet.has(parentId)) {
        return false;
      }
      cursor = nodes[parentId];
    }
    return true;
  });
}

/**
 * Orders a list of node IDs according to their depth-first tree position in `project`.
 */
export function orderNodeIdsByTree(
  project: ProjectState,
  nodeIds: readonly string[],
): string[] {
  if (nodeIds.length <= 1) return [...nodeIds];
  const treeOrder = flattenVisibleTreeIds(project, {});
  const rankMap = new Map<string, number>();
  treeOrder.forEach((id, idx) => rankMap.set(id, idx));

  return [...nodeIds].sort((a, b) => {
    const ra = rankMap.get(a);
    const rb = rankMap.get(b);
    if (ra === undefined && rb === undefined) return 0;
    if (ra === undefined) return 1;
    if (rb === undefined) return -1;
    return ra - rb;
  });
}

/**
 * Resolves single-click, Ctrl/Cmd+Click (toggle), and Shift+Click (range) selection
 * while strictly enforcing the single-root-window invariant.
 */
export function resolveSelectionClick(params: SelectionClickParams): SelectionState {
  const {
    project,
    currentSelectedIds,
    anchorId,
    clickedId,
    ctrlOrMeta,
    shift,
    visibleOrderedIds,
  } = params;

  if (!clickedId || !project.nodes[clickedId]) {
    return { selectedIds: [], primaryId: null, anchorId: null };
  }

  const clickedRootId = getRootWindowId(project.nodes, clickedId);
  const validCurrent: string[] = [];
  const seen = new Set<string>();
  for (const id of currentSelectedIds) {
    if (project.nodes[id] && !seen.has(id)) {
      seen.add(id);
      validCurrent.push(id);
    }
  }

  const currentRootId =
    validCurrent.length > 0 ? getRootWindowId(project.nodes, validCurrent[0]) : null;

  // Normal click: select only clicked node
  if (!ctrlOrMeta && !shift) {
    return {
      selectedIds: [clickedId],
      primaryId: clickedId,
      anchorId: clickedId,
    };
  }

  // Shift+Click: contiguous visible range within the same root window
  if (shift) {
    const validAnchor =
      anchorId &&
      project.nodes[anchorId] &&
      getRootWindowId(project.nodes, anchorId) === clickedRootId
        ? anchorId
        : null;

    if (!validAnchor) {
      return {
        selectedIds: [clickedId],
        primaryId: clickedId,
        anchorId: clickedId,
      };
    }

    const anchorIdx = visibleOrderedIds.indexOf(validAnchor);
    const clickedIdx = visibleOrderedIds.indexOf(clickedId);

    if (anchorIdx === -1 || clickedIdx === -1) {
      return {
        selectedIds: [clickedId],
        primaryId: clickedId,
        anchorId: clickedId,
      };
    }

    const start = Math.min(anchorIdx, clickedIdx);
    const end = Math.max(anchorIdx, clickedIdx);
    const rangeIds = visibleOrderedIds
      .slice(start, end + 1)
      .filter(
        (id) =>
          Boolean(project.nodes[id]) &&
          getRootWindowId(project.nodes, id) === clickedRootId,
      );

    if (rangeIds.length === 0) {
      return {
        selectedIds: [clickedId],
        primaryId: clickedId,
        anchorId: clickedId,
      };
    }

    return {
      selectedIds: rangeIds,
      primaryId: clickedId,
      anchorId: validAnchor,
    };
  }

  // Ctrl/Cmd+Click: toggle within the same root window, or reset on cross-window click
  if (validCurrent.length === 0 || currentRootId !== clickedRootId) {
    return {
      selectedIds: [clickedId],
      primaryId: clickedId,
      anchorId: clickedId,
    };
  }

  if (validCurrent.includes(clickedId)) {
    const nextIds = validCurrent.filter((id) => id !== clickedId);
    if (nextIds.length === 0) {
      return { selectedIds: [], primaryId: null, anchorId: null };
    }
    const nextPrimary = nextIds[nextIds.length - 1];
    const nextAnchor = anchorId && nextIds.includes(anchorId) ? anchorId : nextPrimary;
    return {
      selectedIds: nextIds,
      primaryId: nextPrimary,
      anchorId: nextAnchor,
    };
  }

  return {
    selectedIds: [...validCurrent, clickedId],
    primaryId: clickedId,
    anchorId: clickedId,
  };
}

/**
 * Cleans and reconciles multi-selection against the latest `ProjectState`
 * (e.g., after Undo/Redo, deletion, wrap, import, or external project load),
 * keeping `primaryId` strictly synchronized with `project.selectedId` and enforcing
 * the single-root-window invariant.
 */
export function pruneSelectionToProject(
  project: ProjectState,
  selectedIds: readonly string[],
  anchorId: string | null,
): SelectionState {
  const projectSelectedId =
    project.selectedId && project.nodes[project.selectedId] ? project.selectedId : null;

  if (!projectSelectedId) {
    return { selectedIds: [], primaryId: null, anchorId: null };
  }

  const targetRootId = getRootWindowId(project.nodes, projectSelectedId);
  const pruned: string[] = [];
  const seen = new Set<string>();

  for (const id of selectedIds) {
    if (
      project.nodes[id] &&
      !seen.has(id) &&
      getRootWindowId(project.nodes, id) === targetRootId
    ) {
      seen.add(id);
      pruned.push(id);
    }
  }

  if (!seen.has(projectSelectedId)) {
    return {
      selectedIds: [projectSelectedId],
      primaryId: projectSelectedId,
      anchorId: projectSelectedId,
    };
  }

  const nextAnchor =
    anchorId && seen.has(anchorId) ? anchorId : projectSelectedId;

  return {
    selectedIds: pruned,
    primaryId: projectSelectedId,
    anchorId: nextAnchor,
  };
}

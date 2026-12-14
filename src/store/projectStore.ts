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

export const MAX_HISTORY_STEPS = 100;

export interface HistoryState {
  past: ProjectState[];
  present: ProjectState;
  future: ProjectState[];
  /** Snapshot captured before a transient drag/slider gesture begins */
  transactionBase: ProjectState | null;
}

export function createHistoryState(initial: ProjectState): HistoryState {
  return {
    past: [],
    present: initial,
    future: [],
    transactionBase: null,
  };
}

function pushHistory(state: HistoryState, nextPresent: ProjectState): HistoryState {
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
): ProjectState {
  const offset = (project.rootWindowIds.length % 6) * 28;
  const win = createWindowNode({
    label: `Window ${project.rootWindowIds.length + 1}`,
    pos: { x: 48 + offset, y: 40 + offset },
    ...overrides,
  });
  return {
    ...project,
    rootWindowIds: [...project.rootWindowIds, win.id],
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
): ProjectState {
  if (nodeType === 'Window') {
    return addWindowToProject(project);
  }
  return addWidgetToProject(project, nodeType, targetParentId);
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

function cloneSubtree(
  sourceNodes: Record<string, SceneNode>,
  nodeId: string,
  newParentId: string | null,
  acc: Record<string, SceneNode>,
  isRootClone: boolean,
): string {
  const original = sourceNodes[nodeId];
  const newId = generateNodeId(original.type.toLowerCase());

  if (original.type === 'Window') {
    const clonedChildren = original.children.map((cid) =>
      cloneSubtree(sourceNodes, cid, newId, acc, false),
    );
    const cloned: ImGuiWindowNode = {
      ...original,
      id: newId,
      label: isRootClone ? `${original.label} Copy` : original.label,
      pos: { x: original.pos.x + 24, y: original.pos.y + 24 },
      size: { ...original.size },
      flags: { ...original.flags },
      children: clonedChildren,
      cppVarName: undefined,
    };
    acc[newId] = cloned;
    return newId;
  }

  const clonedChildren = original.children.map((cid) =>
    cloneSubtree(sourceNodes, cid, newId, acc, false),
  );
  const clonedWidget: ImGuiWidgetNode = {
    ...original,
    id: newId,
    parentId: newParentId ?? original.parentId,
    label: isRootClone ? `${original.label} Copy` : original.label,
    children: clonedChildren,
    props: {
      ...original.props,
      color: original.props.color ? { ...original.props.color } : undefined,
      size: original.props.size ? { ...original.props.size } : undefined,
      uv0: original.props.uv0 ? { ...original.props.uv0 } : undefined,
      uv1: original.props.uv1 ? { ...original.props.uv1 } : undefined,
      items: original.props.items ? [...original.props.items] : undefined,
      plotValues: original.props.plotValues ? [...original.props.plotValues] : undefined,
      columns: original.props.columns ? [...original.props.columns] : undefined,
    },
    cppVarName: undefined,
  };
  acc[newId] = clonedWidget;
  return newId;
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

export type ProjectAction =
  | { type: 'SELECT_NODE'; nodeId: string | null }
  | { type: 'SET_PROJECT_NAME'; name: string }
  | { type: 'ADD_NODE'; nodeType: NodeType; targetParentId?: string | null }
  | { type: 'DELETE_NODE'; nodeId: string }
  | { type: 'DUPLICATE_NODE'; nodeId: string }
  | { type: 'MOVE_NODE'; nodeId: string; targetParentId: string; targetIndex?: number }
  | { type: 'REORDER_NODE'; nodeId: string; direction: 'up' | 'down' }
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
  | { type: 'BEGIN_TRANSACTION' }
  | { type: 'COMMIT_TRANSACTION' }
  | { type: 'UNDO' }
  | { type: 'REDO' };

function applyProjectMutation(project: ProjectState, action: ProjectAction): ProjectState {
  switch (action.type) {
    case 'SET_PROJECT_NAME':
      return { ...project, name: action.name };
    case 'ADD_NODE':
      return addNodeToProject(project, action.nodeType, action.targetParentId);
    case 'DELETE_NODE':
      return deleteNodeFromProject(project, action.nodeId);
    case 'DUPLICATE_NODE':
      return duplicateNodeInProject(project, action.nodeId);
    case 'MOVE_NODE':
      return moveNodeInProject(project, action.nodeId, action.targetParentId, action.targetIndex);
    case 'REORDER_NODE':
      return reorderSiblingNode(project, action.nodeId, action.direction);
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
    case 'SELECT_NODE':
      if (state.present.selectedId === action.nodeId) return state;
      return {
        ...state,
        present: {
          ...state.present,
          selectedId: action.nodeId && state.present.nodes[action.nodeId] ? action.nodeId : null,
        },
      };

    case 'UPDATE_VIEWPORT':
      return {
        ...state,
        present: {
          ...state.present,
          viewport: { ...state.present.viewport, ...action.patch },
        },
      };

    case 'LOAD_PROJECT':
      if (action.clearHistory) {
        return createHistoryState(action.project);
      }
      return pushHistory(state, action.project);

    case 'BEGIN_TRANSACTION':
      return {
        ...state,
        transactionBase: state.transactionBase ?? state.present,
      };

    case 'COMMIT_TRANSACTION': {
      if (!state.transactionBase) return state;
      if (state.transactionBase === state.present) {
        return { ...state, transactionBase: null };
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
      };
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
        };
      }

      return pushHistory(state, nextPresent);
    }
  }
}

export function canNodeHaveChildren(node: SceneNode): boolean {
  return isContainerType(node.type);
}

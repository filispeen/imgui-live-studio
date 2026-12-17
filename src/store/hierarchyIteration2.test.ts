import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProjectState, createWidgetNode, createWindowNode } from '../model/defaults';
import type { ProjectState } from '../model/types';
import {
  buildCollapseAllMap,
  buildHierarchyContextMenuState,
  canPasteIntoTarget,
  clampMenuPosition,
  computeBatchReorderPlan,
  computeHierarchyFilter,
  computeSubmenuPosition,
  computeTreeArrowNavigation,
  getEffectiveVisibleTreeIds,
  getValidChildPaletteItems,
} from './hierarchyNavigation';
import {
  createClipboardPayload,
  createHistoryState,
  historyReducer,
} from './projectStore';

function buildHierarchyNavFixture() {
  const base = createEmptyProjectState('Nav Fixture');
  const win1 = createWindowNode({ id: 'win_1', label: 'Inspector Window', pos: { x: 20, y: 20 } });
  const win2 = createWindowNode({ id: 'win_2', label: 'Debug Console', pos: { x: 420, y: 20 } });

  const tabBar = createWidgetNode('TabBar', 'win_1', { id: 'tb_1', label: 'MainTabs' });
  const tabGeneral = createWidgetNode('TabItem', 'tb_1', { id: 'ti_1', label: 'General' });
  const btnApply = createWidgetNode('Button', 'ti_1', { id: 'btn_apply', label: 'Apply Settings' });
  const sliderFps = createWidgetNode('SliderInt', 'ti_1', { id: 'sld_fps', label: 'Target FPS' });

  const emptyGroup = createWidgetNode('Group', 'win_1', { id: 'grp_empty', label: 'Empty Group' });
  const txtFooter = createWidgetNode('Text', 'win_1', { id: 'txt_footer', label: 'Status Ready' });

  const w2Btn = createWidgetNode('Button', 'win_2', { id: 'w2_btn', label: 'Clear Logs' });

  tabGeneral.children = [btnApply.id, sliderFps.id];
  tabBar.children = [tabGeneral.id];
  win1.children = [tabBar.id, emptyGroup.id, txtFooter.id];
  win2.children = [w2Btn.id];

  const project: ProjectState = {
    ...base,
    rootWindowIds: [win1.id, win2.id],
    selectedId: btnApply.id,
    nodes: {
      [win1.id]: win1,
      [win2.id]: win2,
      [tabBar.id]: tabBar,
      [tabGeneral.id]: tabGeneral,
      [btnApply.id]: btnApply,
      [sliderFps.id]: sliderFps,
      [emptyGroup.id]: emptyGroup,
      [txtFooter.id]: txtFooter,
      [w2Btn.id]: w2Btn,
    },
  };

  return {
    project,
    win1: win1.id,
    win2: win2.id,
    tabBar: tabBar.id,
    tabGeneral: tabGeneral.id,
    btnApply: btnApply.id,
    sliderFps: sliderFps.id,
    emptyGroup: emptyGroup.id,
    txtFooter: txtFooter.id,
    w2Btn: w2Btn.id,
  };
}

test('computeHierarchyFilter: matches by label and type, preserves ancestor chain, handles empty and unmatched queries', () => {
  const f = buildHierarchyNavFixture();

  // Empty / whitespace query -> inactive
  const empty = computeHierarchyFilter(f.project, '   ');
  assert.equal(empty.active, false);
  assert.equal(empty.matchCount, 0);
  assert.equal(empty.visibleIds.size, 0);

  // Match by label deep in Window -> TabBar -> TabItem -> Button
  const byLabel = computeHierarchyFilter(f.project, '  apply  ');
  assert.equal(byLabel.active, true);
  assert.equal(byLabel.matchCount, 1);
  assert.deepEqual(Array.from(byLabel.matchedIds), [f.btnApply]);
  assert.ok(byLabel.visibleIds.has(f.win1));
  assert.ok(byLabel.visibleIds.has(f.tabBar));
  assert.ok(byLabel.visibleIds.has(f.tabGeneral));
  assert.ok(byLabel.visibleIds.has(f.btnApply));
  assert.equal(byLabel.visibleIds.has(f.sliderFps), false);
  assert.equal(byLabel.visibleIds.has(f.win2), false);

  // Ancestors are auto-expanded, leaf itself is not
  assert.ok(byLabel.autoExpandedIds.has(f.win1));
  assert.ok(byLabel.autoExpandedIds.has(f.tabBar));
  assert.ok(byLabel.autoExpandedIds.has(f.tabGeneral));
  assert.equal(byLabel.autoExpandedIds.has(f.btnApply), false);

  // Match by widget type (case-insensitive) across multiple windows
  const byType = computeHierarchyFilter(f.project, 'BUTTON');
  assert.equal(byType.active, true);
  assert.equal(byType.matchCount, 2);
  assert.ok(byType.matchedIds.has(f.btnApply));
  assert.ok(byType.matchedIds.has(f.w2Btn));
  assert.ok(byType.visibleIds.has(f.win1));
  assert.ok(byType.visibleIds.has(f.win2));

  // No matches
  const noMatch = computeHierarchyFilter(f.project, 'nonexistent_xyz');
  assert.equal(noMatch.active, true);
  assert.equal(noMatch.matchCount, 0);
  assert.equal(noMatch.visibleIds.size, 0);
});

test('getEffectiveVisibleTreeIds: temporarily expands collapsed ancestors while filtering and preserves collapsedNodes after clearing', () => {
  const f = buildHierarchyNavFixture();
  const collapsedNodes: Record<string, boolean> = {
    [f.win1]: true,
    [f.tabBar]: true,
    [f.tabGeneral]: true,
  };
  const collapsedSnapshot = { ...collapsedNodes };

  // Without filter: win1 is collapsed, so descendants are hidden
  const inactiveFilter = computeHierarchyFilter(f.project, '');
  assert.deepEqual(
    getEffectiveVisibleTreeIds(f.project, collapsedNodes, inactiveFilter),
    [f.win1, f.win2, f.w2Btn],
  );

  // With filter matching btnApply: collapsed ancestors are temporarily expanded
  const activeFilter = computeHierarchyFilter(f.project, 'Apply');
  assert.deepEqual(
    getEffectiveVisibleTreeIds(f.project, collapsedNodes, activeFilter),
    [f.win1, f.tabBar, f.tabGeneral, f.btnApply],
  );

  // collapsedNodes object was never mutated
  assert.deepEqual(collapsedNodes, collapsedSnapshot);

  // Clearing filter restores exact prior collapsed tree
  const clearedFilter = computeHierarchyFilter(f.project, '');
  assert.deepEqual(
    getEffectiveVisibleTreeIds(f.project, collapsedNodes, clearedFilter),
    [f.win1, f.win2, f.w2Btn],
  );
});

test('buildCollapseAllMap: collapses only containers with children and skips empty containers and leaves', () => {
  const f = buildHierarchyNavFixture();
  const map = buildCollapseAllMap(f.project);

  assert.equal(map[f.win1], true);
  assert.equal(map[f.win2], true);
  assert.equal(map[f.tabBar], true);
  assert.equal(map[f.tabGeneral], true);
  assert.equal(map[f.emptyGroup], undefined);
  assert.equal(map[f.btnApply], undefined);
  assert.equal(map[f.txtFooter], undefined);
  assert.equal(Object.keys(map).length, 4);
});

test('computeTreeArrowNavigation: ArrowUp/Down, Home/End, Shift+Arrow single-window boundary, ArrowLeft/Right, and Alt+Arrow', () => {
  const f = buildHierarchyNavFixture();
  const inactiveFilter = computeHierarchyFilter(f.project, '');
  const visible = getEffectiveVisibleTreeIds(f.project, {}, inactiveFilter);
  // [win1, tabBar, tabGeneral, btnApply, sliderFps, emptyGroup, txtFooter, win2, w2Btn]

  // ArrowDown from btnApply -> sliderFps
  const down1 = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.btnApply },
    visibleIds: visible,
    selectedIds: [f.btnApply],
    anchorId: f.btnApply,
    collapsedNodes: {},
    key: 'ArrowDown',
    shiftKey: false,
    altKey: false,
  });
  assert.deepEqual(down1, {
    kind: 'select',
    selectedIds: [f.sliderFps],
    primaryId: f.sliderFps,
    anchorId: f.sliderFps,
  });

  // ArrowUp at top boundary -> noop
  const upBound = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.win1 },
    visibleIds: visible,
    selectedIds: [f.win1],
    anchorId: f.win1,
    collapsedNodes: {},
    key: 'ArrowUp',
    shiftKey: false,
    altKey: false,
  });
  assert.deepEqual(upBound, { kind: 'noop' });

  // ArrowDown at bottom boundary -> noop
  const downBound = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.w2Btn },
    visibleIds: visible,
    selectedIds: [f.w2Btn],
    anchorId: f.w2Btn,
    collapsedNodes: {},
    key: 'ArrowDown',
    shiftKey: false,
    altKey: false,
  });
  assert.deepEqual(downBound, { kind: 'noop' });

  // Home and End
  const home = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.sliderFps },
    visibleIds: visible,
    selectedIds: [f.sliderFps],
    anchorId: f.sliderFps,
    collapsedNodes: {},
    key: 'Home',
    shiftKey: false,
    altKey: false,
  });
  assert.deepEqual(home, {
    kind: 'select',
    selectedIds: [f.win1],
    primaryId: f.win1,
    anchorId: f.win1,
  });

  const end = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.win1 },
    visibleIds: visible,
    selectedIds: [f.win1],
    anchorId: f.win1,
    collapsedNodes: {},
    key: 'End',
    shiftKey: false,
    altKey: false,
  });
  assert.deepEqual(end, {
    kind: 'select',
    selectedIds: [f.w2Btn],
    primaryId: f.w2Btn,
    anchorId: f.w2Btn,
  });

  // Shift+ArrowDown extends selection, Shift+ArrowUp shrinks it
  const shiftExt1 = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.emptyGroup },
    visibleIds: visible,
    selectedIds: [f.emptyGroup],
    anchorId: f.emptyGroup,
    collapsedNodes: {},
    key: 'ArrowDown',
    shiftKey: true,
    altKey: false,
  });
  assert.deepEqual(shiftExt1, {
    kind: 'select',
    selectedIds: [f.emptyGroup, f.txtFooter],
    primaryId: f.txtFooter,
    anchorId: f.emptyGroup,
  });

  // Shift+ArrowDown crossing from txtFooter (win1) to win2 -> MUST stop (noop)
  const shiftCrossWin = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.txtFooter },
    visibleIds: visible,
    selectedIds: [f.emptyGroup, f.txtFooter],
    anchorId: f.emptyGroup,
    collapsedNodes: {},
    key: 'ArrowDown',
    shiftKey: true,
    altKey: false,
  });
  assert.deepEqual(shiftCrossWin, { kind: 'noop' });

  // Shift+ArrowUp shrinks back to [emptyGroup]
  const shiftShrink = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.txtFooter },
    visibleIds: visible,
    selectedIds: [f.emptyGroup, f.txtFooter],
    anchorId: f.emptyGroup,
    collapsedNodes: {},
    key: 'ArrowUp',
    shiftKey: true,
    altKey: false,
  });
  assert.deepEqual(shiftShrink, {
    kind: 'select',
    selectedIds: [f.emptyGroup],
    primaryId: f.emptyGroup,
    anchorId: f.emptyGroup,
  });

  // ArrowRight on collapsed container -> expand; on expanded container -> first visible child
  const expandTab = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.tabGeneral },
    visibleIds: [f.win1, f.tabBar, f.tabGeneral, f.emptyGroup, f.txtFooter, f.win2, f.w2Btn],
    selectedIds: [f.tabGeneral],
    anchorId: f.tabGeneral,
    collapsedNodes: { [f.tabGeneral]: true },
    key: 'ArrowRight',
    shiftKey: false,
    altKey: false,
  });
  assert.deepEqual(expandTab, {
    kind: 'toggleCollapse',
    nodeId: f.tabGeneral,
    collapsed: false,
  });

  const enterChild = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.tabGeneral },
    visibleIds: visible,
    selectedIds: [f.tabGeneral],
    anchorId: f.tabGeneral,
    collapsedNodes: {},
    key: 'ArrowRight',
    shiftKey: false,
    altKey: false,
  });
  assert.deepEqual(enterChild, {
    kind: 'select',
    selectedIds: [f.btnApply],
    primaryId: f.btnApply,
    anchorId: f.btnApply,
  });

  // ArrowLeft on expanded container -> collapse; on leaf -> select parent
  const collapseTab = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.tabGeneral },
    visibleIds: visible,
    selectedIds: [f.tabGeneral],
    anchorId: f.tabGeneral,
    collapsedNodes: {},
    key: 'ArrowLeft',
    shiftKey: false,
    altKey: false,
  });
  assert.deepEqual(collapseTab, {
    kind: 'toggleCollapse',
    nodeId: f.tabGeneral,
    collapsed: true,
  });

  const leafToParent = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.btnApply },
    visibleIds: visible,
    selectedIds: [f.btnApply],
    anchorId: f.btnApply,
    collapsedNodes: {},
    key: 'ArrowLeft',
    shiftKey: false,
    altKey: false,
  });
  assert.deepEqual(leafToParent, {
    kind: 'select',
    selectedIds: [f.tabGeneral],
    primaryId: f.tabGeneral,
    anchorId: f.tabGeneral,
  });

  // Alt+ArrowUp / Alt+ArrowDown
  const altDown = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.btnApply },
    visibleIds: visible,
    selectedIds: [f.btnApply],
    anchorId: f.btnApply,
    collapsedNodes: {},
    key: 'ArrowDown',
    shiftKey: false,
    altKey: true,
  });
  assert.deepEqual(altDown, { kind: 'reorder', direction: 'down' });

  // Alt+ArrowUp when already first child -> noop
  const altUpEdge = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.btnApply },
    visibleIds: visible,
    selectedIds: [f.btnApply],
    anchorId: f.btnApply,
    collapsedNodes: {},
    key: 'ArrowUp',
    shiftKey: false,
    altKey: true,
  });
  assert.deepEqual(altUpEdge, { kind: 'noop' });

  // Alt+Arrow disabled while filterActive
  const altFiltered = computeTreeArrowNavigation({
    project: { ...f.project, selectedId: f.btnApply },
    visibleIds: visible,
    selectedIds: [f.btnApply],
    anchorId: f.btnApply,
    collapsedNodes: {},
    key: 'ArrowDown',
    shiftKey: false,
    altKey: true,
    filterActive: true,
  });
  assert.deepEqual(altFiltered, { kind: 'noop' });
});

test('clampMenuPosition: clamps near right/bottom edges and guards against negative coordinates on narrow screens', () => {
  // Fits comfortably
  assert.deepEqual(clampMenuPosition(120, 140, 200, 280, 1440, 900, 8), {
    left: 120,
    top: 140,
  });

  // Overflows right and bottom edges
  assert.deepEqual(clampMenuPosition(1380, 820, 220, 300, 1440, 900, 8), {
    left: 1212,
    top: 592,
  });

  // Narrow viewport (768px) right edge
  assert.deepEqual(clampMenuPosition(720, 500, 220, 320, 768, 600, 8), {
    left: 540,
    top: 272,
  });

  // Negative input coordinates and menu larger than viewport -> never negative
  assert.deepEqual(clampMenuPosition(-40, -10, 200, 200, 180, 150, 8), {
    left: 8,
    top: 8,
  });
});

test('computeBatchReorderPlan: shifts adjacent and non-adjacent siblings in 1 Undo/Redo step and no-ops at boundaries or mixed parents', () => {
  const base = createEmptyProjectState('Batch Reorder');
  const win = createWindowNode({ id: 'w1', label: 'Win' });
  const a = createWidgetNode('Button', 'w1', { id: 'a', label: 'A' });
  const b = createWidgetNode('Button', 'w1', { id: 'b', label: 'B' });
  const c = createWidgetNode('Button', 'w1', { id: 'c', label: 'C' });
  const d = createWidgetNode('Group', 'w1', { id: 'd', label: 'D' });
  const dChild = createWidgetNode('Text', 'd', { id: 'd_child', label: 'Child' });
  const e = createWidgetNode('Button', 'w1', { id: 'e', label: 'E' });

  d.children = [dChild.id];
  win.children = [a.id, b.id, c.id, d.id, e.id];

  const project: ProjectState = {
    ...base,
    rootWindowIds: [win.id],
    selectedId: b.id,
    nodes: {
      [win.id]: win,
      [a.id]: a,
      [b.id]: b,
      [c.id]: c,
      [d.id]: d,
      [dChild.id]: dChild,
      [e.id]: e,
    },
  };

  let state = createHistoryState(project);

  // Adjacent siblings [b, c] move up -> [b, c, a, d, e] in 1 Undo step
  const planUp = computeBatchReorderPlan(state.present, [c.id, b.id], 'up');
  assert.equal(planUp.kind, 'group');
  if (planUp.kind === 'group') {
    state = historyReducer(state, {
      type: 'MOVE_NODES',
      nodeIds: planUp.nodeIds,
      targetParentId: planUp.targetParentId,
      targetIndex: planUp.targetIndex,
    });
  }
  assert.equal(state.past.length, 1);
  assert.deepEqual(state.present.nodes[win.id].children, [b.id, c.id, a.id, d.id, e.id]);

  // Now [b, c] are at top edge -> move up is noop
  assert.deepEqual(computeBatchReorderPlan(state.present, [b.id, c.id], 'up'), { kind: 'noop' });

  // Single Undo restores original order [a, b, c, d, e]
  state = historyReducer(state, { type: 'UNDO' });
  assert.deepEqual(state.present.nodes[win.id].children, [a.id, b.id, c.id, d.id, e.id]);

  // Non-adjacent siblings [b, d] move down -> [a, c, e, b, d] in 1 Undo step
  const planDown = computeBatchReorderPlan(state.present, [b.id, d.id], 'down');
  assert.equal(planDown.kind, 'group');
  if (planDown.kind === 'group') {
    state = historyReducer(state, {
      type: 'MOVE_NODES',
      nodeIds: planDown.nodeIds,
      targetParentId: planDown.targetParentId,
      targetIndex: planDown.targetIndex,
    });
  }
  assert.equal(state.past.length, 1);
  assert.deepEqual(state.present.nodes[win.id].children, [a.id, c.id, e.id, b.id, d.id]);

  // Now [b, d] are at bottom edge -> move down is noop
  assert.deepEqual(computeBatchReorderPlan(state.present, [b.id, d.id], 'down'), { kind: 'noop' });

  // Mixed parents [a, dChild] -> noop
  assert.deepEqual(computeBatchReorderPlan(state.present, [a.id, dChild.id], 'up'), {
    kind: 'noop',
  });
  assert.deepEqual(computeBatchReorderPlan(state.present, [a.id, dChild.id], 'down'), {
    kind: 'noop',
  });

  // Single Undo + Redo round-trip
  state = historyReducer(state, { type: 'UNDO' });
  assert.deepEqual(state.present.nodes[win.id].children, [a.id, b.id, c.id, d.id, e.id]);
  state = historyReducer(state, { type: 'REDO' });
  assert.deepEqual(state.present.nodes[win.id].children, [a.id, c.id, e.id, b.id, d.id]);
});

test('getValidChildPaletteItems: strictly enforces canAcceptChild for TabBar, MenuBar, Menu, Window, and leaf widgets', () => {
  const flattenTypes = (parentType: Parameters<typeof getValidChildPaletteItems>[0]) =>
    getValidChildPaletteItems(parentType).flatMap((g) => g.items.map((i) => i.type));

  // TabBar accepts TabItem (and CustomCode) — never Button or Window
  const tabBarChildren = flattenTypes('TabBar');
  assert.ok(tabBarChildren.includes('TabItem'));
  assert.equal(tabBarChildren.includes('Button'), false);
  assert.equal(tabBarChildren.includes('Window'), false);
  assert.equal(tabBarChildren.includes('Menu'), false);

  // MenuBar accepts Menu (and CustomCode) — never MenuItem or Button
  const menuBarChildren = flattenTypes('MenuBar');
  assert.ok(menuBarChildren.includes('Menu'));
  assert.equal(menuBarChildren.includes('MenuItem'), false);
  assert.equal(menuBarChildren.includes('Button'), false);

  // Menu accepts MenuItem, Menu, Separator (and CustomCode) — never Button or TabItem
  const menuChildren = flattenTypes('Menu');
  assert.ok(menuChildren.includes('MenuItem'));
  assert.ok(menuChildren.includes('Menu'));
  assert.ok(menuChildren.includes('Separator'));
  assert.equal(menuChildren.includes('Button'), false);
  assert.equal(menuChildren.includes('TabItem'), false);

  // Window never accepts Window, TabItem, Menu, MenuItem
  const winChildren = flattenTypes('Window');
  assert.equal(winChildren.includes('Window'), false);
  assert.equal(winChildren.includes('TabItem'), false);
  assert.equal(winChildren.includes('Menu'), false);
  assert.equal(winChildren.includes('MenuItem'), false);
  assert.ok(winChildren.includes('Button'));
  assert.ok(winChildren.includes('MenuBar'));

  // Leaf widget accepts nothing
  assert.deepEqual(getValidChildPaletteItems('Button'), []);
});

test('buildHierarchyContextMenuState & canPasteIntoTarget: validates single, multi, empty modes, Wrap/Unwrap, and clipboard compatibility', () => {
  const f = buildHierarchyNavFixture();
  let state = createHistoryState(f.project);
  state = historyReducer(state, { type: 'ADD_NODE', nodeType: 'MenuBar', targetParentId: f.win1 });
  const menuBarId = state.present.selectedId!;
  const menuId = state.present.nodes[menuBarId].children[0];
  const project = state.present;

  const btnClipboard = createClipboardPayload(project, [f.btnApply]);
  const tabItemClipboard = createClipboardPayload(project, [f.tabGeneral]);
  const winClipboard = createClipboardPayload(project, [f.win2]);

  // 1. Window: cannot wrap or unwrap, can add children, accepts Button paste
  const winMenu = buildHierarchyContextMenuState({
    project,
    targetNodeId: f.win1,
    selectedIds: [f.win1],
    clipboard: btnClipboard,
  });
  assert.equal(winMenu.mode, 'single');
  assert.equal(winMenu.canAddChild, true);
  assert.equal(winMenu.canWrapAny, false);
  assert.equal(winMenu.canUnwrap, false);
  assert.equal(winMenu.canPaste, true);

  // 2. MenuBar: cannot paste Button into MenuBar; TabBar accepts TabItem but rejects Button
  assert.equal(canPasteIntoTarget(project, btnClipboard, menuBarId), false);
  assert.equal(canPasteIntoTarget(project, btnClipboard, f.tabBar), false);
  assert.equal(canPasteIntoTarget(project, tabItemClipboard, f.tabBar), true);
  assert.equal(canPasteIntoTarget(project, tabItemClipboard, f.win1), false);
  assert.equal(canPasteIntoTarget(project, btnClipboard, menuId), false);
  assert.equal(canPasteIntoTarget(project, null, f.win1), false);

  // 3. Leaf widget: canWrapAny true, canUnwrap false, canAddChild false, paste Button sibling allowed
  const leafMenu = buildHierarchyContextMenuState({
    project,
    targetNodeId: f.btnApply,
    selectedIds: [f.btnApply],
    clipboard: btnClipboard,
  });
  assert.equal(leafMenu.mode, 'single');
  assert.equal(leafMenu.canAddChild, false);
  assert.equal(leafMenu.canWrapAny, true);
  assert.equal(leafMenu.canUnwrap, false);
  assert.equal(leafMenu.canPaste, true);

  // 4. Multi-select same parent [btnApply, sliderFps] -> Wrap allowed, header shows count
  const multiSameParent = buildHierarchyContextMenuState({
    project,
    targetNodeId: f.btnApply,
    selectedIds: [f.btnApply, f.sliderFps],
    clipboard: btnClipboard,
  });
  assert.equal(multiSameParent.mode, 'multi');
  assert.equal(multiSameParent.headerLabel, '2 items selected');
  assert.equal(multiSameParent.canWrapAny, true);
  assert.equal(multiSameParent.canUnwrap, false);

  // 5. Multi-select different parents [btnApply, txtFooter] -> Wrap forbidden
  const multiDiffParent = buildHierarchyContextMenuState({
    project,
    targetNodeId: f.btnApply,
    selectedIds: [f.btnApply, f.txtFooter],
    clipboard: btnClipboard,
  });
  assert.equal(multiDiffParent.mode, 'multi');
  assert.equal(multiDiffParent.canWrapAny, false);

  // 6. Empty area: paste enabled when clipboard compatible (window or widget with existing window), disabled when null
  const emptyNoClip = buildHierarchyContextMenuState({
    project,
    targetNodeId: null,
    selectedIds: [],
    clipboard: null,
  });
  assert.equal(emptyNoClip.mode, 'empty');
  assert.equal(emptyNoClip.canPaste, false);

  const emptyWithWin = buildHierarchyContextMenuState({
    project,
    targetNodeId: null,
    selectedIds: [],
    clipboard: winClipboard,
  });
  assert.equal(emptyWithWin.mode, 'empty');
  assert.equal(emptyWithWin.canPaste, true);

  // 7. Submenu flips left when right edge overflows narrow viewport (768px)
  const subFlipped = computeSubmenuPosition(
    { left: 540, right: 748, top: 200 },
    200,
    300,
    768,
    600,
    8,
    2,
  );
  assert.equal(subFlipped.flippedLeft, true);
  assert.ok(subFlipped.left >= 8);
  assert.ok(subFlipped.left + 200 <= 768 - 8);
  assert.ok(subFlipped.top >= 8);
  assert.ok(subFlipped.top + 300 <= 600 - 8);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProjectState, createWidgetNode, createWindowNode } from '../model/defaults';
import type { ImGuiWidgetNode, ImGuiWindowNode, ProjectState } from '../model/types';
import {
  addWidgetAtInProject,
  canUnwrapNode,
  canWrapNodes,
  createClipboardPayload,
  createHistoryState,
  duplicateNodesInProject,
  historyReducer,
  moveNodesInProject,
  pasteNodesIntoProject,
  reorderRootWindow,
} from './projectStore';
import {
  flattenVisibleTreeIds,
  getRootWindowId,
  normalizeTopLevelSelection,
  pruneSelectionToProject,
  resolveHoverTargets,
  resolveSelectionClick,
} from './selection';

function buildMultiWindowFixture(): {
  project: ProjectState;
  win1: string;
  win2: string;
  btnA: string;
  group1: string;
  btnB: string;
  child1: string;
  txtDeep: string;
  btnC: string;
  btnD: string;
  w2Btn: string;
} {
  const base = createEmptyProjectState('QoL Fixture');
  const win1Node = createWindowNode({ id: 'win_1', label: 'Window One', pos: { x: 20, y: 20 } });
  const win2Node = createWindowNode({ id: 'win_2', label: 'Window Two', pos: { x: 420, y: 20 } });

  const btnA = createWidgetNode('Button', 'win_1', { id: 'btn_a', label: 'Button A', cppVarName: 'btnA' });
  const group1 = createWidgetNode('Group', 'win_1', { id: 'grp_1', label: 'Group 1' });
  const btnB = createWidgetNode('Button', 'grp_1', { id: 'btn_b', label: 'Button B' });
  const child1 = createWidgetNode('Child', 'grp_1', { id: 'cld_1', label: 'Child 1' });
  const txtDeep = createWidgetNode('Text', 'cld_1', { id: 'txt_deep', label: 'Deep Text' });
  const btnC = createWidgetNode('Button', 'win_1', { id: 'btn_c', label: 'Button C' });
  const btnD = createWidgetNode('Button', 'win_1', { id: 'btn_d', label: 'Button D' });

  const w2Btn = createWidgetNode('Button', 'win_2', { id: 'w2_btn', label: 'Other Win Button' });

  child1.children = [txtDeep.id];
  group1.children = [btnB.id, child1.id];
  win1Node.children = [btnA.id, group1.id, btnC.id, btnD.id];
  win2Node.children = [w2Btn.id];

  const project: ProjectState = {
    ...base,
    rootWindowIds: [win1Node.id, win2Node.id],
    selectedId: btnA.id,
    nodes: {
      [win1Node.id]: win1Node,
      [win2Node.id]: win2Node,
      [btnA.id]: btnA,
      [group1.id]: group1,
      [btnB.id]: btnB,
      [child1.id]: child1,
      [txtDeep.id]: txtDeep,
      [btnC.id]: btnC,
      [btnD.id]: btnD,
      [w2Btn.id]: w2Btn,
    },
  };

  return {
    project,
    win1: win1Node.id,
    win2: win2Node.id,
    btnA: btnA.id,
    group1: group1.id,
    btnB: btnB.id,
    child1: child1.id,
    txtDeep: txtDeep.id,
    btnC: btnC.id,
    btnD: btnD.id,
    w2Btn: w2Btn.id,
  };
}

test('selection: Ctrl+Click toggles within same root window and resets on cross-window click', () => {
  const f = buildMultiWindowFixture();
  const visible = flattenVisibleTreeIds(f.project, {});

  // Add btnC to [btnA]
  const s1 = resolveSelectionClick({
    project: f.project,
    currentSelectedIds: [f.btnA],
    anchorId: f.btnA,
    clickedId: f.btnC,
    ctrlOrMeta: true,
    shift: false,
    visibleOrderedIds: visible,
  });
  assert.deepEqual(s1.selectedIds, [f.btnA, f.btnC]);
  assert.equal(s1.primaryId, f.btnC);

  // Toggle btnA off -> only [btnC]
  const s2 = resolveSelectionClick({
    project: f.project,
    currentSelectedIds: s1.selectedIds,
    anchorId: s1.anchorId,
    clickedId: f.btnA,
    ctrlOrMeta: true,
    shift: false,
    visibleOrderedIds: visible,
  });
  assert.deepEqual(s2.selectedIds, [f.btnC]);
  assert.equal(s2.primaryId, f.btnC);

  // Toggle last remaining item off -> empty
  const s3 = resolveSelectionClick({
    project: f.project,
    currentSelectedIds: s2.selectedIds,
    anchorId: s2.anchorId,
    clickedId: f.btnC,
    ctrlOrMeta: true,
    shift: false,
    visibleOrderedIds: visible,
  });
  assert.deepEqual(s3.selectedIds, []);
  assert.equal(s3.primaryId, null);

  // Cross-window Ctrl+Click resets selection to clicked node in win2
  const s4 = resolveSelectionClick({
    project: f.project,
    currentSelectedIds: [f.btnA, f.btnC],
    anchorId: f.btnA,
    clickedId: f.w2Btn,
    ctrlOrMeta: true,
    shift: false,
    visibleOrderedIds: visible,
  });
  assert.deepEqual(s4.selectedIds, [f.w2Btn]);
  assert.equal(s4.primaryId, f.w2Btn);
  assert.equal(s4.anchorId, f.w2Btn);
  assert.equal(getRootWindowId(f.project.nodes, f.w2Btn), f.win2);
});

test('selection: Shift+Click respects collapsedNodes and forbids cross-window range', () => {
  const f = buildMultiWindowFixture();

  // With group1 collapsed, btnB, child1, txtDeep are hidden
  const visibleCollapsed = flattenVisibleTreeIds(f.project, { [f.group1]: true });
  assert.deepEqual(visibleCollapsed, [f.win1, f.btnA, f.group1, f.btnC, f.btnD, f.win2, f.w2Btn]);

  const rangeCollapsed = resolveSelectionClick({
    project: f.project,
    currentSelectedIds: [f.btnA],
    anchorId: f.btnA,
    clickedId: f.btnC,
    ctrlOrMeta: false,
    shift: true,
    visibleOrderedIds: visibleCollapsed,
  });
  assert.deepEqual(rangeCollapsed.selectedIds, [f.btnA, f.group1, f.btnC]);
  assert.equal(rangeCollapsed.primaryId, f.btnC);
  assert.equal(rangeCollapsed.anchorId, f.btnA);

  // Cross-window Shift+Click resets to only clicked node
  const crossWindow = resolveSelectionClick({
    project: f.project,
    currentSelectedIds: [f.btnA],
    anchorId: f.btnA,
    clickedId: f.w2Btn,
    ctrlOrMeta: false,
    shift: true,
    visibleOrderedIds: visibleCollapsed,
  });
  assert.deepEqual(crossWindow.selectedIds, [f.w2Btn]);
  assert.equal(crossWindow.primaryId, f.w2Btn);
  assert.equal(crossWindow.anchorId, f.w2Btn);
});

test('selection: normalizeTopLevelSelection filters descendants of selected ancestors', () => {
  const f = buildMultiWindowFixture();
  const normalized = normalizeTopLevelSelection(f.project.nodes, [
    f.btnA,
    f.group1,
    f.btnB,
    f.child1,
    f.txtDeep,
    f.btnC,
    'non_existent',
    f.btnA,
  ]);
  assert.deepEqual(normalized, [f.btnA, f.group1, f.btnC]);
});

test('MOVE_NODES: reorders within same parent with index adjustment, moves across containers, and rejects invalid/cyclic drops', () => {
  const f = buildMultiWindowFixture();

  // Move [btnA, btnC] to after btnD (pre-removal index 4) -> [group1, btnD, btnA, btnC]
  const movedDown = moveNodesInProject(f.project, [f.btnC, f.btnA], f.win1, 4);
  assert.deepEqual(movedDown.nodes[f.win1].children, [f.group1, f.btnD, f.btnA, f.btnC]);

  // Move [btnC, btnD] before btnA (index 0) -> [btnC, btnD, btnA, group1]
  const movedUp = moveNodesInProject(f.project, [f.btnC, f.btnD], f.win1, 0);
  assert.deepEqual(movedUp.nodes[f.win1].children, [f.btnC, f.btnD, f.btnA, f.group1]);

  // Move [btnA, btnC] into group1 at index 1
  const movedInto = moveNodesInProject(f.project, [f.btnA, f.btnC], f.group1, 1);
  assert.deepEqual(movedInto.nodes[f.win1].children, [f.group1, f.btnD]);
  assert.deepEqual(movedInto.nodes[f.group1].children, [f.btnB, f.btnA, f.btnC, f.child1]);
  assert.equal((movedInto.nodes[f.btnA] as ImGuiWidgetNode).parentId, f.group1);
  assert.equal((movedInto.nodes[f.btnC] as ImGuiWidgetNode).parentId, f.group1);

  // Reject cyclic move (group1 into its descendant child1)
  const cyclic = moveNodesInProject(f.project, [f.group1, f.btnA], f.child1, 0);
  assert.equal(cyclic, f.project);

  // Reject invalid ImGui parent-child pairing (Button into MenuBar, TabItem outside TabBar)
  let st = createHistoryState(f.project);
  st = historyReducer(st, { type: 'ADD_NODE', nodeType: 'MenuBar', targetParentId: f.win1 });
  const menuBarId = st.present.selectedId!;
  st = historyReducer(st, { type: 'ADD_NODE', nodeType: 'TabBar', targetParentId: f.win1 });
  const tabBarId = st.present.selectedId!;
  const tabItemId = st.present.nodes[tabBarId].children[0];

  assert.equal(moveNodesInProject(st.present, [f.btnA], menuBarId, 0), st.present);
  assert.equal(moveNodesInProject(st.present, [tabItemId], f.group1, 0), st.present);
  // Reject moving a Window inside a container
  assert.equal(moveNodesInProject(st.present, [f.win2], f.group1, 0), st.present);
});

test('REORDER_ROOT_WINDOW and ADD_WIDGET_AT: exact positioning and strict validation', () => {
  const f = buildMultiWindowFixture();
  const reordered = reorderRootWindow(f.project, f.win1, 2);
  assert.deepEqual(reordered.rootWindowIds, [f.win2, f.win1]);
  // No-op when index doesn't change position
  assert.equal(reorderRootWindow(f.project, f.win1, 0), f.project);
  assert.equal(reorderRootWindow(f.project, f.win1, 1), f.project);

  // ADD_WIDGET_AT inserts at exact index
  const added = addWidgetAtInProject(f.project, 'Checkbox', f.win1, 1);
  const newId = added.selectedId!;
  assert.equal(added.nodes[f.win1].children[1], newId);
  assert.equal(added.nodes[newId].type, 'Checkbox');

  // Strict rejection if parent doesn't accept widgetType
  assert.equal(addWidgetAtInProject(f.project, 'TabItem', f.win1, 0), f.project);
  assert.equal(addWidgetAtInProject(f.project, 'Button', f.btnA, 0), f.project);
});

test('batch mutations (DELETE_NODES, DUPLICATE_NODES, SET_NODES_VISIBLE, UPDATE_NODES_WIDGET_PROPS) are atomic in history', () => {
  const f = buildMultiWindowFixture();
  let state = createHistoryState(f.project);

  // SET_NODES_VISIBLE -> 1 undo step
  state = historyReducer(state, {
    type: 'SET_NODES_VISIBLE',
    nodeIds: [f.btnA, f.btnC],
    visible: false,
  });
  assert.equal(state.past.length, 1);
  assert.equal(state.present.nodes[f.btnA].visible, false);
  assert.equal(state.present.nodes[f.btnC].visible, false);

  // UPDATE_NODES_WIDGET_PROPS -> 1 undo step
  state = historyReducer(state, {
    type: 'UPDATE_NODES_WIDGET_PROPS',
    nodeIds: [f.btnA, f.btnC],
    patch: { disabled: true, fullWidth: true },
  });
  assert.equal(state.past.length, 2);
  assert.equal((state.present.nodes[f.btnA] as ImGuiWidgetNode).props.disabled, true);
  assert.equal((state.present.nodes[f.btnC] as ImGuiWidgetNode).props.fullWidth, true);

  // DUPLICATE_NODES -> returns fresh IDs, inserts after last selected sibling, 1 undo step
  const dupRes = duplicateNodesInProject(state.present, [f.btnA, f.group1, f.btnB]);
  // btnB is descendant of group1 so only btnA and group1 are duplicated at top-level
  assert.equal(dupRes.duplicatedIds.length, 2);
  state = historyReducer(state, {
    type: 'DUPLICATE_NODES',
    nodeIds: [f.btnA, f.btnC],
  });
  assert.equal(state.past.length, 3);
  assert.equal(state.lastBatchCreatedIds?.length, 2);
  const [dupA, dupC] = state.lastBatchCreatedIds!;
  assert.equal(state.present.nodes[dupA].cppVarName, undefined);
  assert.equal(state.present.nodes[f.win1].children.indexOf(dupA), 3);
  assert.equal(state.present.nodes[f.win1].children.indexOf(dupC), 4);

  // Single UNDO rolls back DUPLICATE_NODES cleanly
  state = historyReducer(state, { type: 'UNDO' });
  assert.equal(state.present.nodes[dupA], undefined);
  assert.equal(state.present.nodes[dupC], undefined);

  // DELETE_NODES removes parent+descendants cleanly in 1 step
  state = historyReducer(state, {
    type: 'DELETE_NODES',
    nodeIds: [f.group1, f.txtDeep, f.btnC],
  });
  assert.equal(state.past.length, 3);
  assert.equal(state.present.nodes[f.group1], undefined);
  assert.equal(state.present.nodes[f.btnB], undefined);
  assert.equal(state.present.nodes[f.txtDeep], undefined);
  assert.equal(state.present.nodes[f.btnC], undefined);
  assert.deepEqual(state.present.nodes[f.win1].children, [f.btnA, f.btnD]);

  // Single UNDO restores all deleted subtrees
  state = historyReducer(state, { type: 'UNDO' });
  assert.ok(state.present.nodes[f.group1]);
  assert.ok(state.present.nodes[f.txtDeep]);
  assert.deepEqual(state.present.nodes[f.win1].children, [f.btnA, f.group1, f.btnC, f.btnD]);
});

test('WRAP_NODES and UNWRAP_NODE: handles non-adjacent siblings, rejects mixed parents and illegal unwraps', () => {
  const f = buildMultiWindowFixture();

  // Different parents (btnA in win1, btnB in group1) -> forbidden
  assert.equal(canWrapNodes(f.project, [f.btnA, f.btnB], 'Group'), false);

  // Non-adjacent siblings [btnA, btnC] in win1 -> allowed
  assert.equal(canWrapNodes(f.project, [f.btnA, f.btnC], 'CollapsingHeader'), true);

  let state = createHistoryState(f.project);
  state = historyReducer(state, {
    type: 'WRAP_NODES',
    nodeIds: [f.btnC, f.btnA], // intentionally reversed input order
    containerType: 'Group',
  });
  assert.equal(state.past.length, 1);
  const wrapperId = state.present.selectedId!;
  const wrapper = state.present.nodes[wrapperId] as ImGuiWidgetNode;
  assert.equal(wrapper.type, 'Group');
  // Preserves original relative order [btnA, btnC] and inserts at first selected index (0)
  assert.deepEqual(wrapper.children, [f.btnA, f.btnC]);
  assert.deepEqual(state.present.nodes[f.win1].children, [wrapperId, f.group1, f.btnD]);
  assert.equal((state.present.nodes[f.btnA] as ImGuiWidgetNode).parentId, wrapperId);
  assert.equal((state.present.nodes[f.btnC] as ImGuiWidgetNode).parentId, wrapperId);

  // Unwrap happy path
  assert.equal(canUnwrapNode(state.present, wrapperId), true);
  assert.equal(canUnwrapNode(state.present, f.win1), false); // Window cannot be unwrapped
  state = historyReducer(state, { type: 'UNWRAP_NODE', nodeId: wrapperId });
  assert.equal(state.past.length, 2);
  assert.equal(state.present.nodes[wrapperId], undefined);
  assert.deepEqual(state.present.nodes[f.win1].children, [f.btnA, f.btnC, f.group1, f.btnD]);
  assert.equal((state.present.nodes[f.btnA] as ImGuiWidgetNode).parentId, f.win1);

  // Undo unwrap restores wrapper in 1 step
  state = historyReducer(state, { type: 'UNDO' });
  assert.ok(state.present.nodes[wrapperId]);

  // Reject unwrapping a TabBar into Window because Window cannot accept TabItem children
  state = historyReducer(state, { type: 'ADD_NODE', nodeType: 'TabBar', targetParentId: f.win1 });
  const tabBarId = state.present.selectedId!;
  assert.equal(canUnwrapNode(state.present, tabBarId), false);
  const beforeUnwrap = state.present;
  state = historyReducer(state, { type: 'UNWRAP_NODE', nodeId: tabBarId });
  assert.equal(state.present, beforeUnwrap);
});

test('PASTE_NODES: copies/pastes widgets and root windows with fresh IDs, cleared cppVarName, +24/+24 offset, and atomic Undo', () => {
  const f = buildMultiWindowFixture();
  let state = createHistoryState(f.project);

  // Copy [btnA, group1, btnB] -> normalized to [btnA, group1]
  const widgetPayload = createClipboardPayload(state.present, [f.btnA, f.group1, f.btnB]);
  assert.ok(widgetPayload);
  assert.deepEqual(widgetPayload.rootIds, [f.btnA, f.group1]);
  assert.equal(widgetPayload.isRootWindowPayload, false);

  // Paste into win2 (selectedId = win2)
  state = historyReducer(state, { type: 'SELECT_NODE', nodeId: f.win2 });
  assert.equal(state.past.length, 0); // SELECT_NODE does not push history!

  state = historyReducer(state, { type: 'PASTE_NODES', payload: widgetPayload });
  assert.equal(state.past.length, 1);
  assert.equal(state.lastBatchCreatedIds?.length, 2);
  const [pastedBtnId, pastedGroupId] = state.lastBatchCreatedIds!;
  assert.notEqual(pastedBtnId, f.btnA);
  assert.notEqual(pastedGroupId, f.group1);
  assert.equal(state.present.nodes[pastedBtnId].cppVarName, undefined);
  assert.equal((state.present.nodes[pastedGroupId] as ImGuiWidgetNode).parentId, f.win2);
  assert.equal(state.present.nodes[pastedGroupId].children.length, 2);

  // Copy and paste root Window -> offsets pos by +24/+24
  const winPayload = createClipboardPayload(state.present, [f.win1]);
  assert.ok(winPayload);
  assert.equal(winPayload.isRootWindowPayload, true);

  state = historyReducer(state, { type: 'PASTE_NODES', payload: winPayload });
  assert.equal(state.past.length, 2);
  const pastedWinId = state.lastBatchCreatedIds![0];
  const pastedWin = state.present.nodes[pastedWinId] as ImGuiWindowNode;
  assert.equal(pastedWin.type, 'Window');
  assert.equal(pastedWin.pos.x, 44);
  assert.equal(pastedWin.pos.y, 44);
  assert.ok(state.present.rootWindowIds.includes(pastedWinId));

  // Single UNDO removes pasted window
  state = historyReducer(state, { type: 'UNDO' });
  assert.equal(state.present.nodes[pastedWinId], undefined);

  // Explicit incompatible target rejects paste as no-op
  const directInvalid = pasteNodesIntoProject(state.present, widgetPayload, f.btnA);
  assert.equal(directInvalid.pastedIds.length, 0);
  assert.equal(directInvalid.project, state.present);
});

test('pruneSelectionToProject reconciles multi-selection after delete, undo, wrap, and project replacement', () => {
  const f = buildMultiWindowFixture();
  let state = createHistoryState(f.project);

  // Multi-select [btnA, btnC], primary = btnC
  state = historyReducer(state, { type: 'SELECT_NODE', nodeId: f.btnC });
  let sel = pruneSelectionToProject(state.present, [f.btnA, f.btnC], f.btnA);
  assert.deepEqual(sel.selectedIds, [f.btnA, f.btnC]);
  assert.equal(sel.primaryId, f.btnC);

  // Delete [btnA, btnC] -> project.selectedId falls back to win1
  state = historyReducer(state, { type: 'DELETE_NODES', nodeIds: [f.btnA, f.btnC] });
  sel = pruneSelectionToProject(state.present, sel.selectedIds, sel.anchorId);
  assert.deepEqual(sel.selectedIds, [f.win1]);
  assert.equal(sel.primaryId, f.win1);

  // Undo restores btnC as project.selectedId
  state = historyReducer(state, { type: 'UNDO' });
  sel = pruneSelectionToProject(state.present, sel.selectedIds, sel.anchorId);
  assert.deepEqual(sel.selectedIds, [f.btnC]);
  assert.equal(sel.primaryId, f.btnC);

  // IMPORT_CPP_REPLACE swaps project completely
  const freshProject = createEmptyProjectState('Imported');
  state = historyReducer(state, { type: 'IMPORT_CPP_REPLACE', project: freshProject });
  sel = pruneSelectionToProject(state.present, [f.btnA, f.btnC], f.btnA);
  assert.deepEqual(sel.selectedIds, [freshProject.selectedId!]);
  assert.equal(sel.primaryId, freshProject.selectedId);
});

test('Cut + Paste flow across containers and windows preserves subtrees and atomic undo', () => {
  const f = buildMultiWindowFixture();
  let state = createHistoryState(f.project);

  // Cut [btnA, group1] (with nested btnB, child1, txtDeep) from win1
  const cutPayload = createClipboardPayload(state.present, [f.btnA, f.group1, f.txtDeep]);
  assert.ok(cutPayload);
  assert.deepEqual(cutPayload.rootIds, [f.btnA, f.group1]);

  state = historyReducer(state, { type: 'DELETE_NODES', nodeIds: [f.btnA, f.group1, f.txtDeep] });
  assert.equal(state.past.length, 1);
  assert.equal(state.present.nodes[f.btnA], undefined);
  assert.equal(state.present.nodes[f.group1], undefined);
  assert.equal(state.present.nodes[f.txtDeep], undefined);

  // Select a leaf widget (w2Btn) in win2 and paste -> inserts right after w2Btn in win2
  state = historyReducer(state, { type: 'SELECT_NODE', nodeId: f.w2Btn });
  state = historyReducer(state, { type: 'PASTE_NODES', payload: cutPayload });
  assert.equal(state.past.length, 2);
  assert.equal(state.lastBatchCreatedIds?.length, 2);
  const [newBtnA, newGroup1] = state.lastBatchCreatedIds!;
  assert.deepEqual(state.present.nodes[f.win2].children, [f.w2Btn, newBtnA, newGroup1]);

  // Verify nested subtree inside newGroup1 was cloned with fresh IDs and valid parentId links
  const clonedGroup = state.present.nodes[newGroup1] as ImGuiWidgetNode;
  assert.equal(clonedGroup.parentId, f.win2);
  assert.equal(clonedGroup.children.length, 2);
  const clonedChild = state.present.nodes[clonedGroup.children[1]] as ImGuiWidgetNode;
  assert.equal(clonedChild.parentId, newGroup1);
  assert.equal(clonedChild.children.length, 1);
  const clonedDeepTxt = state.present.nodes[clonedChild.children[0]] as ImGuiWidgetNode;
  assert.equal(clonedDeepTxt.parentId, clonedChild.id);
  assert.equal(clonedDeepTxt.label, 'Deep Text');

  // Paste when selectedId is null falls back to first root window (win1)
  state = historyReducer(state, { type: 'SELECT_NODE', nodeId: null });
  state = historyReducer(state, { type: 'PASTE_NODES', payload: cutPayload });
  assert.equal(state.past.length, 3);
  assert.equal(state.lastBatchCreatedIds?.length, 2);
  const [fallbackBtnA, fallbackGroup1] = state.lastBatchCreatedIds!;
  assert.equal((state.present.nodes[fallbackBtnA] as ImGuiWidgetNode).parentId, f.win1);
  assert.equal((state.present.nodes[fallbackGroup1] as ImGuiWidgetNode).parentId, f.win1);

  // Undo twice returns cleanly to the post-cut state without pasted copies
  state = historyReducer(state, { type: 'UNDO' });
  state = historyReducer(state, { type: 'UNDO' });
  assert.equal(state.present.nodes[newBtnA], undefined);
  assert.equal(state.present.nodes[fallbackBtnA], undefined);
  assert.deepEqual(state.present.nodes[f.win2].children, [f.w2Btn]);
});

test('resolveHoverTargets: resolves direct parent only and handles null, missing, root Window, root PopupModal, and nested containers', () => {
  const f = buildMultiWindowFixture();

  // null -> both null
  assert.deepEqual(resolveHoverTargets(f.project.nodes, null), {
    hoveredId: null,
    parentId: null,
  });

  // missing / deleted ID -> both null
  assert.deepEqual(resolveHoverTargets(f.project.nodes, 'deleted_node_id'), {
    hoveredId: null,
    parentId: null,
  });

  // root Window -> hoveredId set, parentId is null
  assert.deepEqual(resolveHoverTargets(f.project.nodes, f.win1), {
    hoveredId: f.win1,
    parentId: null,
  });

  // direct widget inside Window -> parentId is window.id
  assert.deepEqual(resolveHoverTargets(f.project.nodes, f.btnA), {
    hoveredId: f.btnA,
    parentId: f.win1,
  });

  // widget inside Group -> parentId is group.id (not root window)
  assert.deepEqual(resolveHoverTargets(f.project.nodes, f.btnB), {
    hoveredId: f.btnB,
    parentId: f.group1,
  });

  // deeply nested widget inside Child inside Group -> parentId is child.id (immediate parent only)
  assert.deepEqual(resolveHoverTargets(f.project.nodes, f.txtDeep), {
    hoveredId: f.txtDeep,
    parentId: f.child1,
  });

  // TabItem inside TabBar and widget inside TabItem + root PopupModal
  let state = createHistoryState(f.project);
  state = historyReducer(state, { type: 'ADD_NODE', nodeType: 'TabBar', targetParentId: f.win1 });
  const tabBarId = state.present.selectedId!;
  const tabItemId = state.present.nodes[tabBarId].children[0];
  state = historyReducer(state, { type: 'ADD_NODE', nodeType: 'Text', targetParentId: tabItemId });
  const tabTextId = state.present.selectedId!;
  state = historyReducer(state, { type: 'ADD_NODE', nodeType: 'PopupModal', targetParentId: null });
  const rootPopupId = state.present.selectedId!;

  assert.deepEqual(resolveHoverTargets(state.present.nodes, tabTextId), {
    hoveredId: tabTextId,
    parentId: tabItemId,
  });
  assert.deepEqual(resolveHoverTargets(state.present.nodes, tabItemId), {
    hoveredId: tabItemId,
    parentId: tabBarId,
  });
  assert.deepEqual(resolveHoverTargets(state.present.nodes, rootPopupId), {
    hoveredId: rootPopupId,
    parentId: null,
  });

  // Deleting a hovered node immediately resolves to null/null
  state = historyReducer(state, { type: 'DELETE_NODE', nodeId: tabTextId });
  assert.deepEqual(resolveHoverTargets(state.present.nodes, tabTextId), {
    hoveredId: null,
    parentId: null,
  });
});



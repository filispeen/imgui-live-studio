import test from 'node:test';
import assert from 'node:assert/strict';
import { canAcceptChild, createEmptyProjectState } from './defaults';
import { parseAndValidateProjectJson, validateProjectState } from './validation';
import {
  addWidgetToProject,
  addWindowToProject,
  createHistoryState,
  deleteNodeFromProject,
  duplicateNodeInProject,
  historyReducer,
  MAX_HISTORY_STEPS,
  moveNodeInProject,
} from '../store/projectStore';

test('nesting rules enforce Dear ImGui hierarchy invariants', () => {
  assert.equal(canAcceptChild('Window', 'Button'), true);
  assert.equal(canAcceptChild('Window', 'CollapsingHeader'), true);
  assert.equal(canAcceptChild('Window', 'Window'), false);
  assert.equal(canAcceptChild('Button', 'Text'), false);
  assert.equal(canAcceptChild('Window', 'TabItem'), false);
  assert.equal(canAcceptChild('TabBar', 'TabItem'), true);
  assert.equal(canAcceptChild('TabBar', 'Button'), false);
  assert.equal(canAcceptChild('TabItem', 'SliderFloat'), true);
});

test('tree CRUD: add, nest, forbid invalid move/cycle, duplicate with fresh IDs, delete safely', () => {
  let project = createEmptyProjectState('Test Scene');
  const winId = project.rootWindowIds[0];

  // Add a CollapsingHeader to the Window
  project = addWidgetToProject(project, 'CollapsingHeader', winId);
  const headerId = project.selectedId!;
  assert.equal(project.nodes[headerId].type, 'CollapsingHeader');

  // Add a Group inside CollapsingHeader
  project = addWidgetToProject(project, 'Group', headerId);
  const groupId = project.selectedId!;
  assert.equal(project.nodes[groupId].type, 'Group');

  // Attempt to move CollapsingHeader into its own descendant Group -> must be no-op
  const afterIllegalMove = moveNodeInProject(project, headerId, groupId);
  assert.equal(afterIllegalMove, project);

  // Add Button inside Group, then attempt to move Group into Button -> must be no-op
  project = addWidgetToProject(project, 'Button', groupId);
  const buttonId = project.selectedId!;
  assert.equal(moveNodeInProject(project, groupId, buttonId), project);

  // Duplicate CollapsingHeader -> subtree gets brand-new IDs
  const duplicated = duplicateNodeInProject(project, headerId);
  const dupHeaderId = duplicated.selectedId!;
  assert.notEqual(dupHeaderId, headerId);
  const dupHeader = duplicated.nodes[dupHeaderId];
  assert.equal(dupHeader.type, 'CollapsingHeader');
  assert.equal(dupHeader.children.length, 1);
  assert.notEqual(dupHeader.children[0], groupId);

  // Delete selected node -> selection falls back to parent without dangling ID
  const afterDelete = deleteNodeFromProject(duplicated, dupHeaderId);
  assert.equal(afterDelete.nodes[dupHeaderId], undefined);
  assert.equal(afterDelete.selectedId, winId);
  assert.ok(afterDelete.nodes[afterDelete.selectedId!]);
});

test('Undo/Redo history tracks changes, clears redo on new branch, supports transactions and enforces limit', () => {
  let state = createHistoryState(createEmptyProjectState('Undo Test'));
  const winId = state.present.rootWindowIds[0];

  state = historyReducer(state, { type: 'ADD_NODE', nodeType: 'Button', targetParentId: winId });
  const btnId = state.present.selectedId!;
  assert.equal(state.past.length, 1);

  state = historyReducer(state, { type: 'ADD_NODE', nodeType: 'Checkbox', targetParentId: winId });
  const chkId = state.present.selectedId!;
  assert.equal(state.past.length, 2);

  // Undo Checkbox
  state = historyReducer(state, { type: 'UNDO' });
  assert.equal(state.present.nodes[chkId], undefined);
  assert.ok(state.present.nodes[btnId]);
  assert.equal(state.future.length, 1);

  // Redo Checkbox
  state = historyReducer(state, { type: 'REDO' });
  assert.ok(state.present.nodes[chkId]);
  assert.equal(state.future.length, 0);

  // Undo then branch with SliderFloat -> clears redo stack
  state = historyReducer(state, { type: 'UNDO' });
  state = historyReducer(state, { type: 'ADD_NODE', nodeType: 'SliderFloat', targetParentId: winId });
  assert.equal(state.future.length, 0);

  // Transactional updates (e.g., slider drag) collapse into 1 history step on commit
  const pastBeforeDrag = state.past.length;
  state = historyReducer(state, { type: 'BEGIN_TRANSACTION' });
  for (let i = 1; i <= 10; i++) {
    state = historyReducer(state, {
      type: 'UPDATE_WINDOW',
      nodeId: winId,
      patch: { pos: { x: 50 + i * 5, y: 40 } },
      transient: true,
    });
  }
  assert.equal(state.past.length, pastBeforeDrag);
  state = historyReducer(state, { type: 'COMMIT_TRANSACTION' });
  assert.equal(state.past.length, pastBeforeDrag + 1);

  // History cap test
  let capped = createHistoryState(createEmptyProjectState('Cap Test'));
  for (let i = 0; i < MAX_HISTORY_STEPS + 20; i++) {
    capped = historyReducer(capped, { type: 'SET_PROJECT_NAME', name: `Step ${i}` });
  }
  assert.equal(capped.past.length, MAX_HISTORY_STEPS);
});

test('JSON validator accepts valid project and rejects broken JSON, wrong version, cycles, and NaN/out-of-range colors', () => {
  const validProject = addWindowToProject(createEmptyProjectState('Valid'));
  const roundTrip = parseAndValidateProjectJson(JSON.stringify(validProject));
  assert.equal(roundTrip.ok, true);

  // Malformed JSON
  const broken = parseAndValidateProjectJson('{ not valid json');
  assert.equal(broken.ok, false);

  // Wrong schemaVersion
  const wrongVersion = validateProjectState({ ...validProject, schemaVersion: 99 });
  assert.equal(wrongVersion.ok, false);

  // Cycle in children
  const winId = validProject.rootWindowIds[0];
  const withGroup = addWidgetToProject(validProject, 'Group', winId);
  const groupId = withGroup.selectedId!;
  const cyclic = {
    ...withGroup,
    nodes: {
      ...withGroup.nodes,
      [groupId]: {
        ...withGroup.nodes[groupId],
        children: [groupId],
      },
    },
  };
  const cyclicRes = validateProjectState(cyclic);
  assert.equal(cyclicRes.ok, false);

  // Invalid color channel (out of [0, 1] / NaN)
  const badColor = {
    ...validProject,
    style: {
      ...validProject.style,
      colors: {
        ...validProject.style.colors,
        Text: { r: Number.NaN, g: 2.5, b: -1, a: 1 },
      },
    },
  };
  const badColorRes = validateProjectState(badColor);
  assert.equal(badColorRes.ok, false);
});

test('nesting rules for MenuBar, Menu, MenuItem, PopupModal, Image, and CustomCode', () => {
  // MenuBar only inside Window, Child, PopupModal
  assert.equal(canAcceptChild('Window', 'MenuBar'), true);
  assert.equal(canAcceptChild('Child', 'MenuBar'), true);
  assert.equal(canAcceptChild('PopupModal', 'MenuBar'), true);
  assert.equal(canAcceptChild('Group', 'MenuBar'), false);
  assert.equal(canAcceptChild('CollapsingHeader', 'MenuBar'), false);
  assert.equal(canAcceptChild('MenuBar', 'MenuBar'), false);

  // Menu only inside MenuBar or Menu (submenu)
  assert.equal(canAcceptChild('MenuBar', 'Menu'), true);
  assert.equal(canAcceptChild('Menu', 'Menu'), true);
  assert.equal(canAcceptChild('Window', 'Menu'), false);
  assert.equal(canAcceptChild('Group', 'Menu'), false);

  // MenuItem only inside Menu
  assert.equal(canAcceptChild('Menu', 'MenuItem'), true);
  assert.equal(canAcceptChild('Menu', 'Separator'), true);
  assert.equal(canAcceptChild('MenuBar', 'MenuItem'), false);
  assert.equal(canAcceptChild('Window', 'MenuItem'), false);
  assert.equal(canAcceptChild('Menu', 'Button'), false);

  // PopupModal inside Window only (or at root level)
  assert.equal(canAcceptChild('Window', 'PopupModal'), true);
  assert.equal(canAcceptChild('Child', 'PopupModal'), false);
  assert.equal(canAcceptChild('Group', 'PopupModal'), false);
  assert.equal(canAcceptChild('PopupModal', 'PopupModal'), false);
  assert.equal(canAcceptChild('PopupModal', 'Button'), true);
  assert.equal(canAcceptChild('PopupModal', 'Image'), true);

  // CustomCode allowed in ANY container, rejected in leaf widgets
  assert.equal(canAcceptChild('Window', 'CustomCode'), true);
  assert.equal(canAcceptChild('MenuBar', 'CustomCode'), true);
  assert.equal(canAcceptChild('Menu', 'CustomCode'), true);
  assert.equal(canAcceptChild('TabBar', 'CustomCode'), true);
  assert.equal(canAcceptChild('PopupModal', 'CustomCode'), true);
  assert.equal(canAcceptChild('Table', 'CustomCode'), true);
  assert.equal(canAcceptChild('Button', 'CustomCode'), false);
  assert.equal(canAcceptChild('MenuItem', 'CustomCode'), false);
});

test('root-level PopupModal CRUD, validation, and legacy schema v1 JSON backward compatibility', () => {
  // Root-level PopupModal creation, child insertion, validation, duplication, deletion
  let project = createEmptyProjectState('Modal Test');
  project = addWidgetToProject(project, 'PopupModal', null);
  const modalId = project.selectedId!;
  assert.equal(project.rootWindowIds.includes(modalId), true);
  const modalNode = project.nodes[modalId];
  assert.equal(modalNode.type, 'PopupModal');
  assert.equal('parentId' in modalNode ? modalNode.parentId : null, '');

  // Add MenuBar and Image inside root PopupModal
  project = addWidgetToProject(project, 'MenuBar', modalId);
  const menuBarId = project.selectedId!;
  assert.equal(project.nodes[menuBarId].type, 'MenuBar');

  project = addWidgetToProject(project, 'Image', modalId);
  const imgId = project.selectedId!;
  assert.equal(project.nodes[imgId].type, 'Image');

  const validated = parseAndValidateProjectJson(JSON.stringify(project));
  assert.equal(validated.ok, true);

  // Reject non-root types inside rootWindowIds
  const badRoot = {
    ...project,
    rootWindowIds: [...project.rootWindowIds, imgId],
  };
  assert.equal(validateProjectState(badRoot).ok, false);

  // Duplicate and delete root PopupModal safely
  const duplicated = duplicateNodeInProject(project, modalId);
  const dupModalId = duplicated.selectedId!;
  assert.notEqual(dupModalId, modalId);
  assert.equal(duplicated.rootWindowIds.includes(dupModalId), true);
  const afterDel = deleteNodeFromProject(duplicated, dupModalId);
  assert.equal(afterDel.nodes[dupModalId], undefined);
  assert.equal(afterDel.rootWindowIds.includes(dupModalId), false);

  // Backward compatibility: legacy schema v1 JSON created before Stage 1 (no new fields)
  const base = createEmptyProjectState('Legacy V1 Project');
  const legacyJson = JSON.stringify({
    schemaVersion: 1,
    name: 'Legacy V1 Project',
    rootWindowIds: ['win_legacy'],
    selectedId: 'win_legacy',
    nodes: {
      win_legacy: {
        id: 'win_legacy',
        type: 'Window',
        label: 'Old Window',
        visible: true,
        pos: { x: 20, y: 30 },
        size: { x: 320, y: 240 },
        collapsed: false,
        flags: {
          noTitleBar: false,
          noResize: false,
          noMove: false,
          noCollapse: false,
          noBackground: false,
          menuBar: true,
        },
        children: ['btn_legacy'],
      },
      btn_legacy: {
        id: 'btn_legacy',
        type: 'Button',
        parentId: 'win_legacy',
        label: 'Legacy Action',
        visible: true,
        children: [],
        props: { size: { x: 0, y: 0 }, fullWidth: false },
      },
    },
    style: base.style,
    viewport: base.viewport,
  });
  const legacyResult = parseAndValidateProjectJson(legacyJson);
  assert.equal(legacyResult.ok, true);
  if (legacyResult.ok) {
    assert.equal(legacyResult.project.name, 'Legacy V1 Project');
    assert.equal(legacyResult.project.rootWindowIds[0], 'win_legacy');
  }
});

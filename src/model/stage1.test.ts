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

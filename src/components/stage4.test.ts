import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CPP_OPTIONS, generateCppCode } from '../codegen/cppGenerator';
import { DEFAULT_CODE_OPTIONS, generateCode } from '../codegen';
import { importImGuiCpp } from '../importer';
import { buildImGuiCssVars } from '../renderer/imguiStyleVars';
import { createHistoryState, historyReducer } from '../store/projectStore';
import { buildGameSettingsTemplate } from '../templates/presets';

test('end-to-end integration: load template -> add SliderFloat -> edit label & max -> verify C++ -> Undo rolls back', () => {
  let state = createHistoryState(buildGameSettingsTemplate());
  const winId = state.present.rootWindowIds[0];

  // Add SliderFloat to the root window
  state = historyReducer(state, { type: 'ADD_NODE', nodeType: 'SliderFloat', targetParentId: winId });
  const sliderId = state.present.selectedId!;
  assert.equal(state.present.nodes[sliderId].type, 'SliderFloat');

  // Update label and max
  state = historyReducer(state, {
    type: 'UPDATE_NODE_META',
    nodeId: sliderId,
    patch: { label: 'Shadow Distance' },
  });
  state = historyReducer(state, {
    type: 'UPDATE_WIDGET_PROPS',
    nodeId: sliderId,
    patch: { max: 500.0, value: 125.0 },
  });

  const codeAfterEdit = generateCppCode(state.present, DEFAULT_CPP_OPTIONS);
  assert.ok(codeAfterEdit.includes('ImGui::SliderFloat("Shadow Distance"'));
  assert.ok(codeAfterEdit.includes('500.0f'));
  assert.ok(codeAfterEdit.includes('125.0f'));

  // Undo max/value edit -> Undo label edit -> Undo add SliderFloat
  state = historyReducer(state, { type: 'UNDO' });
  state = historyReducer(state, { type: 'UNDO' });
  state = historyReducer(state, { type: 'UNDO' });

  assert.equal(state.present.nodes[sliderId], undefined);
  const codeAfterUndo = generateCppCode(state.present, DEFAULT_CPP_OPTIONS);
  assert.equal(codeAfterUndo.includes('Shadow Distance'), false);
});

test('style preset isolation: switching ImGuiStyle to Light only emits --imgui-* variables and updates C++ StyleColorsLight', () => {
  let state = createHistoryState(buildGameSettingsTemplate());
  state = historyReducer(state, { type: 'APPLY_STYLE_PRESET', preset: 'Light' });

  const cssVars = buildImGuiCssVars(state.present.style);
  for (const key of Object.keys(cssVars)) {
    assert.ok(key.startsWith('--imgui-'), `Expected only --imgui-* vars, found ${key}`);
  }
  assert.equal(cssVars['--imgui-col-window-bg'], 'rgba(240, 240, 240, 1)');

  const code = generateCppCode(state.present, DEFAULT_CPP_OPTIONS);
  assert.ok(code.includes('ImGui::StyleColorsLight();'));
});

test('end-to-end Stage 3 flow: import C++ with unrecognized call -> export Rust & Python -> Undo rolls back', () => {
  const initial = buildGameSettingsTemplate();
  let state = createHistoryState(initial);

  const imported = importImGuiCpp(`
    ImGui::Begin("Audio Mixer");
    ImGui::SliderFloat("Master Volume", &vol, 0.0f, 1.0f);
    ImGui::PlotHistogram("Spectrum", bins, 16);
    ImGui::End();
  `);
  assert.equal(imported.ok, true);
  if (!imported.ok) return;
  assert.ok(imported.warnings.length >= 1);

  state = historyReducer(state, {
    type: 'IMPORT_CPP_REPLACE',
    project: imported.project,
    applyStyle: false,
  });

  const rustOut = generateCode(state.present, 'rust', DEFAULT_CODE_OPTIONS);
  assert.ok(rustOut.includes('ui.window("Audio Mixer")'));
  assert.ok(rustOut.includes('ui.slider_config("Master Volume"'));
  assert.ok(rustOut.includes('// [C++ CustomCode] ImGui::PlotHistogram("Spectrum", bins, 16);'));

  const pyOut = generateCode(state.present, 'python', DEFAULT_CODE_OPTIONS);
  assert.ok(pyOut.includes('imgui.begin("Audio Mixer"'));
  assert.ok(pyOut.includes('imgui.slider_float("Master Volume"'));
  assert.ok(pyOut.includes('# [C++ CustomCode] ImGui::PlotHistogram("Spectrum", bins, 16);'));

  state = historyReducer(state, { type: 'UNDO' });
  assert.equal(state.present.name, initial.name);
  assert.deepEqual(state.present.rootWindowIds, initial.rootWindowIds);
});

test('hierarchyDnd: computeTreeDropTarget resolves before/after/inside zones and enforces ImGui nesting rules', async () => {
  const { computeTreeDropTarget, deserializeDragPayload, serializeDragPayload } = await import(
    './hierarchyDnd'
  );
  const { createEmptyProjectState, createWidgetNode, createWindowNode } = await import(
    '../model/defaults'
  );

  const base = createEmptyProjectState('DnD Test');
  const win1 = createWindowNode({ id: 'w1', label: 'Win 1' });
  const win2 = createWindowNode({ id: 'w2', label: 'Win 2' });
  const btn1 = createWidgetNode('Button', 'w1', { id: 'b1', label: 'Btn 1' });
  const grp1 = createWidgetNode('Group', 'w1', { id: 'g1', label: 'Group 1' });
  const nestedBtn = createWidgetNode('Button', 'g1', { id: 'b_in', label: 'Nested Btn' });
  const tabBar = createWidgetNode('TabBar', 'w1', { id: 'tb1', label: 'Tabs' });
  const tabItem = createWidgetNode('TabItem', 'tb1', { id: 'ti1', label: 'Tab 1' });
  const menuBar = createWidgetNode('MenuBar', 'w1', { id: 'mb1', label: 'MenuBar' });
  const menu = createWidgetNode('Menu', 'mb1', { id: 'm1', label: 'File' });

  grp1.children = [nestedBtn.id];
  tabBar.children = [tabItem.id];
  menuBar.children = [menu.id];
  win1.children = [btn1.id, grp1.id, tabBar.id, menuBar.id];

  const project = {
    ...base,
    rootWindowIds: [win1.id, win2.id],
    selectedId: btn1.id,
    nodes: {
      [win1.id]: win1,
      [win2.id]: win2,
      [btn1.id]: btn1,
      [grp1.id]: grp1,
      [nestedBtn.id]: nestedBtn,
      [tabBar.id]: tabBar,
      [tabItem.id]: tabItem,
      [menuBar.id]: menuBar,
      [menu.id]: menu,
    },
  };

  // Container zones: <0.25 before, 0.25..0.75 inside, >0.75 after
  const beforeGroup = computeTreeDropTarget({
    project,
    payload: { kind: 'nodes', nodeIds: [btn1.id] },
    targetNodeId: grp1.id,
    relativeY: 0.1,
  });
  assert.equal(beforeGroup.valid, true);
  if (beforeGroup.valid) {
    assert.equal(beforeGroup.zone, 'before');
    assert.deepEqual(beforeGroup.action, {
      type: 'MOVE_NODES',
      nodeIds: [btn1.id],
      targetParentId: win1.id,
      targetIndex: 1,
    });
  }

  const insideGroup = computeTreeDropTarget({
    project,
    payload: { kind: 'nodes', nodeIds: [btn1.id] },
    targetNodeId: grp1.id,
    relativeY: 0.5,
  });
  assert.equal(insideGroup.valid, true);
  if (insideGroup.valid) {
    assert.equal(insideGroup.zone, 'inside');
    assert.deepEqual(insideGroup.action, {
      type: 'MOVE_NODES',
      nodeIds: [btn1.id],
      targetParentId: grp1.id,
      targetIndex: 1,
    });
  }

  const afterGroup = computeTreeDropTarget({
    project,
    payload: { kind: 'nodes', nodeIds: [btn1.id] },
    targetNodeId: grp1.id,
    relativeY: 0.9,
  });
  assert.equal(afterGroup.valid, true);
  if (afterGroup.valid) {
    assert.equal(afterGroup.zone, 'after');
    assert.deepEqual(afterGroup.action, {
      type: 'MOVE_NODES',
      nodeIds: [btn1.id],
      targetParentId: win1.id,
      targetIndex: 2,
    });
  }

  // Reject dropping a container into its own descendant
  assert.equal(
    computeTreeDropTarget({
      project,
      payload: { kind: 'nodes', nodeIds: [grp1.id] },
      targetNodeId: nestedBtn.id,
      relativeY: 0.5,
    }).valid,
    false,
  );

  // Reject dropping Button inside TabBar or MenuBar, but allow dropping before TabBar (into Window)
  assert.equal(
    computeTreeDropTarget({
      project,
      payload: { kind: 'nodes', nodeIds: [btn1.id] },
      targetNodeId: tabBar.id,
      relativeY: 0.5,
    }).valid,
    false,
  );
  assert.equal(
    computeTreeDropTarget({
      project,
      payload: { kind: 'nodes', nodeIds: [btn1.id] },
      targetNodeId: menuBar.id,
      relativeY: 0.5,
    }).valid,
    false,
  );
  const beforeTabBar = computeTreeDropTarget({
    project,
    payload: { kind: 'nodes', nodeIds: [btn1.id] },
    targetNodeId: tabBar.id,
    relativeY: 0.1,
  });
  assert.equal(beforeTabBar.valid, true);

  // Reject dropping TabItem into Group
  assert.equal(
    computeTreeDropTarget({
      project,
      payload: { kind: 'nodes', nodeIds: [tabItem.id] },
      targetNodeId: grp1.id,
      relativeY: 0.5,
    }).valid,
    false,
  );

  // Root Window reordering: only before/after another root window
  const reorderWin = computeTreeDropTarget({
    project,
    payload: { kind: 'nodes', nodeIds: [win1.id] },
    targetNodeId: win2.id,
    relativeY: 0.8,
  });
  assert.equal(reorderWin.valid, true);
  if (reorderWin.valid) {
    assert.equal(reorderWin.zone, 'after');
    assert.deepEqual(reorderWin.action, {
      type: 'REORDER_ROOT_WINDOW',
      nodeId: win1.id,
      targetIndex: 2,
    });
  }
  assert.equal(
    computeTreeDropTarget({
      project,
      payload: { kind: 'nodes', nodeIds: [win1.id] },
      targetNodeId: grp1.id,
      relativeY: 0.5,
    }).valid,
    false,
  );

  // Widget dragged onto root Window always resolves to `inside`
  const intoWin2 = computeTreeDropTarget({
    project,
    payload: { kind: 'nodes', nodeIds: [btn1.id] },
    targetNodeId: win2.id,
    relativeY: 0.05,
  });
  assert.equal(intoWin2.valid, true);
  if (intoWin2.valid) {
    assert.equal(intoWin2.zone, 'inside');
    assert.deepEqual(intoWin2.action, {
      type: 'MOVE_NODES',
      nodeIds: [btn1.id],
      targetParentId: win2.id,
      targetIndex: 0,
    });
  }

  // Palette drop: valid Checkbox after btn1, invalid MenuItem inside Group, valid MenuItem inside Menu
  const palAfterBtn = computeTreeDropTarget({
    project,
    payload: { kind: 'palette', widgetType: 'Checkbox' },
    targetNodeId: btn1.id,
    relativeY: 0.75,
  });
  assert.equal(palAfterBtn.valid, true);
  if (palAfterBtn.valid) {
    assert.equal(palAfterBtn.zone, 'after');
    assert.deepEqual(palAfterBtn.action, {
      type: 'ADD_WIDGET_AT',
      widgetType: 'Checkbox',
      targetParentId: win1.id,
      insertIndex: 1,
    });
  }

  assert.equal(
    computeTreeDropTarget({
      project,
      payload: { kind: 'palette', widgetType: 'MenuItem' },
      targetNodeId: grp1.id,
      relativeY: 0.5,
    }).valid,
    false,
  );
  const palMenuItem = computeTreeDropTarget({
    project,
    payload: { kind: 'palette', widgetType: 'MenuItem' },
    targetNodeId: menu.id,
    relativeY: 0.5,
  });
  assert.equal(palMenuItem.valid, true);

  // Payload serialization round-trip
  const serialized = serializeDragPayload({ kind: 'palette', widgetType: 'SliderFloat' });
  assert.deepEqual(deserializeDragPayload(serialized), {
    kind: 'palette',
    widgetType: 'SliderFloat',
  });
  assert.equal(deserializeDragPayload('invalid-json'), null);
});

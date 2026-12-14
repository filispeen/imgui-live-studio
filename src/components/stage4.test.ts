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

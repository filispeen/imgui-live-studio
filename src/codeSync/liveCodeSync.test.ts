import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CODE_OPTIONS,
  generateCppCode,
  generateCppCodeWithSourceMap,
} from '../codegen';
import { MAX_CPP_IMPORT_BYTES } from '../importer';
import { createHistoryState, historyReducer } from '../store/projectStore';
import { buildDebugTelemetryTemplate } from '../templates/presets';
import { evaluateLiveCppDraft } from './liveCodeSync';
import { findLineRangeByNodeId, findNodeIdByLine } from './sourceMap';

test('Stage 1: round-trip generateCppCode -> evaluateLiveCppDraft preserves structure, styles, viewport, and selectedId', () => {
  const baseProject = buildDebugTelemetryTemplate();
  const rootWinId = baseProject.rootWindowIds[0];
  const firstChildId = baseProject.nodes[rootWinId].children[0];

  const customizedProject = {
    ...baseProject,
    selectedId: firstChildId,
    viewport: {
      mode: 'interact' as const,
      snapToGrid: false,
      gridSize: 16,
      showGrid: false,
      zoom: 1.25,
      pan: { x: 42, y: -18 },
    },
    style: {
      ...baseProject.style,
      windowRounding: 10,
      colors: {
        ...baseProject.style.colors,
        Button: { r: 0.85, g: 0.25, b: 0.35, a: 1 },
      },
    },
  };

  const cpp = generateCppCode(customizedProject, DEFAULT_CODE_OPTIONS);
  const result = evaluateLiveCppDraft(cpp, customizedProject);

  assert.equal(result.status, 'ok');
  assert.equal(result.sizeExceeded, false);
  assert.equal(result.project.name, customizedProject.name);
  assert.equal(result.project.rootWindowIds.length, customizedProject.rootWindowIds.length);
  assert.equal(result.project.selectedId, firstChildId);
  assert.deepEqual(result.project.viewport, customizedProject.viewport);
  assert.equal(result.project.style.windowRounding, 10);
  assert.ok(Math.abs(result.project.style.colors.Button.r - 0.85) < 0.01);
  assert.ok(Math.abs(result.project.style.colors.Button.g - 0.25) < 0.01);
  assert.ok(Math.abs(result.project.style.colors.Button.b - 0.35) < 0.01);
  assert.ok(result.sourceMap.length > 0);
  assert.ok(findLineRangeByNodeId(result.sourceMap, firstChildId) !== null);
});

test('Stage 1: incomplete or broken C++ returns error status with line numbers and keeps project null', () => {
  const baseProject = buildDebugTelemetryTemplate();

  // Case 1: unclosed string literal
  const brokenString = `inline void RenderUI(AppState& state) {
    if (ImGui::Begin("Broken)) {
        ImGui::TextUnformatted("Hello);
    }
    ImGui::End();
}`;
  const res1 = evaluateLiveCppDraft(brokenString, baseProject);
  assert.equal(res1.status, 'error');
  assert.equal(res1.project, null);
  assert.ok(res1.diagnostics.some((d) => d.severity === 'error' && d.line === 2));

  // Case 2: ImGui::Begin without ImGui::End
  const missingEnd = `inline void RenderUI(AppState& state) {
    if (ImGui::Begin("Unclosed Window")) {
        ImGui::Button("Click");
    }
}`;
  const res2 = evaluateLiveCppDraft(missingEnd, baseProject);
  assert.equal(res2.status, 'error');
  assert.equal(res2.project, null);
  assert.ok(res2.diagnostics.some((d) => d.severity === 'error' && d.line === 2));

  // Case 3: unclosed parenthesis on ImGui::Begin(
  const unclosedParen = `inline void RenderUI(AppState& state) {
    ImGui::Begin("Half Typed"
}`;
  const res3 = evaluateLiveCppDraft(unclosedParen, baseProject);
  assert.equal(res3.status, 'error');
  assert.equal(res3.project, null);
  assert.ok(res3.diagnostics.some((d) => d.severity === 'error' && d.line === 2));

  // Case 4: incomplete ImGui:: call
  const incompleteCall = `inline void RenderUI(AppState& state) {
    if (ImGui::Begin("Win")) {
        ImGui::
    }
    ImGui::End();
}`;
  const res4 = evaluateLiveCppDraft(incompleteCall, baseProject);
  assert.equal(res4.status, 'error');
  assert.equal(res4.project, null);
  assert.ok(res4.diagnostics.some((d) => d.severity === 'error' && d.line === 3));
});

test('Stage 1: exceeding MAX_CPP_IMPORT_BYTES returns size limit error without crashing', () => {
  const baseProject = buildDebugTelemetryTemplate();
  const hugeSource = `// ${'A'.repeat(MAX_CPP_IMPORT_BYTES + 2048)}\n`;
  const result = evaluateLiveCppDraft(hugeSource, baseProject);

  assert.equal(result.status, 'error');
  assert.equal(result.project, null);
  assert.equal(result.sizeExceeded, true);
  assert.ok(result.byteLength > MAX_CPP_IMPORT_BYTES);
  assert.equal(result.diagnostics[0]?.code, 'SIZE_LIMIT_EXCEEDED');
});

test('Stage 1: findNodeIdByLine prefers deepest nested widget over enclosing parent window', () => {
  const baseProject = buildDebugTelemetryTemplate();
  const { sourceMap } = generateCppCodeWithSourceMap(baseProject, DEFAULT_CODE_OPTIONS);

  const rootWinId = baseProject.rootWindowIds[0];
  const rootWinRange = findLineRangeByNodeId(sourceMap, rootWinId);
  assert.ok(rootWinRange !== null);

  // Pick a leaf child inside the root window (or nested inside a container)
  const leafEntry = sourceMap.find((entry) => {
    const node = baseProject.nodes[entry.nodeId];
    return node && node.type !== 'Window' && node.children.length === 0;
  });
  assert.ok(leafEntry !== undefined);

  // The leaf's startLine belongs to both the parent Window and the leaf widget
  assert.ok(leafEntry.startLine >= rootWinRange.startLine && leafEntry.startLine <= rootWinRange.endLine);
  const resolved = findNodeIdByLine(sourceMap, leafEntry.startLine);
  assert.equal(resolved, leafEntry.nodeId);
  assert.notEqual(resolved, rootWinId);
});

test('Stage 1: store coalesces 10 consecutive APPLY_LIVE_CODE_SYNC calls in one session into 1 Undo step', () => {
  const initialProject = buildDebugTelemetryTemplate();
  let state = createHistoryState(initialProject);
  const sessionId = 'live-session-1';

  for (let i = 1; i <= 10; i++) {
    const nextProj = {
      ...state.present,
      name: `Edited Pass ${i}`,
    };
    state = historyReducer(state, {
      type: 'APPLY_LIVE_CODE_SYNC',
      project: nextProj,
      sessionId,
    });
  }

  assert.equal(state.past.length, 1);
  assert.equal(state.present.name, 'Edited Pass 10');

  // Undo should return cleanly to the state before the live editing session
  state = historyReducer(state, { type: 'UNDO' });
  assert.equal(state.past.length, 0);
  assert.equal(state.present.name, initialProject.name);

  // Redo should return to the latest coalesced edit
  state = historyReducer(state, { type: 'REDO' });
  assert.equal(state.present.name, 'Edited Pass 10');
  assert.equal(state.past.length, 1);
});

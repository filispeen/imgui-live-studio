import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProjectState } from '../model/defaults';
import { parseAndValidateProjectJson } from '../model/validation';
import { addWidgetToProject } from '../store/projectStore';
import { buildDebugTelemetryTemplate, PROJECT_TEMPLATES } from '../templates/presets';
import { exportProjectJsonString } from '../storage/persistence';
import { escapeCppStringContent, formatCppLiteral, sanitizeCppIdentifier } from './cppEscape';
import { DEFAULT_CPP_OPTIONS, generateCppCode } from './cppGenerator';

function countOccurrences(haystack: string, pattern: RegExp): number {
  const matches = haystack.match(pattern);
  return matches ? matches.length : 0;
}

test('cppEscape properly escapes quotes, backslashes, newlines, Cyrillic, and C++ keywords', () => {
  assert.equal(escapeCppStringContent('Say "Hi" \\ next\nline'), 'Say \\"Hi\\" \\\\ next\\nline');
  assert.equal(formatCppLiteral('Simple'), '"Simple"');
  assert.equal(formatCppLiteral('Привіт "Світ"'), 'u8"Привіт \\"Світ\\""');
  assert.equal(sanitizeCppIdentifier('123 speed (m/s)'), 'v_123_speed_m_s');
  assert.equal(sanitizeCppIdentifier('class'), 'class_val');
});

test('C++ generator produces balanced Begin/End container pairs across all templates', () => {
  for (const tpl of PROJECT_TEMPLATES) {
    const project = tpl.build();
    const code = generateCppCode(project, DEFAULT_CPP_OPTIONS);

    assert.equal(
      countOccurrences(code, /ImGui::Begin\(/g),
      countOccurrences(code, /ImGui::End\(\);/g),
      `${tpl.id}: Begin/End mismatch`,
    );
    assert.equal(
      countOccurrences(code, /ImGui::BeginChild\(/g),
      countOccurrences(code, /ImGui::EndChild\(\);/g),
      `${tpl.id}: BeginChild/EndChild mismatch`,
    );
    assert.equal(
      countOccurrences(code, /ImGui::BeginTabBar\(/g),
      countOccurrences(code, /ImGui::EndTabBar\(\);/g),
      `${tpl.id}: BeginTabBar/EndTabBar mismatch`,
    );
    assert.equal(
      countOccurrences(code, /ImGui::BeginTabItem\(/g),
      countOccurrences(code, /ImGui::EndTabItem\(\);/g),
      `${tpl.id}: BeginTabItem/EndTabItem mismatch`,
    );
    assert.equal(
      countOccurrences(code, /ImGui::BeginTable\(/g),
      countOccurrences(code, /ImGui::EndTable\(\);/g),
      `${tpl.id}: BeginTable/EndTable mismatch`,
    );
    assert.equal(
      countOccurrences(code, /ImGui::TreeNodeEx\(/g),
      countOccurrences(code, /ImGui::TreePop\(\);/g),
      `${tpl.id}: TreeNode/TreePop mismatch`,
    );
    assert.equal(
      countOccurrences(code, /ImGui::BeginGroup\(\);/g),
      countOccurrences(code, /ImGui::EndGroup\(\);/g),
      `${tpl.id}: BeginGroup/EndGroup mismatch`,
    );
  }
});

test('C++ generator resolves duplicate button labels with unique ##id and escapes special characters', () => {
  let project = createEmptyProjectState('Collision Test');
  const winId = project.rootWindowIds[0];

  project = addWidgetToProject(project, 'Button', winId);
  const b1Id = project.selectedId!;
  project.nodes[b1Id] = { ...project.nodes[b1Id], label: 'Save' };

  project = addWidgetToProject(project, 'Button', winId);
  const b2Id = project.selectedId!;
  project.nodes[b2Id] = { ...project.nodes[b2Id], label: 'Save' };

  project = addWidgetToProject(project, 'Text', winId);
  const tId = project.selectedId!;
  const tNode = project.nodes[tId];
  if (tNode.type !== 'Window') {
    project.nodes[tId] = {
      ...tNode,
      props: { text: 'Path: C:\\Users\\"Dev"\nLine 2' },
    };
  }

  const code = generateCppCode(project, DEFAULT_CPP_OPTIONS);
  assert.ok(code.includes('ImGui::Button("Save")'));
  assert.ok(code.includes(`ImGui::Button("Save##${sanitizeCppIdentifier(b2Id)}")`));
  assert.ok(code.includes('Path: C:\\\\Users\\\\\\"Dev\\"\\nLine 2'));
});

test('JSON export -> import round-trip preserves ProjectState identically', () => {
  const original = buildDebugTelemetryTemplate();
  const exported = exportProjectJsonString(original);
  const imported = parseAndValidateProjectJson(exported);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.deepEqual(imported.project, original);
  }
});

test('C++ generator emits required headers (#include <array>, <cfloat>, imgui.h) and safe UTF-8 char buffer sizes', () => {
  const telemetry = buildDebugTelemetryTemplate();
  const code = generateCppCode(telemetry, DEFAULT_CPP_OPTIONS);

  assert.ok(code.includes('#include "imgui.h"'));
  assert.ok(code.includes('#include <array>'));
  assert.ok(code.includes('#include <cfloat>'));
  assert.ok(code.includes('std::array<float, 14> frame_times'));
  assert.ok(code.includes('state.frame_times.data(), static_cast<int>(state.frame_times.size())'));

  // Long Cyrillic initializer should automatically expand char buffer beyond maxLength
  let project = createEmptyProjectState('Header\nSafety');
  const winId = project.rootWindowIds[0];
  project = addWidgetToProject(project, 'InputText', winId);
  const inputId = project.selectedId!;
  const inputNode = project.nodes[inputId];
  const longCyrillic = 'Український текст '.repeat(4); // > 120 UTF-8 bytes
  if (inputNode.type !== 'Window') {
    project.nodes[inputId] = {
      ...inputNode,
      props: { ...inputNode.props, inputValue: longCyrillic, maxLength: 32 },
    };
  }
  const safeCode = generateCppCode(project, DEFAULT_CPP_OPTIONS);
  assert.ok(safeCode.includes('// Project: Header Safety'));
  const expectedMinLen = new TextEncoder().encode(longCyrillic).length + 1;
  assert.ok(safeCode.includes(`[${expectedMinLen}] = u8"`));
});

test('C++17 generator emits valid, balanced code for MenuBar, Menu, MenuItem, PopupModal, Image, and CustomCode', () => {
  let project = createEmptyProjectState('Stage1 New Elements');
  const winId = project.rootWindowIds[0];

  // Add MenuBar (auto-seeds File -> Save) and an extra submenu + disabled MenuItem
  project = addWidgetToProject(project, 'MenuBar', winId);
  const menuBarId = project.selectedId!;
  const fileMenuId = project.nodes[menuBarId].children[0];

  project = addWidgetToProject(project, 'Menu', fileMenuId);
  const recentMenuId = project.selectedId!;
  project.nodes[recentMenuId] = { ...project.nodes[recentMenuId], label: 'Recent' };

  project = addWidgetToProject(project, 'MenuItem', recentMenuId);
  const itemId = project.selectedId!;
  const itemNode = project.nodes[itemId];
  if (itemNode.type !== 'Window') {
    project.nodes[itemId] = {
      ...itemNode,
      label: 'Clear History',
      props: { shortcut: 'Ctrl+Shift+X', selected: true, enabled: false },
    };
  }

  // Add Image placeholder
  project = addWidgetToProject(project, 'Image', winId);
  const imgId = project.selectedId!;
  const imgNode = project.nodes[imgId];
  if (imgNode.type !== 'Window') {
    project.nodes[imgId] = {
      ...imgNode,
      props: {
        textureId: 'scene_rt',
        width: 320,
        height: 180,
        uv0: { x: 0, y: 1 },
        uv1: { x: 1, y: 0 },
      },
    };
  }

  // Add CustomCode with multiline snippet
  project = addWidgetToProject(project, 'CustomCode', winId);
  const codeId = project.selectedId!;
  const codeNode = project.nodes[codeId];
  if (codeNode.type !== 'Window') {
    project.nodes[codeId] = {
      ...codeNode,
      label: 'FPS Overlay',
      props: {
        code: 'const float fps = ImGui::GetIO().Framerate;\nImGui::Text("FPS: %.1f", fps);',
      },
    };
  }

  // Add PopupModal inside Window and another at root level
  project = addWidgetToProject(project, 'PopupModal', winId);
  const winModalId = project.selectedId!;
  const winModalNode = project.nodes[winModalId];
  if (winModalNode.type !== 'Window') {
    project.nodes[winModalId] = {
      ...winModalNode,
      label: 'Delete Confirm',
      cppVarName: 'confirm_delete_open',
      props: { openByDefault: true, size: { x: 0, y: 0 } },
    };
  }
  project = addWidgetToProject(project, 'Text', winModalId);

  project = addWidgetToProject(project, 'PopupModal', null);
  const rootModalId = project.selectedId!;
  const rootModalNode = project.nodes[rootModalId];
  if (rootModalNode.type !== 'Window') {
    project.nodes[rootModalId] = {
      ...rootModalNode,
      label: 'About Dialog',
      cppVarName: 'about_open',
      props: { openByDefault: false, size: { x: 360, y: 200 } },
    };
  }

  const cpp = generateCppCode(project, DEFAULT_CPP_OPTIONS);

  // Window automatically gets ImGuiWindowFlags_MenuBar when containing MenuBar child
  assert.ok(cpp.includes('ImGuiWindowFlags_MenuBar'));
  // Balanced MenuBar / Menu / PopupModal calls
  assert.equal(countOccurrences(cpp, /ImGui::BeginMenuBar\(\)/g), countOccurrences(cpp, /ImGui::EndMenuBar\(\);/g));
  assert.equal(countOccurrences(cpp, /ImGui::BeginMenu\(/g), countOccurrences(cpp, /ImGui::EndMenu\(\);/g));
  assert.equal(countOccurrences(cpp, /ImGui::BeginPopupModal\(/g), countOccurrences(cpp, /ImGui::EndPopup\(\);/g));
  assert.equal(countOccurrences(cpp, /ImGui::BeginMenuBar\(\)/g), 1);
  assert.equal(countOccurrences(cpp, /ImGui::BeginMenu\(/g), 2);
  assert.equal(countOccurrences(cpp, /ImGui::BeginPopupModal\(/g), 2);

  // MenuItem arguments
  assert.ok(cpp.includes('ImGui::MenuItem("Save", "Ctrl+S", false, true);'));
  assert.ok(cpp.includes('ImGui::MenuItem("Clear History", "Ctrl+Shift+X", true, false);'));

  // Image binding and ImGui::Image call with UVs
  assert.ok(cpp.includes('ImTextureID scene_rt = {}; // textureId: scene_rt'));
  assert.ok(
    cpp.includes(
      'ImGui::Image(state.scene_rt, ImVec2(320.0f, 180.0f), ImVec2(0.0f, 1.0f), ImVec2(1.0f, 0.0f));',
    ),
  );

  // CustomCode comment and indented lines
  assert.ok(cpp.includes('        // CustomCode: FPS Overlay'));
  assert.ok(cpp.includes('        const float fps = ImGui::GetIO().Framerate;'));
  assert.ok(cpp.includes('        ImGui::Text("FPS: %.1f", fps);'));

  // PopupModal state bindings & calls (nested + root)
  assert.ok(cpp.includes('bool confirm_delete_open = true;'));
  assert.ok(cpp.includes('bool about_open = false;'));
  assert.ok(cpp.includes('ImGui::BeginPopupModal("Delete Confirm", &state.confirm_delete_open, ImGuiWindowFlags_AlwaysAutoResize)'));
  assert.ok(cpp.includes('ImGui::SetNextWindowSize(ImVec2(360.0f, 200.0f), ImGuiCond_FirstUseEver);'));
  assert.ok(cpp.includes('ImGui::BeginPopupModal("About Dialog", &state.about_open, ImGuiWindowFlags_None)'));
});

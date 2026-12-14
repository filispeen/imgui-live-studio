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

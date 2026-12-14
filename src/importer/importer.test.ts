import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCppCode } from '../codegen/cppGenerator';
import { createEmptyProjectState, createStylePreset, rgba } from '../model/defaults';
import { IMGUI_COLOR_SLOTS, type ImGuiWidgetNode, type ImGuiWindowNode, type ProjectState } from '../model/types';
import { parseAndValidateProjectJson } from '../model/validation';
import {
  addWidgetToProject,
  createHistoryState,
  historyReducer,
} from '../store/projectStore';
import { PROJECT_TEMPLATES } from '../templates/presets';
import { importImGuiCpp, MAX_CPP_IMPORT_BYTES } from './index';

function collectWidgetTypes(project: ProjectState, nodeId: string, acc: string[] = []): string[] {
  const node = project.nodes[nodeId];
  if (!node) return acc;
  acc.push(node.type);
  for (const cid of node.children) {
    collectWidgetTypes(project, cid, acc);
  }
  return acc;
}

test('importImGuiCpp rejects empty input and enforces 512 KB size limit with structured errors', () => {
  const emptyRes = importImGuiCpp('   \n\t  ');
  assert.equal(emptyRes.ok, false);
  if (!emptyRes.ok) {
    assert.equal(emptyRes.error.code, 'EMPTY_INPUT');
  }

  const oversized = '// ' + 'A'.repeat(MAX_CPP_IMPORT_BYTES + 64);
  const sizeRes = importImGuiCpp(oversized);
  assert.equal(sizeRes.ok, false);
  if (!sizeRes.ok) {
    assert.equal(sizeRes.error.code, 'SIZE_LIMIT_EXCEEDED');
    assert.equal(sizeRes.error.maxBytes, MAX_CPP_IMPORT_BYTES);
    assert.ok((sizeRes.error.actualBytes ?? 0) > MAX_CPP_IMPORT_BYTES);
  }
});

test('importImGuiCpp parses all 35 Dear ImGui element types, AppState defaults, and static variables', () => {
  const cpp = `
// Project: Full Widget Matrix
#include "imgui.h"
#include <array>
#include <cfloat>

struct AppState {
    bool chk_enabled = true;
    int radio_align = 1;
    float speed_val = 2.5f;
    int count_val = 42;
    float drag_val = 12.5f;
    char title_buf[128] = "Hello ImGui";
    char notes_buf[512] = "Line 1\\nLine 2";
    int backend_idx = 2;
    float tint_col[4] = { 0.25f, 0.5f, 0.75f, 0.9f };
    std::array<float, 4> perf_vals = { 1.0f, 2.0f, 3.0f, 4.0f };
    bool sel_item = true;
    bool confirm_open = true;
    ImTextureID viewport_tex = {}; // textureId: g_ViewportSRV
};

inline void RenderUI(AppState& state) {
    ImGui::SetNextWindowPos(ImVec2(24.0f, 36.0f), ImGuiCond_FirstUseEver);
    ImGui::SetNextWindowSize(ImVec2(500.0f, 620.0f), ImGuiCond_FirstUseEver);
    if (ImGui::Begin("Master Window", nullptr, ImGuiWindowFlags_MenuBar | ImGuiWindowFlags_NoCollapse)) {
        if (ImGui::BeginMenuBar()) {
            if (ImGui::BeginMenu("File")) {
                ImGui::MenuItem("Save", "Ctrl+S", true, true);
                if (ImGui::BeginMenu("Export")) {
                    ImGui::MenuItem("Disabled Item", nullptr, false, false);
                    ImGui::EndMenu();
                }
                ImGui::EndMenu();
            }
            ImGui::EndMenuBar();
        }

        ImGui::TextUnformatted("Plain text");
        ImGui::TextColored(ImVec4(0.1f, 0.9f, 0.3f, 1.0f), "%s", "Green status");
        ImGui::TextWrapped("%s", "Wrapped paragraph content");
        ImGui::BulletText("%s", "Bullet item");

        if (ImGui::Button("Apply", ImVec2(120.0f, 28.0f))) {
            // Handle button action
        }
        ImGui::SameLine(0.0f, 8.0f);
        ImGui::Checkbox("Enabled", &state.chk_enabled);
        ImGui::RadioButton("Left", &state.radio_align, 0);
        ImGui::RadioButton("Center", &state.radio_align, 1);

        ImGui::SetNextItemWidth(-FLT_MIN);
        ImGui::SliderFloat("Speed", &state.speed_val, 0.0f, 10.0f, "%.1f m/s");
        ImGui::SliderInt("Count", &state.count_val, 0, 100, "%d items");
        ImGui::DragFloat("Offset", &state.drag_val, 0.5f, -50.0f, 50.0f, "%.2f");
        ImGui::InputTextWithHint("Title", "Enter title...", state.title_buf, sizeof(state.title_buf));
        ImGui::InputTextMultiline("Notes", state.notes_buf, sizeof(state.notes_buf), ImVec2(0.0f, 80.0f));

        static const char* backend_items[] = { "DX12", "Vulkan", "Metal" };
        ImGui::Combo("Backend", &state.backend_idx, backend_items, IM_ARRAYSIZE(backend_items));
        ImGui::ColorEdit4("Tint", state.tint_col);
        ImGui::ProgressBar(0.75f, ImVec2(-1.0f, 0.0f), "75%");
        ImGui::PlotLines("Perf", state.perf_vals.data(), static_cast<int>(state.perf_vals.size()), 0, "avg", 0.0f, 5.0f, ImVec2(0.0f, 60.0f));
        ImGui::Selectable("Selected Row", &state.sel_item);
        ImGui::Image(state.viewport_tex, ImVec2(256.0f, 144.0f), ImVec2(0.1f, 0.2f), ImVec2(0.9f, 0.8f));

        // CustomCode: FPS Counter
        ImGui::Text("FPS: %.1f", 144.0f);

        ImGui::Separator();
        ImGui::Spacing();
        ImGui::Dummy(ImVec2(12.0f, 16.0f));

        if (ImGui::CollapsingHeader("Header Section", ImGuiTreeNodeFlags_DefaultOpen)) {
            if (ImGui::TreeNodeEx("Subtree", ImGuiTreeNodeFlags_DefaultOpen)) {
                ImGui::BeginGroup();
                ImGui::TextUnformatted("Grouped");
                ImGui::EndGroup();
                ImGui::TreePop();
            }
        }

        if (ImGui::BeginChild("ScrollBox", ImVec2(0.0f, 110.0f), ImGuiChildFlags_Border)) {
            ImGui::TextUnformatted("Inside child");
        }
        ImGui::EndChild();

        if (ImGui::BeginTabBar("MainTabs")) {
            if (ImGui::BeginTabItem("Tab A")) {
                ImGui::BeginDisabled(true);
                ImGui::TextUnformatted("Disabled text");
                ImGui::EndDisabled();
                ImGui::EndTabItem();
            }
            ImGui::EndTabBar();
        }

        if (ImGui::BeginTable("Metrics", 2, ImGuiTableFlags_Borders | ImGuiTableFlags_RowBg | ImGuiTableFlags_Resizable)) {
            ImGui::TableSetupColumn("Key");
            ImGui::TableSetupColumn("Value");
            ImGui::TableHeadersRow();
            ImGui::TableNextRow();
            ImGui::TableSetColumnIndex(0);
            ImGui::TextUnformatted("GPU");
            ImGui::TableSetColumnIndex(1);
            ImGui::TextUnformatted("RTX");
            ImGui::EndTable();
        }

        if (state.confirm_open && !ImGui::IsPopupOpen("Confirm Delete")) {
            ImGui::OpenPopup("Confirm Delete");
        }
        ImGui::SetNextWindowSize(ImVec2(320.0f, 180.0f), ImGuiCond_FirstUseEver);
        if (ImGui::BeginPopupModal("Confirm Delete", &state.confirm_open, ImGuiWindowFlags_None)) {
            ImGui::TextUnformatted("Are you sure?");
            ImGui::EndPopup();
        }
    }
    ImGui::End();
}
`;

  const res = importImGuiCpp(cpp);
  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(res.warnings.length, 0);
  assert.equal(res.project.name, 'Full Widget Matrix');
  assert.equal(res.project.rootWindowIds.length, 1);

  const validated = parseAndValidateProjectJson(JSON.stringify(res.project));
  assert.equal(validated.ok, true, validated.ok ? '' : JSON.stringify(validated.errors));

  const win = res.project.nodes[res.project.rootWindowIds[0]] as ImGuiWindowNode;
  assert.equal(win.type, 'Window');
  assert.equal(win.label, 'Master Window');
  assert.deepEqual(win.pos, { x: 24, y: 36 });
  assert.deepEqual(win.size, { x: 500, y: 620 });
  assert.equal(win.flags.menuBar, true);
  assert.equal(win.flags.noCollapse, true);

  const allNodes = Object.values(res.project.nodes);
  const byType = (t: string) => allNodes.filter((n) => n.type === t) as ImGuiWidgetNode[];

  // Verify every single one of the 35 types is present!
  const expectedTypes = [
    'Window', 'MenuBar', 'Menu', 'MenuItem', 'PopupModal', 'Image', 'CustomCode',
    'CollapsingHeader', 'TreeNode', 'Child', 'Group', 'TabBar', 'TabItem', 'Table',
    'Text', 'TextColored', 'TextWrapped', 'BulletText', 'Button', 'Checkbox', 'RadioButton',
    'SliderFloat', 'SliderInt', 'DragFloat', 'InputText', 'InputTextMultiline', 'Combo',
    'ColorEdit4', 'ProgressBar', 'PlotLines', 'Selectable', 'SameLine', 'Separator',
    'Spacing', 'Dummy',
  ];
  for (const t of expectedTypes) {
    assert.ok(allNodes.some((n) => n.type === t), `Expected imported project to include ${t}`);
  }

  // Spot-check parsed props from AppState and call arguments
  const slider = byType('SliderFloat')[0];
  assert.equal(slider.props.value, 2.5);
  assert.equal(slider.props.max, 10);
  assert.equal(slider.props.fullWidth, true);
  assert.equal(slider.cppVarName, 'speed_val');

  const input = byType('InputText')[0];
  assert.equal(input.props.inputValue, 'Hello ImGui');
  assert.equal(input.props.hint, 'Enter title...');
  assert.equal(input.props.maxLength, 128);

  const combo = byType('Combo')[0];
  assert.deepEqual(combo.props.items, ['DX12', 'Vulkan', 'Metal']);
  assert.equal(combo.props.selectedIndex, 2);

  const image = byType('Image')[0];
  assert.equal(image.props.textureId, 'g_ViewportSRV');
  assert.equal(image.props.width, 256);
  assert.equal(image.props.height, 144);
  assert.deepEqual(image.props.uv0, { x: 0.1, y: 0.2 });
  assert.deepEqual(image.props.uv1, { x: 0.9, y: 0.8 });

  const modal = byType('PopupModal')[0];
  assert.equal(modal.props.openByDefault, true);
  assert.deepEqual(modal.props.size, { x: 320, y: 180 });

  const customCode = byType('CustomCode')[0];
  assert.equal(customCode.label, 'FPS Counter');
  assert.equal(customCode.props.code, 'ImGui::Text("FPS: %.1f", 144.0f);');

  const disabledText = byType('Text').find((t) => t.props.text === 'Disabled text');
  assert.equal(disabledText?.props.disabled, true);
});

test('importImGuiCpp parses ImGuiStyle presets, geometry fields, ImGuiCol_* colors, and warns on unknown style fields', () => {
  const cpp = `
inline void ApplyCustomStyle() {
    ImGui::StyleColorsLight();
    ImGuiStyle& s = ImGui::GetStyle();
    s.WindowRounding = 9.0f;
    s.FrameBorderSize = 1.5f;
    s.WindowPadding = ImVec2(14.0f, 12.0f);
    s.Colors[ImGuiCol_Button] = ImVec4(0.2f, 0.4f, 0.8f, 1.0f);
    s.Colors[ImGuiCol_WindowBg] = IM_COL32(255, 255, 255, 255);
    s.UnknownFutureField = 3.0f;
    s.Colors[ImGuiCol_NonExistentSlot] = ImVec4(1, 0, 0, 1);
}

inline void RenderUI() {
    if (ImGui::Begin("Styled")) {
        ImGui::TextUnformatted("Styled UI");
    }
    ImGui::End();
}
`;

  const res = importImGuiCpp(cpp);
  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(res.project.style.preset, 'Light');
  assert.equal(res.project.style.windowRounding, 9);
  assert.equal(res.project.style.frameBorderSize, 1.5);
  assert.deepEqual(res.project.style.windowPadding, { x: 14, y: 12 });
  assert.deepEqual(res.project.style.colors.Button, { r: 0.2, g: 0.4, b: 0.8, a: 1 });
  assert.deepEqual(res.project.style.colors.WindowBg, { r: 1, g: 1, b: 1, a: 1 });
  assert.equal(res.stats.styleFieldsImported, 3);
  assert.equal(res.stats.styleColorsImported, 2);

  assert.ok(res.warnings.some((w) => w.code === 'UNSUPPORTED_STYLE_FIELD' && w.line > 0));
  assert.ok(res.warnings.some((w) => w.code === 'UNSUPPORTED_COLOR_SLOT' && w.line > 0));
});

test('importImGuiCpp handles edge cases without silent code loss: snippet without Begin, unbalanced Begin/End, unrecognized ImGui calls, button bodies, and malformed C++', () => {
  // 1. Fragment without ImGui::Begin -> wrapped in "Imported Window" + warning
  const snippetRes = importImGuiCpp(`
    ImGui::TextUnformatted("Quick snippet");
    ImGui::Separator();
    ImGui::Button("Run");
  `);
  assert.equal(snippetRes.ok, true);
  if (!snippetRes.ok) return;
  assert.equal(snippetRes.project.rootWindowIds.length, 1);
  assert.equal(snippetRes.project.nodes[snippetRes.project.rootWindowIds[0]].label, 'Imported Window');
  assert.ok(snippetRes.warnings.some((w) => w.code === 'IMPLICIT_WINDOW' && w.line >= 1));

  // 2. Unbalanced Begin/End + stray End
  const unbalancedRes = importImGuiCpp(`
    if (ImGui::Begin("Unclosed Window")) {
      if (ImGui::BeginTabBar("UnclosedTabs")) {
        if (ImGui::BeginTabItem("Tab1")) {
          ImGui::TextUnformatted("Forgot EndTabItem and EndTabBar and End");
        }
      }
    }
    ImGui::EndPopup();
  `);
  assert.equal(unbalancedRes.ok, true);
  if (!unbalancedRes.ok) return;
  const validatedUnbal = parseAndValidateProjectJson(JSON.stringify(unbalancedRes.project));
  assert.equal(validatedUnbal.ok, true);
  assert.ok(unbalancedRes.warnings.some((w) => w.code === 'UNBALANCED_CONTAINER' && w.line > 0));
  assert.ok(unbalancedRes.warnings.some((w) => w.code === 'UNMATCHED_END' && w.line > 0));

  // 3. Unrecognized ImGui::* calls and non-empty if (ImGui::Button(...)) { ... } bodies -> preserved in CustomCode + warnings with line numbers
  const customRes = importImGuiCpp(`
    if (ImGui::Begin("Custom Actions")) {
      ImGui::PlotHistogram("CPU", hist, 10);
      if (ImGui::Button("Launch")) {
        launchEngine();
        counter += 1;
      }
      ImGui::Text("Dynamic FPS: %.1f", fps);
    }
    ImGui::End();
  `);
  assert.equal(customRes.ok, true);
  if (!customRes.ok) return;
  const customNodes = Object.values(customRes.project.nodes).filter(
    (n): n is ImGuiWidgetNode => n.type === 'CustomCode',
  );
  assert.equal(customNodes.length, 3);
  assert.ok(customNodes.some((n) => n.props.code?.includes('ImGui::PlotHistogram')));
  assert.ok(customNodes.some((n) => n.props.code?.includes('launchEngine();')));
  assert.ok(customNodes.some((n) => n.props.code?.includes('Dynamic FPS: %.1f')));
  assert.ok(customRes.warnings.some((w) => w.code === 'UNRECOGNIZED_IMGUI_CALL' && w.line === 3));
  assert.ok(customRes.warnings.some((w) => w.code === 'BUTTON_BODY_PRESERVED' && w.line === 4));
  assert.ok(customRes.warnings.some((w) => w.code === 'PRESERVED_CUSTOM_CODE' && w.line === 8));

  // 4. Broken / truncated C++ never crashes and produces valid ProjectState
  const brokenRes = importImGuiCpp(`
    if (ImGui::Begin("Truncated
    ImGui::Button("Broken
    }}}
  `);
  assert.equal(brokenRes.ok, true);
  if (!brokenRes.ok) return;
  const validatedBroken = parseAndValidateProjectJson(JSON.stringify(brokenRes.project));
  assert.equal(validatedBroken.ok, true);
  assert.ok(brokenRes.warnings.length > 0);
});

test('projectStore IMPORT_CPP_REPLACE and IMPORT_CPP_APPEND integrate cleanly with Undo/Redo', () => {
  const base = createEmptyProjectState('Original Project');
  const originalWinLabel = base.nodes[base.rootWindowIds[0]].label;
  const initialHistory = createHistoryState(base);

  const importedRes = importImGuiCpp(`
    // Project: Imported UI
    inline void ApplyCustomStyle() {
      ImGui::StyleColorsLight();
    }
    inline void RenderUI() {
      if (ImGui::Begin("Imported Panel")) {
        ImGui::Button("Imported Button");
      }
      ImGui::End();
    }
  `);
  assert.equal(importedRes.ok, true);
  if (!importedRes.ok) return;

  // Test IMPORT_CPP_REPLACE + Undo + Redo
  const replaced = historyReducer(initialHistory, {
    type: 'IMPORT_CPP_REPLACE',
    project: importedRes.project,
    applyStyle: true,
  });
  assert.equal(replaced.present.name, 'Imported UI');
  assert.equal(replaced.present.style.preset, 'Light');
  assert.equal(replaced.present.rootWindowIds.length, 1);
  assert.equal(replaced.present.nodes[replaced.present.rootWindowIds[0]].label, 'Imported Panel');
  assert.equal(replaced.past.length, 1);

  const undoneReplace = historyReducer(replaced, { type: 'UNDO' });
  assert.equal(undoneReplace.present.name, 'Original Project');
  assert.equal(undoneReplace.present.nodes[undoneReplace.present.rootWindowIds[0]].label, originalWinLabel);
  assert.equal(undoneReplace.present.style.preset, 'Dark');

  const redoneReplace = historyReducer(undoneReplace, { type: 'REDO' });
  assert.equal(redoneReplace.present.name, 'Imported UI');
  assert.equal(redoneReplace.present.nodes[redoneReplace.present.rootWindowIds[0]].label, 'Imported Panel');

  // Test IMPORT_CPP_APPEND + Undo + Redo
  const appended = historyReducer(initialHistory, {
    type: 'IMPORT_CPP_APPEND',
    project: importedRes.project,
    applyStyle: false,
  });
  assert.equal(appended.present.rootWindowIds.length, 2);
  assert.equal(appended.present.style.preset, 'Dark');
  const labels = appended.present.rootWindowIds.map((id) => appended.present.nodes[id].label);
  assert.deepEqual(labels, [originalWinLabel, 'Imported Panel']);

  const validatedAppended = parseAndValidateProjectJson(JSON.stringify(appended.present));
  assert.equal(validatedAppended.ok, true);

  const undoneAppend = historyReducer(appended, { type: 'UNDO' });
  assert.equal(undoneAppend.present.rootWindowIds.length, 1);
  assert.equal(undoneAppend.present.nodes[undoneAppend.present.rootWindowIds[0]].label, originalWinLabel);

  const redoneAppend = historyReducer(undoneAppend, { type: 'REDO' });
  assert.equal(redoneAppend.present.rootWindowIds.length, 2);
});

test('round-trip: all 4 presets export to C++17 and re-import with equivalent structure and style', () => {
  for (const tpl of PROJECT_TEMPLATES) {
    const original = tpl.build();
    const cpp = generateCppCode(original);
    const imported = importImGuiCpp(cpp);

    assert.equal(imported.ok, true, `Template ${tpl.id} failed to re-import`);
    if (!imported.ok) continue;

    assert.equal(
      imported.warnings.length,
      0,
      `Template ${tpl.id} produced unexpected warnings: ${JSON.stringify(imported.warnings)}`,
    );

    const validated = parseAndValidateProjectJson(JSON.stringify(imported.project));
    assert.equal(
      validated.ok,
      true,
      `Template ${tpl.id} re-imported project failed schema validation: ${validated.ok ? '' : JSON.stringify(validated.errors)}`,
    );

    // Same project name and window list
    assert.equal(imported.project.name, original.name, `Project name mismatch for ${tpl.id}`);
    assert.equal(
      imported.project.rootWindowIds.length,
      original.rootWindowIds.length,
      `Root window count mismatch for ${tpl.id}`,
    );

    // Compare each window's geometry, flags, and widget structure
    original.rootWindowIds.forEach((origWinId, idx) => {
      const origWin = original.nodes[origWinId] as ImGuiWindowNode;
      const impWin = imported.project.nodes[imported.project.rootWindowIds[idx]] as ImGuiWindowNode;

      assert.equal(impWin.label, origWin.label);
      assert.deepEqual(impWin.pos, origWin.pos);
      assert.deepEqual(impWin.size, origWin.size);
      assert.deepEqual(impWin.flags, origWin.flags);

      const origTypes = collectWidgetTypes(original, origWinId);
      const impTypes = collectWidgetTypes(imported.project, impWin.id);

      // Templates with legacy flags.menuBar=true emit a stub MenuBar->Menu->MenuItem in C++,
      // which re-imports faithfully as MenuBar, Menu, MenuItem. Filter that stub when comparing against legacy template.
      const hadLegacyMenuStub =
        origWin.flags.menuBar && !origWin.children.some((cid) => original.nodes[cid]?.type === 'MenuBar');
      const normalizedImpTypes = hadLegacyMenuStub
        ? impTypes.filter((t, pos) => !(pos >= 1 && pos <= 3 && ['MenuBar', 'Menu', 'MenuItem'].includes(t)))
        : impTypes;

      assert.deepEqual(
        normalizedImpTypes,
        origTypes,
        `Widget hierarchy mismatch for template ${tpl.id} window "${origWin.label}"`,
      );
    });

    // Compare ImGuiStyle fields and all 44 ImGuiCol_* colors
    assert.equal(imported.project.style.preset, original.style.preset, `Style preset mismatch for ${tpl.id}`);
    assert.equal(imported.project.style.windowRounding, original.style.windowRounding);
    assert.deepEqual(imported.project.style.windowPadding, original.style.windowPadding);
    assert.deepEqual(imported.project.style.framePadding, original.style.framePadding);
    assert.deepEqual(imported.project.style.itemSpacing, original.style.itemSpacing);

    for (const slot of IMGUI_COLOR_SLOTS) {
      const oc = original.style.colors[slot];
      const ic = imported.project.style.colors[slot];
      assert.ok(
        Math.abs(oc.r - ic.r) < 0.005 &&
          Math.abs(oc.g - ic.g) < 0.005 &&
          Math.abs(oc.b - ic.b) < 0.005 &&
          Math.abs(oc.a - ic.a) < 0.005,
        `Color slot ${slot} mismatch for template ${tpl.id}`,
      );
    }

    // Re-exporting the imported project produces identical C++17
    const reExportedCpp = generateCppCode(imported.project);
    assert.equal(
      reExportedCpp,
      cpp,
      `Second-generation C++ export differed for template ${tpl.id}`,
    );
  }
});

test('round-trip: Stage 1 widgets (MenuBar, Menu, MenuItem, PopupModal, Image, CustomCode) survive C++17 export -> import identically', () => {
  let project = createEmptyProjectState('Stage 1 Round-Trip');
  project = {
    ...project,
    style: {
      ...createStylePreset('Dark'),
      windowRounding: 7,
      colors: {
        ...createStylePreset('Dark').colors,
        Button: rgba(0.3, 0.6, 0.9, 1),
      },
    },
  };
  const winId = project.rootWindowIds[0];

  project = addWidgetToProject(project, 'MenuBar', winId);
  project = addWidgetToProject(project, 'Image', winId);
  project = addWidgetToProject(project, 'CustomCode', winId);
  project = addWidgetToProject(project, 'PopupModal', winId);
  const nestedModalId = project.selectedId!;
  project = addWidgetToProject(project, 'Text', nestedModalId);

  // Also add a root-level PopupModal
  project = addWidgetToProject(project, 'PopupModal', null);
  const rootModalId = project.selectedId!;
  project = addWidgetToProject(project, 'Button', rootModalId);

  const cpp = generateCppCode(project);
  const imported = importImGuiCpp(cpp);

  assert.equal(imported.ok, true);
  if (!imported.ok) return;
  assert.equal(imported.warnings.length, 0, JSON.stringify(imported.warnings));

  const validated = parseAndValidateProjectJson(JSON.stringify(imported.project));
  assert.equal(validated.ok, true);

  assert.equal(imported.project.rootWindowIds.length, 2);
  assert.equal(imported.project.nodes[imported.project.rootWindowIds[0]].type, 'Window');
  assert.equal(imported.project.nodes[imported.project.rootWindowIds[1]].type, 'PopupModal');

  const impTypes0 = collectWidgetTypes(imported.project, imported.project.rootWindowIds[0]);
  assert.deepEqual(impTypes0, [
    'Window',
    'MenuBar',
    'Menu',
    'MenuItem',
    'Text',
    'Image',
    'CustomCode',
    'PopupModal',
    'Text',
  ]);

  const origTypes1 = collectWidgetTypes(project, project.rootWindowIds[1]);
  const impTypes1 = collectWidgetTypes(imported.project, imported.project.rootWindowIds[1]);
  assert.deepEqual(impTypes1, origTypes1);

  // Re-exporting produces identical C++17
  assert.equal(generateCppCode(imported.project), cpp);
});

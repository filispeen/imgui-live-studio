import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProjectState } from '../model/defaults';
import type { ProjectState } from '../model/types';
import { createHistoryState, historyReducer } from '../store/projectStore';
import {
  createSyncBridgeSession,
  executeMcpTool,
} from './bridgeClient';

function createHarness(initial: ProjectState = createEmptyProjectState('Test Studio')) {
  let history = createHistoryState(initial);
  let runtimeResets = 0;
  const runTool = (tool: string, args: Record<string, unknown> = {}) => {
    const session = createSyncBridgeSession(
      () => history.present,
      (action) => {
        history = historyReducer(history, action);
      },
      () => {
        runtimeResets += 1;
      },
    );
    const result = executeMcpTool(tool, args, session.ctx);
    session.commit();
    return result;
  };
  return {
    getProject: () => history.present,
    getRuntimeResets: () => runtimeResets,
    runTool,
  };
}

test('imgui_list_capabilities returns all 35 widgets, 5 presets, 44 colors, 4 templates, and 3 exportTargets', () => {
  const h = createHarness();
  const result = h.runTool('imgui_list_capabilities') as {
    widgetCount: number;
    widgetTypes: Array<{ type: string }>;
    stylePresets: string[];
    colorSlots: string[];
    templates: Array<{ id: string }>;
    exportTargets: Array<{ id: string; extension: string; fileExtensions: string[] }>;
  };

  assert.equal(result.widgetCount, 35);
  assert.equal(result.widgetTypes.length, 35);
  assert.equal(result.stylePresets.length, 5);
  assert.equal(result.colorSlots.length, 44);
  assert.equal(result.templates.length, 4);
  assert.deepEqual(
    result.exportTargets.map((target) => target.id),
    ['cpp', 'rust', 'python'],
  );
  assert.deepEqual(result.exportTargets[0].fileExtensions, ['cpp', 'h', 'hpp']);
  assert.deepEqual(result.exportTargets[1].fileExtensions, ['rs']);
  assert.deepEqual(result.exportTargets[2].fileExtensions, ['py']);
});

test('imgui_create_project creates blank projects and loads named templates', () => {
  const h = createHarness();
  const loaded = h.runTool('imgui_create_project', {
    template: 'game-settings',
    name: 'Custom Settings',
  }) as { created: boolean; template: string; summary: { name: string } };

  assert.equal(loaded.created, true);
  assert.equal(loaded.template, 'game-settings');
  assert.equal(loaded.summary.name, 'Custom Settings');
  assert.equal(h.getProject().name, 'Custom Settings');
  assert.equal(h.getRuntimeResets(), 1);

  assert.throws(
    () => h.runTool('imgui_create_project', { template: 'missing-template' }),
    /Unknown template/,
  );
});

test('imgui_mutate_tree supports add, update, move, duplicate, delete and blocks invalid nesting', () => {
  const h = createHarness();
  const winId = h.getProject().rootWindowIds[0];

  const added = h.runTool('imgui_mutate_tree', {
    operation: 'add',
    nodeType: 'SliderFloat',
    targetParentId: winId,
    label: 'Exposure',
    props: { value: 1.5, min: 0.1, max: 4.0, format: '%.2f' },
  }) as { nodeId: string; node: { label: string } };

  assert.equal(added.node.label, 'Exposure');
  assert.ok(h.getProject().nodes[added.nodeId]);

  const tabBar = h.runTool('imgui_mutate_tree', {
    operation: 'add',
    nodeType: 'TabBar',
    targetParentId: winId,
    label: 'MainTabs',
  }) as { nodeId: string };

  assert.throws(
    () =>
      h.runTool('imgui_mutate_tree', {
        operation: 'add',
        nodeType: 'Button',
        targetParentId: tabBar.nodeId,
      }),
    /Invalid nesting/,
  );

  assert.throws(
    () =>
      h.runTool('imgui_mutate_tree', {
        operation: 'move',
        nodeId: added.nodeId,
        targetParentId: tabBar.nodeId,
      }),
    /Invalid nesting/,
  );

  const firstTabItemId = h.getProject().nodes[tabBar.nodeId].children[0];
  h.runTool('imgui_mutate_tree', {
    operation: 'move',
    nodeId: added.nodeId,
    targetParentId: firstTabItemId,
  });
  assert.ok(h.getProject().nodes[firstTabItemId].children.includes(added.nodeId));

  const dup = h.runTool('imgui_mutate_tree', {
    operation: 'duplicate',
    nodeId: added.nodeId,
  }) as { duplicatedNodeId: string };
  assert.ok(dup.duplicatedNodeId && dup.duplicatedNodeId !== added.nodeId);

  h.runTool('imgui_mutate_tree', {
    operation: 'delete',
    nodeId: dup.duplicatedNodeId,
  });
  assert.equal(h.getProject().nodes[dup.duplicatedNodeId], undefined);
});

test('imgui_set_style updates preset, PascalCase/camelCase geometry fields, and ImGuiCol_* colors', () => {
  const h = createHarness();
  h.runTool('imgui_set_style', {
    preset: 'Nordic',
    fields: {
      WindowRounding: 10,
      FramePadding: { x: 8, y: 5 },
      alpha: 0.95,
    },
    colors: {
      ImGuiCol_Button: { r: 0.2, g: 0.6, b: 0.9, a: 1.0 },
      WindowBg: { r: 0.1, g: 0.12, b: 0.15, a: 0.96 },
    },
  });

  const style = h.getProject().style;
  assert.equal(style.preset, 'Nordic');
  assert.equal(style.windowRounding, 10);
  assert.deepEqual(style.framePadding, { x: 8, y: 5 });
  assert.equal(style.alpha, 0.95);
  assert.deepEqual(style.colors.Button, { r: 0.2, g: 0.6, b: 0.9, a: 1.0 });
  assert.deepEqual(style.colors.WindowBg, { r: 0.1, g: 0.12, b: 0.15, a: 0.96 });

  assert.throws(
    () => h.runTool('imgui_set_style', { preset: 'UnknownTheme' }),
    /Invalid style preset/,
  );
});

test('imgui_export_cpp honors section toggles and reflects live tree and style mutations', () => {
  const h = createHarness();
  const winId = h.getProject().rootWindowIds[0];
  h.runTool('imgui_mutate_tree', {
    operation: 'add',
    nodeType: 'Checkbox',
    targetParentId: winId,
    label: 'Enable Bloom',
    cppVarName: 'enable_bloom',
  });
  h.runTool('imgui_set_style', {
    preset: 'Light',
    fields: { WindowRounding: 12 },
  });

  const fullExport = h.runTool('imgui_export_cpp', {
    state: true,
    style: true,
    fullStyle: false,
    renderUi: true,
  }) as { code: string };

  assert.match(fullExport.code, /bool enable_bloom = true;/);
  assert.match(fullExport.code, /ImGui::StyleColorsLight\(\);/);
  assert.match(fullExport.code, /style\.WindowRounding = 12\.0f;/);
  assert.match(fullExport.code, /ImGui::Checkbox\("Enable Bloom", &state\.enable_bloom\);/);

  const renderOnly = h.runTool('imgui_export_cpp', {
    headers: false,
    state: false,
    style: false,
    renderUi: true,
  }) as { code: string };

  assert.doesNotMatch(renderOnly.code, /struct AppState/);
  assert.doesNotMatch(renderOnly.code, /ApplyCustomStyle/);
  assert.match(renderOnly.code, /inline void RenderUI\(AppState& state\)/);
});

test('imgui_load_json validates schema and rejects malformed or invalid nesting JSON', () => {
  const h = createHarness();
  const stateResult = h.runTool('imgui_get_state') as { project: ProjectState };
  const validClone: ProjectState = {
    ...stateResult.project,
    name: 'Loaded Via MCP',
  };

  const loaded = h.runTool('imgui_load_json', {
    json: JSON.stringify(validClone),
  }) as { loaded: boolean; summary: { name: string } };

  assert.equal(loaded.loaded, true);
  assert.equal(loaded.summary.name, 'Loaded Via MCP');
  assert.equal(h.getProject().name, 'Loaded Via MCP');

  assert.throws(
    () => h.runTool('imgui_load_json', { json: '{not-valid-json' }),
    /Invalid project JSON/,
  );

  assert.throws(
    () =>
      h.runTool('imgui_load_json', {
        json: {
          ...validClone,
          schemaVersion: 99,
        },
      }),
    /Invalid project JSON/,
  );
});

test('imgui_export_code generates C++17, Rust, and Python code and validates target language', () => {
  const h = createHarness();
  const winId = h.getProject().rootWindowIds[0];
  h.runTool('imgui_mutate_tree', {
    operation: 'add',
    nodeType: 'SliderFloat',
    targetParentId: winId,
    label: 'Gain',
    cppVarName: 'audio_gain',
    props: { value: 0.75, min: 0, max: 1 },
  });

  const cppRes = h.runTool('imgui_export_code', { language: 'cpp' }) as {
    language: string;
    extension: string;
    code: string;
  };
  assert.equal(cppRes.language, 'cpp');
  assert.equal(cppRes.extension, 'cpp');
  assert.match(cppRes.code, /ImGui::SliderFloat\("Gain"/);

  const rustRes = h.runTool('imgui_export_code', {
    language: 'rust',
    headers: true,
    state: true,
    style: true,
    renderUi: true,
  }) as { language: string; extension: string; code: string };
  assert.equal(rustRes.language, 'rust');
  assert.equal(rustRes.extension, 'rs');
  assert.match(rustRes.code, /pub struct AppState/);
  assert.match(rustRes.code, /pub fn render_ui/);

  const pyRes = h.runTool('imgui_export_code', {
    language: 'python',
    headers: false,
    style: false,
  }) as { language: string; extension: string; code: string };
  assert.equal(pyRes.language, 'python');
  assert.equal(pyRes.extension, 'py');
  assert.match(pyRes.code, /def render_ui\(state: AppState\)/);
  assert.doesNotMatch(pyRes.code, /def apply_custom_style/);

  assert.throws(
    () => h.runTool('imgui_export_code', { language: 'zig' }),
    /Invalid language/,
  );
});

test('imgui_import_cpp supports replace/append modes, style option, warnings, and validation errors', () => {
  const h = createHarness();
  const cppSource = `
    ImGui::StyleColorsLight();
    ImGuiStyle& style = ImGui::GetStyle();
    style.WindowRounding = 9.0f;

    if (ImGui::Begin("Imported Panel")) {
      ImGui::Text("Hello MCP");
      ImGui::Checkbox("Auto Save", &state.auto_save);
      ImGui::CustomUnsupportedCall(42);
    }
    ImGui::End();
  `;

  const replaced = h.runTool('imgui_import_cpp', {
    code: cppSource,
    mode: 'replace',
    applyStyle: true,
  }) as {
    imported: boolean;
    mode: string;
    applyStyle: boolean;
    summary: { rootWindowCount: number; windows: Array<{ label: string }> };
    stats: { windowsImported: number; customCodeBlocks: number };
    warnings: Array<{ code: string; line: number }>;
  };

  assert.equal(replaced.imported, true);
  assert.equal(replaced.mode, 'replace');
  assert.equal(replaced.applyStyle, true);
  assert.equal(replaced.summary.rootWindowCount, 1);
  assert.equal(replaced.summary.windows[0].label, 'Imported Panel');
  assert.equal(replaced.stats.windowsImported, 1);
  assert.equal(replaced.stats.customCodeBlocks, 1);
  assert.ok(replaced.warnings.some((w) => w.code === 'UNRECOGNIZED_IMGUI_CALL' && w.line > 0));
  assert.equal(h.getProject().style.preset, 'Light');
  assert.equal(h.getProject().style.windowRounding, 9);

  const appendSource = `
    ImGui::StyleColorsDark();
    if (ImGui::Begin("Second Window")) {
      ImGui::Button("Run");
    }
    ImGui::End();
  `;

  const appended = h.runTool('imgui_import_cpp', {
    code: appendSource,
    mode: 'append',
  }) as {
    imported: boolean;
    mode: string;
    applyStyle: boolean;
    summary: { rootWindowCount: number };
  };

  assert.equal(appended.imported, true);
  assert.equal(appended.mode, 'append');
  assert.equal(appended.applyStyle, false);
  assert.equal(appended.summary.rootWindowCount, 2);
  assert.equal(h.getProject().style.preset, 'Light');

  assert.throws(() => h.runTool('imgui_import_cpp', {}), /Missing required "code"/);
  assert.throws(
    () => h.runTool('imgui_import_cpp', { code: '   ' }),
    /EMPTY_INPUT/,
  );
  assert.throws(
    () => h.runTool('imgui_import_cpp', { code: 'x'.repeat(512 * 1024 + 10) }),
    /SIZE_LIMIT_EXCEEDED/,
  );
  assert.throws(
    () => h.runTool('imgui_import_cpp', { code: appendSource, mode: 'merge' }),
    /Invalid import mode/,
  );
});

test('imgui_mutate_tree supports Stage 1 widgets (MenuBar/Menu/MenuItem, PopupModal, Image, CustomCode)', () => {
  const h = createHarness();
  const winId = h.getProject().rootWindowIds[0];

  const menuBar = h.runTool('imgui_mutate_tree', {
    operation: 'add',
    nodeType: 'MenuBar',
    targetParentId: winId,
    label: 'Top Menu',
  }) as { nodeId: string };

  const menuId = h.getProject().nodes[menuBar.nodeId].children[0];
  assert.equal(h.getProject().nodes[menuId].type, 'Menu');

  const menuItem = h.runTool('imgui_mutate_tree', {
    operation: 'add',
    nodeType: 'MenuItem',
    targetParentId: menuId,
    label: 'Export',
    props: { shortcut: 'Ctrl+E', selected: true, enabled: true },
  }) as { nodeId: string; node: { props?: { shortcut?: string; selected?: boolean } } };
  assert.equal(menuItem.node.props?.shortcut, 'Ctrl+E');
  assert.equal(menuItem.node.props?.selected, true);

  const image = h.runTool('imgui_mutate_tree', {
    operation: 'add',
    nodeType: 'Image',
    targetParentId: winId,
    label: 'Preview Texture',
    props: {
      textureId: 'tex_albedo',
      width: 256,
      height: 128,
      uv0: { x: 0, y: 0 },
      uv1: { x: 1, y: 1 },
    },
  }) as { node: { props?: { textureId?: string; width?: number; height?: number } } };
  assert.equal(image.node.props?.textureId, 'tex_albedo');
  assert.equal(image.node.props?.width, 256);
  assert.equal(image.node.props?.height, 128);

  const customCode = h.runTool('imgui_mutate_tree', {
    operation: 'add',
    nodeType: 'CustomCode',
    targetParentId: winId,
    label: 'Draw Call',
    props: { code: 'ImGui::Dummy(ImVec2(8.0f, 8.0f));' },
  }) as { node: { props?: { code?: string } } };
  assert.equal(customCode.node.props?.code, 'ImGui::Dummy(ImVec2(8.0f, 8.0f));');

  const modal = h.runTool('imgui_mutate_tree', {
    operation: 'add',
    nodeType: 'PopupModal',
    targetParentId: winId,
    label: 'Confirm Exit',
    props: { openByDefault: false },
  }) as { node: { props?: { openByDefault?: boolean } } };
  assert.equal(modal.node.props?.openByDefault, false);

  assert.throws(
    () =>
      h.runTool('imgui_mutate_tree', {
        operation: 'add',
        nodeType: 'MenuItem',
        targetParentId: winId,
      }),
    /Invalid nesting/,
  );
});

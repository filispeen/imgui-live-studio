import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CODE_OPTIONS,
  EXPORT_LANGUAGES,
  generateCode,
  generatePythonCode,
  generateRustCode,
  getExportLanguageMeta,
} from './index';
import { createEmptyProjectState, createWidgetNode } from '../model/defaults';
import { PROJECT_TEMPLATES } from '../templates/presets';

function buildStage1ShowcaseProject() {
  const project = createEmptyProjectState();
  const winId = project.rootWindowIds[0];
  const win = project.nodes[winId];

  const menuBar = createWidgetNode('MenuBar', winId);
  const fileMenu = createWidgetNode('Menu', menuBar.id, { label: 'File' });
  const saveItem = createWidgetNode('MenuItem', fileMenu.id, {
    label: 'Save "Layout"',
    props: { shortcut: 'Ctrl+S', selected: true, enabled: true },
  });
  const lockedItem = createWidgetNode('MenuItem', fileMenu.id, {
    label: 'Delete',
    props: { enabled: false },
  });
  fileMenu.children = [saveItem.id, lockedItem.id];
  menuBar.children = [fileMenu.id];

  const image = createWidgetNode('Image', winId, {
    label: 'Viewport Preview',
    cppVarName: 'type', // Rust keyword collision test
    props: {
      textureId: 'tex_albedo_0',
      width: 240,
      height: 135,
      uv0: { x: 0, y: 0 },
      uv1: { x: 1, y: 1 },
    },
  });

  const checkbox = createWidgetNode('Checkbox', winId, {
    label: 'Enable Bloom',
    cppVarName: 'class', // Python keyword collision test
    props: { checked: true, disabled: true },
  });

  const input = createWidgetNode('InputText', winId, {
    label: 'Shader Path',
    props: {
      inputValue: 'shaders\\pbr_"main".glsl\n// note',
      hint: 'Enter path...',
    },
  });

  const customCode = createWidgetNode('CustomCode', winId, {
    label: 'ImPlot Hook',
    props: { code: 'ImPlot::BeginPlot("FPS");\nImPlot::EndPlot();' },
  });

  const popup = createWidgetNode('PopupModal', winId, {
    label: 'Confirm Export',
    props: { openByDefault: true },
  });
  const popupText = createWidgetNode('Text', popup.id, {
    label: 'Prompt',
    props: { text: 'Export all assets?' },
  });
  popup.children = [popupText.id];

  win.children = [
    ...win.children,
    menuBar.id,
    image.id,
    checkbox.id,
    input.id,
    customCode.id,
    popup.id,
  ];
  project.nodes[menuBar.id] = menuBar;
  project.nodes[fileMenu.id] = fileMenu;
  project.nodes[saveItem.id] = saveItem;
  project.nodes[lockedItem.id] = lockedItem;
  project.nodes[image.id] = image;
  project.nodes[checkbox.id] = checkbox;
  project.nodes[input.id] = input;
  project.nodes[customCode.id] = customCode;
  project.nodes[popup.id] = popup;
  project.nodes[popupText.id] = popupText;

  return project;
}

test('EXPORT_LANGUAGES and getExportLanguageMeta expose cpp, rust, and python metadata', () => {
  assert.deepEqual(
    EXPORT_LANGUAGES.map((l) => l.id),
    ['cpp', 'rust', 'python'],
  );
  assert.equal(getExportLanguageMeta('cpp').extension, 'cpp');
  assert.equal(getExportLanguageMeta('rust').extension, 'rs');
  assert.equal(getExportLanguageMeta('python').extension, 'py');
});

test('generateRustCode emits valid imgui-rs code for all 4 project templates', () => {
  for (const tpl of PROJECT_TEMPLATES) {
    const project = tpl.build();
    const rust = generateRustCode(project, DEFAULT_CODE_OPTIONS);
    assert.ok(rust.includes('use imgui::*;'), `${tpl.id}: missing use imgui::*;`);
    assert.ok(rust.includes('pub struct AppState {'), `${tpl.id}: missing AppState`);
    assert.ok(rust.includes('impl Default for AppState {'), `${tpl.id}: missing Default impl`);
    assert.ok(rust.includes('pub fn apply_custom_style(style: &mut Style) {'), `${tpl.id}: missing style fn`);
    assert.ok(rust.includes('pub fn render_ui(ui: &Ui, state: &mut AppState) {'), `${tpl.id}: missing render_ui`);

    // Balanced curly braces sanity check
    const openBraces = (rust.match(/\{/g) ?? []).length;
    const closeBraces = (rust.match(/\}/g) ?? []).length;
    assert.equal(openBraces, closeBraces, `${tpl.id}: unbalanced braces in Rust output`);
  }
});

test('generatePythonCode emits valid imgui-bundle code for all 4 project templates', () => {
  for (const tpl of PROJECT_TEMPLATES) {
    const project = tpl.build();
    const py = generatePythonCode(project, DEFAULT_CODE_OPTIONS);
    assert.ok(py.includes('from imgui_bundle import imgui, ImVec2, ImVec4'), `${tpl.id}: missing import`);
    assert.ok(py.includes('@dataclass'), `${tpl.id}: missing dataclass`);
    assert.ok(py.includes('class AppState:'), `${tpl.id}: missing AppState`);
    assert.ok(py.includes('def apply_custom_style() -> None:'), `${tpl.id}: missing style fn`);
    assert.ok(py.includes('def render_ui(state: AppState) -> None:'), `${tpl.id}: missing render_ui`);
  }
});

test('Rust and Python generators handle Stage 1 widgets, escaping, and keyword sanitization', () => {
  const project = buildStage1ShowcaseProject();

  const rust = generateCode(project, 'rust', DEFAULT_CODE_OPTIONS);
  assert.ok(rust.includes('.menu_bar(true)'));
  assert.ok(rust.includes('ui.menu_bar(|| {'));
  assert.ok(rust.includes('ui.menu("File", || {'));
  assert.ok(rust.includes('ui.menu_item_config("Save \\"Layout\\"").shortcut("Ctrl+S").selected(true).build();'));
  assert.ok(rust.includes('ui.menu_item_config("Delete").enabled(false).build();'));
  assert.ok(rust.includes('pub type_val: TextureId,'));
  assert.ok(rust.includes('Image::new(state.type_val, [240.0, 135.0])'));
  assert.ok(rust.includes('let _disabled = ui.begin_disabled(true);'));
  assert.ok(rust.includes('String::from("shaders\\\\pbr_\\"main\\".glsl\\n// note")'));
  assert.ok(rust.includes('// CustomCode: ImPlot Hook'));
  assert.ok(rust.includes('// [C++ CustomCode] ImPlot::BeginPlot("FPS");'));
  assert.ok(rust.includes('ui.modal_popup_config("Confirm Export")'));

  const py = generateCode(project, 'python', DEFAULT_CODE_OPTIONS);
  assert.ok(py.includes('imgui.WindowFlags_.menu_bar.value'));
  assert.ok(py.includes('if imgui.begin_menu_bar():'));
  assert.ok(py.includes('if imgui.begin_menu("File"):'));
  assert.ok(py.includes('imgui.menu_item_simple("Save \\"Layout\\"", "Ctrl+S", True, True)'));
  assert.ok(py.includes('imgui.menu_item_simple("Delete", "", False, False)'));
  assert.ok(py.includes('class_val: bool = True'));
  assert.ok(py.includes('imgui.begin_disabled(True)'));
  assert.ok(py.includes('imgui.end_disabled()'));
  assert.ok(py.includes('"shaders\\\\pbr_\\"main\\".glsl\\n// note"'));
  assert.ok(py.includes('imgui.image(state.type, ImVec2(240.0, 135.0)'));
  assert.ok(py.includes('# CustomCode: ImPlot Hook'));
  assert.ok(py.includes('# [C++ CustomCode] ImPlot::BeginPlot("FPS");'));
  assert.ok(py.includes('imgui.begin_popup_modal("Confirm Export"'));
});

test('Section toggles (includeHeaders, includeState, includeStyle, includeRenderFn) work for Rust and Python', () => {
  const project = PROJECT_TEMPLATES[0].build();

  const rustRenderOnly = generateCode(project, 'rust', {
    includeHeaders: false,
    includeState: false,
    includeStyle: false,
    includeAllStyleFields: false,
    includeRenderFn: true,
  });
  assert.equal(rustRenderOnly.includes('use imgui::*;'), false);
  assert.equal(rustRenderOnly.includes('pub struct AppState'), false);
  assert.equal(rustRenderOnly.includes('apply_custom_style'), false);
  assert.ok(rustRenderOnly.includes('pub fn render_ui'));

  const pyFullStyle = generateCode(project, 'python', {
    includeHeaders: false,
    includeState: false,
    includeStyle: true,
    includeAllStyleFields: true,
    includeRenderFn: false,
  });
  assert.equal(pyFullStyle.includes('from imgui_bundle'), false);
  assert.equal(pyFullStyle.includes('class AppState'), false);
  assert.equal(pyFullStyle.includes('def render_ui'), false);
  assert.ok(pyFullStyle.includes('def apply_custom_style() -> None:'));
  assert.ok(pyFullStyle.includes('style.window_rounding ='));
  assert.ok(pyFullStyle.includes('style.set_color_(imgui.Col_.window_bg.value'));
});

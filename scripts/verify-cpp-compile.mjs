import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function parseCliArgs(argv) {
  const opts = {
    imguiDir: process.env.IMGUI_DIR || '',
    compiler: process.env.CXX || '',
    outDir: '',
    generateOnly: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--generate-only') {
      opts.generateOnly = true;
    } else if (arg === '--imgui-dir' && argv[i + 1]) {
      opts.imguiDir = argv[++i];
    } else if (arg.startsWith('--imgui-dir=')) {
      opts.imguiDir = arg.slice('--imgui-dir='.length);
    } else if (arg === '--compiler' && argv[i + 1]) {
      opts.compiler = argv[++i];
    } else if (arg.startsWith('--compiler=')) {
      opts.compiler = arg.slice('--compiler='.length);
    } else if (arg === '--out-dir' && argv[i + 1]) {
      opts.outDir = argv[++i];
    } else if (arg.startsWith('--out-dir=')) {
      opts.outDir = arg.slice('--out-dir='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: npm run verify:cpp -- [options]',
          '',
          'Options:',
          '  --imgui-dir <path>   Path to Dear ImGui headers directory containing imgui.h (or env IMGUI_DIR)',
          '  --compiler <cmd>     C++17 compiler executable (default: CXX env, g++, or clang++)',
          '  --out-dir <path>     Keep generated .cpp files in this directory',
          '  --generate-only      Generate and statically validate .cpp files without invoking a C++ compiler',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  return opts;
}

async function loadStudioModules() {
  try {
    const [codegen, presets, defaults] = await Promise.all([
      import('../src/codegen/cppGenerator.ts'),
      import('../src/templates/presets.ts'),
      import('../src/model/defaults.ts'),
    ]);
    return { codegen, presets, defaults };
  } catch (err) {
    // Allow direct execution via `node scripts/verify-cpp-compile.mjs` by re-launching under local tsx
    if (!process.env.IMGUI_VERIFY_TSX_ACTIVE) {
      const tsxBin = path.join(
        rootDir,
        'node_modules',
        '.bin',
        process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
      );
      if (fs.existsSync(tsxBin)) {
        const rerun = spawnSync(tsxBin, [__filename, ...process.argv.slice(2)], {
          cwd: rootDir,
          stdio: 'inherit',
          env: { ...process.env, IMGUI_VERIFY_TSX_ACTIVE: '1' },
        });
        process.exit(rerun.status ?? 1);
      }
    }
    throw err;
  }
}

function buildAll35ElementsProject(defaults) {
  const {
    createEmptyProjectState,
    createWidgetNode,
    createWindowNode,
    PALETTE_CATALOG,
  } = defaults;

  const project = createEmptyProjectState('All 35 Elements Verification');
  project.rootWindowIds = [];
  project.nodes = {};

  const register = (node) => {
    project.nodes[node.id] = node;
    return node;
  };

  const attach = (parent, child) => {
    child.parentId = parent.id;
    parent.children.push(child.id);
    register(child);
    return child;
  };

  // Root Window #1 with MenuBar + all containers, widgets, and layout primitives
  const mainWin = register(
    createWindowNode({
      id: 'win_all_35',
      label: 'All 35 ImGui Elements',
      pos: { x: 24, y: 24 },
      size: { x: 520, y: 680 },
      flags: {
        noTitleBar: false,
        noResize: false,
        noMove: false,
        noCollapse: false,
        noBackground: false,
        menuBar: true,
      },
    }),
  );
  project.rootWindowIds.push(mainWin.id);

  // MenuBar -> Menu -> MenuItem + Separator + nested sub-Menu -> MenuItem
  const menuBar = attach(mainWin, createWidgetNode('MenuBar', mainWin.id, { label: 'MainMenuBar' }));
  const fileMenu = attach(menuBar, createWidgetNode('Menu', menuBar.id, { label: 'File' }));
  attach(
    fileMenu,
    createWidgetNode('MenuItem', fileMenu.id, {
      label: 'New Scene',
      props: { shortcut: 'Ctrl+N', selected: false, enabled: true },
    }),
  );
  attach(
    fileMenu,
    createWidgetNode('MenuItem', fileMenu.id, {
      label: 'Auto Save',
      props: { shortcut: 'Ctrl+S', selected: true, enabled: true },
    }),
  );
  attach(fileMenu, createWidgetNode('Separator', fileMenu.id, { label: 'MenuSep' }));
  const subMenu = attach(fileMenu, createWidgetNode('Menu', fileMenu.id, { label: 'Recent' }));
  attach(
    subMenu,
    createWidgetNode('MenuItem', subMenu.id, {
      label: 'demo_scene.cpp',
      props: { enabled: true },
    }),
  );

  // Text & Display widgets
  attach(mainWin, createWidgetNode('Text', mainWin.id, { label: 'Title', props: { text: 'C++17 Compile Check' } }));
  attach(
    mainWin,
    createWidgetNode('TextColored', mainWin.id, {
      label: 'Status',
      props: { text: 'UTF-8 · Status OK', color: { r: 0.35, g: 0.85, b: 0.55, a: 1.0 } },
    }),
  );
  attach(
    mainWin,
    createWidgetNode('TextWrapped', mainWin.id, {
      label: 'Summary',
      props: { text: 'Verifies all 35 supported Dear ImGui elements compile cleanly under C++17.' },
    }),
  );
  attach(mainWin, createWidgetNode('BulletText', mainWin.id, { label: 'Bullet', props: { text: 'Bullet entry' } }));

  // Buttons + SameLine + Layout primitives
  attach(mainWin, createWidgetNode('Button', mainWin.id, { label: 'Apply' }));
  attach(mainWin, createWidgetNode('SameLine', mainWin.id, { label: 'SameLine', props: { offsetFromStartX: 0, spacing: 8 } }));
  attach(mainWin, createWidgetNode('Button', mainWin.id, { label: 'Cancel', props: { disabled: true } }));
  attach(mainWin, createWidgetNode('Spacing', mainWin.id, { label: 'Spacing' }));
  attach(mainWin, createWidgetNode('Dummy', mainWin.id, { label: 'Dummy', props: { size: { x: 12, y: 8 } } }));

  // CollapsingHeader with interactive controls
  const section = attach(
    mainWin,
    createWidgetNode('CollapsingHeader', mainWin.id, {
      label: 'Controls',
      props: { defaultOpen: true },
    }),
  );
  attach(section, createWidgetNode('Checkbox', section.id, { label: 'Enable FX', cppVarName: 'enable_fx' }));
  attach(
    section,
    createWidgetNode('RadioButton', section.id, {
      label: 'Low',
      props: { radioGroup: 'quality', radioValue: 0 },
    }),
  );
  attach(
    section,
    createWidgetNode('RadioButton', section.id, {
      label: 'High',
      props: { radioGroup: 'quality', radioValue: 1 },
    }),
  );
  attach(
    section,
    createWidgetNode('SliderFloat', section.id, {
      label: 'Exposure',
      cppVarName: 'exposure',
      props: { value: 1.25, min: 0.1, max: 4.0, format: '%.2f' },
    }),
  );
  attach(
    section,
    createWidgetNode('SliderInt', section.id, {
      label: 'Samples',
      cppVarName: 'samples',
      props: { value: 4, min: 1, max: 16, format: '%d' },
    }),
  );
  attach(
    section,
    createWidgetNode('DragFloat', section.id, {
      label: 'Scale',
      cppVarName: 'scale_factor',
      props: { value: 1.0, speed: 0.05, min: 0.1, max: 10.0, format: '%.2f' },
    }),
  );
  attach(
    section,
    createWidgetNode('InputText', section.id, {
      label: 'Asset Name',
      cppVarName: 'asset_name',
      props: { inputValue: 'hero_mesh', hint: 'Enter name...', maxLength: 128 },
    }),
  );
  attach(
    section,
    createWidgetNode('InputTextMultiline', section.id, {
      label: 'Notes',
      cppVarName: 'asset_notes',
      props: { inputValue: 'Line 1\nLine 2', size: { x: 0, y: 64 }, maxLength: 256 },
    }),
  );
  attach(
    section,
    createWidgetNode('Combo', section.id, {
      label: 'Backend',
      cppVarName: 'backend_idx',
      props: { items: ['Vulkan', 'Metal', 'DX12'], selectedIndex: 0 },
    }),
  );
  attach(
    section,
    createWidgetNode('ColorEdit4', section.id, {
      label: 'Tint',
      cppVarName: 'tint_rgba',
      props: { color: { r: 0.25, g: 0.65, b: 0.95, a: 1.0 } },
    }),
  );
  attach(
    section,
    createWidgetNode('ProgressBar', section.id, {
      label: 'Load',
      props: { fraction: 0.72, overlay: '72%', size: { x: -1, y: 0 } },
    }),
  );
  attach(
    section,
    createWidgetNode('PlotLines', section.id, {
      label: 'FrameMs',
      cppVarName: 'frame_ms',
      props: { plotValues: [6.2, 6.8, 6.5, 7.1, 6.4], scaleMin: 0, scaleMax: 16, overlay: '6.6 ms', size: { x: 0, y: 48 } },
    }),
  );
  attach(
    section,
    createWidgetNode('Selectable', section.id, {
      label: 'Selected Row',
      cppVarName: 'row_selected',
      props: { checked: true },
    }),
  );
  attach(
    section,
    createWidgetNode('Image', section.id, {
      label: 'Preview Texture',
      cppVarName: 'preview_tex',
      props: {
        textureId: 'tex_viewport_color',
        width: 192,
        height: 108,
        uv0: { x: 0, y: 0 },
        uv1: { x: 1, y: 1 },
      },
    }),
  );
  attach(
    section,
    createWidgetNode('CustomCode', section.id, {
      label: 'Custom Hint',
      props: { code: 'ImGui::TextDisabled("CustomCode verified");' },
    }),
  );

  // TreeNode, Child, Group, TabBar/TabItem, Table
  const tree = attach(mainWin, createWidgetNode('TreeNode', mainWin.id, { label: 'Hierarchy', props: { defaultOpen: true } }));
  const group = attach(tree, createWidgetNode('Group', tree.id, { label: 'GroupBox' }));
  attach(group, createWidgetNode('Text', group.id, { label: 'GroupedText', props: { text: 'Inside Group' } }));

  const child = attach(
    mainWin,
    createWidgetNode('Child', mainWin.id, {
      label: 'ScrollRegion',
      props: { size: { x: 0, y: 100 }, border: true },
    }),
  );
  attach(child, createWidgetNode('Text', child.id, { label: 'ChildLine', props: { text: 'Inside Child' } }));

  const tabBar = attach(mainWin, createWidgetNode('TabBar', mainWin.id, { label: 'InspectorTabs' }));
  const tab1 = attach(tabBar, createWidgetNode('TabItem', tabBar.id, { label: 'Metrics' }));
  const table = attach(
    tab1,
    createWidgetNode('Table', tab1.id, {
      label: 'MetricsTable',
      props: { columns: ['Metric', 'Value'], tableBorders: true, tableRowBg: true, tableResizable: true },
    }),
  );
  attach(table, createWidgetNode('Text', table.id, { label: 'RowKey', props: { text: 'FPS' } }));
  attach(table, createWidgetNode('Text', table.id, { label: 'RowVal', props: { text: '144' } }));

  // Nested PopupModal inside Window
  const nestedModal = attach(
    mainWin,
    createWidgetNode('PopupModal', mainWin.id, {
      label: 'Confirm Export',
      cppVarName: 'confirm_export_open',
      props: { openByDefault: false, size: { x: 320, y: 160 } },
    }),
  );
  attach(nestedModal, createWidgetNode('Text', nestedModal.id, { label: 'ModalMsg', props: { text: 'Proceed with export?' } }));

  // Top-level root PopupModal
  const rootModal = register(
    createWidgetNode('PopupModal', '', {
      id: 'modal_root_verify',
      label: 'Global Alert',
      cppVarName: 'global_alert_open',
      props: { openByDefault: false },
    }),
  );
  project.rootWindowIds.push(rootModal.id);
  attach(rootModal, createWidgetNode('Button', rootModal.id, { label: 'Close' }));

  // Verify coverage of all 35 PALETTE_CATALOG NodeTypes
  const presentTypes = new Set(Object.values(project.nodes).map((n) => n.type));
  const missingTypes = PALETTE_CATALOG.map((item) => item.type).filter((t) => !presentTypes.has(t));
  if (missingTypes.length > 0) {
    throw new Error(
      `All-35 verification project is missing NodeTypes: ${missingTypes.join(', ')}`,
    );
  }

  return project;
}

function resolveImGuiDir(explicitDir) {
  const candidates = [
    explicitDir,
    path.join(rootDir, '.imgui-cache'),
    path.join(rootDir, 'third_party', 'imgui'),
    '/tmp/imgui',
  ].filter(Boolean);

  for (const dir of candidates) {
    const resolved = path.resolve(dir);
    if (fs.existsSync(path.join(resolved, 'imgui.h'))) {
      return resolved;
    }
  }
  return null;
}

function resolveCompiler(explicitCompiler) {
  const candidates = explicitCompiler ? [explicitCompiler] : ['g++', 'clang++'];
  for (const bin of candidates) {
    const check = spawnSync(bin, ['--version'], { stdio: 'pipe' });
    if (!check.error && check.status === 0) {
      return bin;
    }
  }
  return null;
}

function buildCompileHarness(generatedCpp) {
  return [
    generatedCpp.trimEnd(),
    '',
    '// Verification harness instantiating all generated symbols',
    'void ImGuiLiveStudioCompileCheckHarness() {',
    '    AppState state{};',
    '    ApplyCustomStyle();',
    '    RenderUI(state);',
    '}',
    '',
  ].join('\n');
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const { codegen, presets, defaults } = await loadStudioModules();
  const { generateCppCode } = codegen;
  const { PROJECT_TEMPLATES } = presets;

  const targets = [
    ...PROJECT_TEMPLATES.map((tpl) => ({
      name: `template_${tpl.id}`,
      project: tpl.build(),
      includeAllStyleFields: tpl.id === 'style-showcase',
    })),
    {
      name: 'all_35_elements_full_style',
      project: buildAll35ElementsProject(defaults),
      includeAllStyleFields: true,
    },
  ];

  const shouldCleanup = !opts.outDir;
  const workDir = opts.outDir
    ? path.resolve(opts.outDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'imgui-live-studio-cpp-'));
  fs.mkdirSync(workDir, { recursive: true });

  try {
    const generatedFiles = [];
    for (const target of targets) {
      const cpp = generateCppCode(target.project, {
        includeHeaders: true,
        includeState: true,
        includeStyle: true,
        includeAllStyleFields: target.includeAllStyleFields,
        includeRenderFn: true,
      });
      if (!cpp.includes('inline void RenderUI(AppState& state)')) {
        throw new Error(`Generated C++ for ${target.name} is missing RenderUI().`);
      }
      const filePath = path.join(workDir, `${target.name}.cpp`);
      fs.writeFileSync(filePath, buildCompileHarness(cpp), 'utf8');
      generatedFiles.push({ name: target.name, filePath, bytes: Buffer.byteLength(cpp, 'utf8') });
    }

    if (opts.generateOnly) {
      for (const item of generatedFiles) {
        console.log(`[OK:generate] ${item.name} (${item.bytes} bytes) -> ${item.filePath}`);
      }
      console.log(
        `Generated ${generatedFiles.length} C++17 translation units (4 templates + all 35 elements).`,
      );
      return;
    }

    const imguiDir = resolveImGuiDir(opts.imguiDir);
    if (!imguiDir) {
      console.error(
        [
          'ERROR: Could not locate Dear ImGui headers (imgui.h).',
          'Clone a pinned Dear ImGui release and pass IMGUI_DIR or --imgui-dir:',
          '  git clone --depth 1 --branch v1.91.9 https://github.com/ocornut/imgui.git .imgui-cache',
          '  IMGUI_DIR=.imgui-cache npm run verify:cpp',
        ].join('\n'),
      );
      process.exit(1);
    }

    const compiler = resolveCompiler(opts.compiler);
    if (!compiler) {
      console.error(
        'ERROR: No C++17 compiler found (tried g++ and clang++). Set CXX or --compiler.',
      );
      process.exit(1);
    }

    console.log(`Using compiler: ${compiler}`);
    console.log(`Using Dear ImGui headers: ${imguiDir}`);

    for (const item of generatedFiles) {
      const args = [
        '-std=c++17',
        '-fsyntax-only',
        '-Wall',
        '-Wextra',
        '-Werror',
        '-I',
        imguiDir,
        item.filePath,
      ];
      const result = spawnSync(compiler, args, { stdio: 'pipe', encoding: 'utf8' });
      if (result.status !== 0) {
        console.error(`[FAIL] ${item.name}`);
        if (result.stderr) console.error(result.stderr.trim());
        if (result.stdout) console.error(result.stdout.trim());
        process.exit(1);
      }
      console.log(`[PASS] ${item.name} (${item.bytes} bytes)`);
    }

    console.log(
      `All ${generatedFiles.length} C++17 translation units compiled cleanly against Dear ImGui.`,
    );
  } finally {
    if (shouldCleanup) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

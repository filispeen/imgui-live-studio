import {
  createStylePreset,
  createWidgetNode,
  createWindowNode,
  DEFAULT_VIEWPORT,
  rgba,
} from '../model/defaults';
import {
  type ImGuiStylePresetId,
  type ImGuiWidgetNode,
  type ImGuiWindowNode,
  type ProjectState,
  type SceneNode,
  SCHEMA_VERSION,
  type WidgetType,
} from '../model/types';

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  stylePreset: ImGuiStylePresetId;
  build: () => ProjectState;
}

class SceneBuilder {
  private readonly nodes: Record<string, SceneNode> = {};
  private readonly rootWindowIds: string[] = [];

  public addWindow(
    id: string,
    label: string,
    pos: { x: number; y: number },
    size: { x: number; y: number },
    flags?: Partial<ImGuiWindowNode['flags']>,
  ): ImGuiWindowNode {
    const win = createWindowNode({ id, label, pos, size, flags: flags ? { ...createWindowNode().flags, ...flags } : undefined });
    this.nodes[win.id] = win;
    this.rootWindowIds.push(win.id);
    return win;
  }

  public addWidget(
    parentId: string,
    type: WidgetType,
    id: string,
    label: string,
    props?: Partial<ImGuiWidgetNode['props']>,
    cppVarName?: string,
  ): ImGuiWidgetNode {
    const widget = createWidgetNode(type, parentId, { id, label, props, cppVarName });
    this.nodes[widget.id] = widget;
    const parent = this.nodes[parentId];
    if (parent) {
      parent.children.push(widget.id);
    }
    return widget;
  }

  public finish(name: string, stylePreset: ImGuiStylePresetId, selectedId?: string): ProjectState {
    return {
      schemaVersion: SCHEMA_VERSION,
      name,
      rootWindowIds: [...this.rootWindowIds],
      nodes: { ...this.nodes },
      selectedId: selectedId ?? this.rootWindowIds[0] ?? null,
      style: createStylePreset(stylePreset),
      viewport: { ...DEFAULT_VIEWPORT, pan: { ...DEFAULT_VIEWPORT.pan } },
    };
  }
}

export function buildDebugTelemetryTemplate(): ProjectState {
  const b = new SceneBuilder();

  const w1 = b.addWindow('win_perf', 'Engine Diagnostics', { x: 32, y: 28 }, { x: 376, y: 468 }, { menuBar: true });
  b.addWidget(w1.id, 'TextColored', 'w_hdr_txt', 'BuildStatus', {
    text: 'Vulkan 1.3 · 144.0 FPS (6.94 ms)',
    color: rgba(0.45, 0.85, 0.62, 1),
  });
  b.addWidget(w1.id, 'PlotLines', 'w_plot_ft', 'FrameTime', {
    plotValues: [6.8, 7.1, 6.9, 6.7, 7.4, 8.2, 7.0, 6.8, 6.6, 7.2, 6.9, 6.8, 6.7, 7.0],
    scaleMin: 4.0,
    scaleMax: 12.0,
    size: { x: 0, y: 54 },
    overlay: '6.94 ms avg',
  }, 'frame_times');
  b.addWidget(w1.id, 'ProgressBar', 'w_vram_bar', 'VRAM', {
    fraction: 0.68,
    overlay: 'VRAM 5.4 / 8.0 GB (68%)',
  });
  b.addWidget(w1.id, 'Separator', 'w_sep1', 'Separator');

  const hdr = b.addWidget(w1.id, 'CollapsingHeader', 'w_hdr_render', 'Renderer Settings', { defaultOpen: true });
  b.addWidget(hdr.id, 'Checkbox', 'w_vsync', 'Enable VSync', { checked: true }, 'enable_vsync');
  b.addWidget(hdr.id, 'SameLine', 'w_sl1', 'SameLine');
  b.addWidget(hdr.id, 'Checkbox', 'w_wire', 'Wireframe', { checked: false }, 'wireframe_mode');
  b.addWidget(hdr.id, 'SliderFloat', 'w_scale', 'Render Scale', {
    value: 1.0,
    min: 0.5,
    max: 2.0,
    format: '%.2fx',
  }, 'render_scale');
  b.addWidget(hdr.id, 'Combo', 'w_aa', 'Anti-Aliasing', {
    items: ['None', 'FXAA', 'MSAA 4x', 'TAA'],
    selectedIndex: 3,
  }, 'aa_mode');
  b.addWidget(hdr.id, 'ColorEdit4', 'w_clear', 'Clear Color', {
    color: rgba(0.11, 0.14, 0.2, 1.0),
  }, 'clear_color');

  b.addWidget(w1.id, 'Spacing', 'w_sp1', 'Spacing');
  b.addWidget(w1.id, 'Button', 'w_btn_cap', 'Capture Frame');
  b.addWidget(w1.id, 'SameLine', 'w_sl2', 'SameLine');
  b.addWidget(w1.id, 'Button', 'w_btn_rst', 'Reset Counters');

  const w2 = b.addWindow('win_scene', 'Quick Inspector', { x: 432, y: 28 }, { x: 312, y: 316 });
  b.addWidget(w2.id, 'InputText', 'w_ent_name', 'Entity', {
    inputValue: 'MainCamera',
    hint: 'Entity name...',
  }, 'entity_name');
  b.addWidget(w2.id, 'DragFloat', 'w_fov', 'Field of View', {
    value: 60.0,
    min: 30.0,
    max: 120.0,
    speed: 0.25,
    format: '%.1f deg',
  }, 'camera_fov');

  const tbl = b.addWidget(w2.id, 'Table', 'w_tbl_stats', 'DrawStats', {
    columns: ['Pass', 'Calls', 'Time'],
    tableBorders: true,
    tableRowBg: true,
    tableResizable: true,
  });
  b.addWidget(tbl.id, 'Text', 'w_t_r1c1', 'Pass1', { text: 'ShadowMap' });
  b.addWidget(tbl.id, 'Text', 'w_t_r1c2', 'Calls1', { text: '142' });
  b.addWidget(tbl.id, 'Text', 'w_t_r1c3', 'Time1', { text: '1.2 ms' });
  b.addWidget(tbl.id, 'Text', 'w_t_r2c1', 'Pass2', { text: 'GBuffer' });
  b.addWidget(tbl.id, 'Text', 'w_t_r2c2', 'Calls2', { text: '418' });
  b.addWidget(tbl.id, 'Text', 'w_t_r2c3', 'Time2', { text: '2.8 ms' });
  b.addWidget(tbl.id, 'Text', 'w_t_r3c1', 'Pass3', { text: 'PostFX' });
  b.addWidget(tbl.id, 'Text', 'w_t_r3c2', 'Calls3', { text: '24' });
  b.addWidget(tbl.id, 'Text', 'w_t_r3c3', 'Time3', { text: '0.9 ms' });

  return b.finish('Engine Diagnostics Overlay', 'Midnight', w1.id);
}

export function buildGameSettingsTemplate(): ProjectState {
  const b = new SceneBuilder();
  const win = b.addWindow('win_settings', 'Game Settings', { x: 48, y: 32 }, { x: 440, y: 420 });

  const tabBar = b.addWidget(win.id, 'TabBar', 'tb_settings', 'SettingsTabs');

  const tabGfx = b.addWidget(tabBar.id, 'TabItem', 'tab_gfx', 'Graphics');
  b.addWidget(tabGfx.id, 'Combo', 's_res', 'Resolution', {
    items: ['1920x1080', '2560x1440', '3840x2160'],
    selectedIndex: 1,
  }, 'resolution_idx');
  b.addWidget(tabGfx.id, 'SliderInt', 's_fps', 'FPS Cap', { value: 144, min: 30, max: 360, format: '%d fps' }, 'fps_cap');
  b.addWidget(tabGfx.id, 'SliderFloat', 's_gamma', 'Gamma', { value: 2.2, min: 1.4, max: 3.0, format: '%.2f' }, 'gamma');
  b.addWidget(tabGfx.id, 'Checkbox', 's_bloom', 'HDR Bloom', { checked: true }, 'hdr_bloom');
  b.addWidget(tabGfx.id, 'Checkbox', 's_rt', 'Ray Traced Reflections', { checked: false }, 'ray_traced_refl');

  const tabAudio = b.addWidget(tabBar.id, 'TabItem', 'tab_audio', 'Audio');
  b.addWidget(tabAudio.id, 'SliderFloat', 's_master', 'Master Volume', { value: 0.85, min: 0, max: 1, format: '%.2f' }, 'vol_master');
  b.addWidget(tabAudio.id, 'SliderFloat', 's_music', 'Music', { value: 0.6, min: 0, max: 1, format: '%.2f' }, 'vol_music');
  b.addWidget(tabAudio.id, 'SliderFloat', 's_sfx', 'Effects', { value: 0.9, min: 0, max: 1, format: '%.2f' }, 'vol_sfx');
  b.addWidget(tabAudio.id, 'Separator', 's_asep', 'Separator');
  b.addWidget(tabAudio.id, 'RadioButton', 's_rad_stereo', 'Stereo', { radioGroup: 'output_mix', radioValue: 0, checked: true });
  b.addWidget(tabAudio.id, 'SameLine', 's_asl1', 'SameLine');
  b.addWidget(tabAudio.id, 'RadioButton', 's_rad_head', 'Headphones HRTF', { radioGroup: 'output_mix', radioValue: 1, checked: false });

  const tabCtrl = b.addWidget(tabBar.id, 'TabItem', 'tab_ctrl', 'Controls');
  b.addWidget(tabCtrl.id, 'SliderFloat', 's_sens', 'Mouse Sensitivity', { value: 1.25, min: 0.1, max: 5.0, format: '%.2f' }, 'mouse_sens');
  b.addWidget(tabCtrl.id, 'Checkbox', 's_inv_y', 'Invert Y Axis', { checked: false }, 'invert_y');
  b.addWidget(tabCtrl.id, 'InputText', 's_profile', 'Profile Name', { inputValue: 'Competitive' }, 'profile_name');

  b.addWidget(win.id, 'Separator', 's_footer_sep', 'Separator');
  b.addWidget(win.id, 'Button', 's_apply', 'Apply');
  b.addWidget(win.id, 'SameLine', 's_fsl', 'SameLine');
  b.addWidget(win.id, 'Button', 's_defaults', 'Restore Defaults');

  return b.finish('Game Settings Panel', 'Dark', win.id);
}

export function buildSceneInspectorTemplate(): ProjectState {
  const b = new SceneBuilder();
  const wTree = b.addWindow('win_hierarchy', 'Scene Hierarchy', { x: 32, y: 28 }, { x: 260, y: 420 });
  b.addWidget(wTree.id, 'InputText', 'si_search', 'Filter', { inputValue: '', hint: 'Search nodes...' }, 'node_filter');
  b.addWidget(wTree.id, 'Separator', 'si_sep', 'Separator');

  const rootTree = b.addWidget(wTree.id, 'TreeNode', 'si_root', 'WorldRoot', { defaultOpen: true });
  b.addWidget(rootTree.id, 'Selectable', 'si_sel_cam', 'MainCamera', { checked: true });
  b.addWidget(rootTree.id, 'Selectable', 'si_sel_sun', 'DirectionalLight', { checked: false });

  const subEnv = b.addWidget(rootTree.id, 'TreeNode', 'si_env', 'Environment', { defaultOpen: true });
  b.addWidget(subEnv.id, 'Selectable', 'si_sel_sky', 'AtmosphereSky', { checked: false });
  b.addWidget(subEnv.id, 'Selectable', 'si_sel_ter', 'TerrainMesh', { checked: false });

  const wInsp = b.addWindow('win_inspector', 'Node Inspector', { x: 312, y: 28 }, { x: 380, y: 420 });
  b.addWidget(wInsp.id, 'Text', 'si_active', 'ActiveLabel', { text: 'Selected: MainCamera (Tag: Camera)' });
  b.addWidget(wInsp.id, 'Separator', 'si_sep2', 'Separator');
  const tr = b.addWidget(wInsp.id, 'CollapsingHeader', 'si_tr', 'Transform', { defaultOpen: true });
  b.addWidget(tr.id, 'DragFloat', 'si_pos_x', 'Position X', { value: 0.0, min: -500, max: 500, speed: 0.1 }, 'pos_x');
  b.addWidget(tr.id, 'DragFloat', 'si_pos_y', 'Position Y', { value: 4.5, min: -500, max: 500, speed: 0.1 }, 'pos_y');
  b.addWidget(tr.id, 'DragFloat', 'si_pos_z', 'Position Z', { value: -12.0, min: -500, max: 500, speed: 0.1 }, 'pos_z');

  const logChild = b.addWidget(wInsp.id, 'Child', 'si_log_child', 'ConsoleLog', { size: { x: 0, y: 120 }, border: true });
  b.addWidget(logChild.id, 'BulletText', 'si_l1', 'L1', { text: 'Loaded 14 meshes in 38 ms' });
  b.addWidget(logChild.id, 'BulletText', 'si_l2', 'L2', { text: 'Shadow atlas allocated (2048x2048)' });
  b.addWidget(logChild.id, 'BulletText', 'si_l3', 'L3', { text: 'Shader cache hot-reloaded' });

  return b.finish('Scene Inspector', 'Nordic', wInsp.id);
}

export function buildStyleShowcaseTemplate(): ProjectState {
  const b = new SceneBuilder();
  const win = b.addWindow('win_showcase', 'ImGui Style Showcase', { x: 48, y: 28 }, { x: 460, y: 480 }, { menuBar: true });
  b.addWidget(win.id, 'TextWrapped', 'sc_intro', 'Intro', {
    text: 'Switch presets or tweak padding, rounding, borders, and ImGuiCol_* slots in the right Style tab to preview real-time changes.',
  });
  b.addWidget(win.id, 'Separator', 'sc_s1', 'Separator');
  b.addWidget(win.id, 'Button', 'sc_b1', 'Primary Action');
  b.addWidget(win.id, 'SameLine', 'sc_sl1', 'SameLine');
  b.addWidget(win.id, 'Button', 'sc_b2', 'Secondary');
  b.addWidget(win.id, 'SameLine', 'sc_sl2', 'SameLine');
  b.addWidget(win.id, 'Checkbox', 'sc_chk', 'Active Flag', { checked: true });

  b.addWidget(win.id, 'SliderFloat', 'sc_sf', 'Opacity Blend', { value: 0.78, min: 0, max: 1 });
  b.addWidget(win.id, 'Combo', 'sc_cmb', 'Backend', { items: ['DirectX 12', 'Vulkan', 'Metal', 'OpenGL 4.6'], selectedIndex: 1 });
  b.addWidget(win.id, 'ColorEdit4', 'sc_col', 'Accent Tint', { color: rgba(0.26, 0.59, 0.98, 1) });
  b.addWidget(win.id, 'ProgressBar', 'sc_pb', 'Build Progress', { fraction: 0.84, overlay: '84% Compiled' });
  b.addWidget(win.id, 'InputTextMultiline', 'sc_ml', 'Shader Notes', {
    inputValue: '// PBR lighting pass\nuniform float u_Exposure = 1.15;',
    size: { x: 0, y: 68 },
  });

  return b.finish('ImGui Style Showcase', 'Dark', win.id);
}

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  {
    id: 'debug-telemetry',
    name: 'Debug & Telemetry Overlay',
    description: 'Two-window engine diagnostics layout with frame time plot, VRAM bar, renderer controls, and draw-pass table.',
    stylePreset: 'Midnight',
    build: buildDebugTelemetryTemplate,
  },
  {
    id: 'game-settings',
    name: 'Game Settings Panel',
    description: 'Tabbed Graphics, Audio, and Controls settings menu using TabBar, sliders, combos, and radio groups.',
    stylePreset: 'Dark',
    build: buildGameSettingsTemplate,
  },
  {
    id: 'scene-inspector',
    name: 'Scene Inspector',
    description: 'Editor split with TreeNode world hierarchy, DragFloat transform fields, and bordered Child log panel.',
    stylePreset: 'Nordic',
    build: buildSceneInspectorTemplate,
  },
  {
    id: 'style-showcase',
    name: 'Style Showcase',
    description: 'Comprehensive single-window gallery for evaluating ImGuiStyle rounding, padding, and ImGuiCol_* palettes.',
    stylePreset: 'Dark',
    build: buildStyleShowcaseTemplate,
  },
] as const;

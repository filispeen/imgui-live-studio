import test from 'node:test';
import assert from 'node:assert/strict';
import { createStylePreset, createWidgetNode, createWindowNode } from '../model/defaults';
import type { SceneNode } from '../model/types';
import {
  buildImGuiCssVars,
  groupChildrenIntoRows,
  hexToRgba,
  rgbaToCss,
  rgbaToHex,
} from './imguiStyleVars';
import {
  createEmptyRuntimeState,
  getRuntimeActiveTab,
  getRuntimeBool,
  getRuntimeMenuOpen,
  getRuntimeNumber,
  getRuntimePopupOpen,
} from './runtimeState';

test('buildImGuiCssVars maps Dark, Light, Classic presets accurately and clamps alpha', () => {
  const dark = createStylePreset('Dark');
  const darkVars = buildImGuiCssVars(dark);
  assert.equal(darkVars['--imgui-col-text'], 'rgba(255, 255, 255, 1)');
  assert.equal(darkVars['--imgui-window-padding-x'], '8px');
  assert.equal(darkVars['--imgui-alpha'], '1');

  const light = createStylePreset('Light');
  const lightVars = buildImGuiCssVars(light);
  assert.equal(lightVars['--imgui-col-text'], 'rgba(0, 0, 0, 1)');
  assert.equal(lightVars['--imgui-frame-border-size'], '1px');

  const classic = createStylePreset('Classic');
  const classicVars = buildImGuiCssVars(classic);
  assert.ok(classicVars['--imgui-col-title-bg-active'].startsWith('rgba('));

  // Clamping out-of-range alpha
  const custom = { ...dark, alpha: 1.8 };
  const customVars = buildImGuiCssVars(custom);
  assert.equal(customVars['--imgui-alpha'], '1');
  assert.equal(rgbaToCss({ r: -0.5, g: 0.5, b: 2.0, a: 1.5 }), 'rgba(0, 128, 255, 1)');
});

test('hexToRgba and rgbaToHex round-trip cleanly', () => {
  const c = hexToRgba('#4296fa', 0.8);
  assert.equal(rgbaToHex(c), '#4296fa');
  assert.equal(c.a, 0.8);
});

test('groupChildrenIntoRows groups SameLine siblings into horizontal rows and skips hidden nodes', () => {
  const win = createWindowNode({ id: 'w1', label: 'Win' });
  const b1 = createWidgetNode('Button', win.id, { id: 'b1', label: 'Save' });
  const sl = createWidgetNode('SameLine', win.id, { id: 'sl1', props: { spacing: 12 } });
  const b2 = createWidgetNode('Button', win.id, { id: 'b2', label: 'Cancel' });
  const hidden = createWidgetNode('Text', win.id, { id: 't_hidden', visible: false });
  const t1 = createWidgetNode('Text', win.id, { id: 't1', label: 'Footer' });

  const nodes: Record<string, SceneNode> = {
    [win.id]: win,
    [b1.id]: b1,
    [sl.id]: sl,
    [b2.id]: b2,
    [hidden.id]: hidden,
    [t1.id]: t1,
  };

  const rows = groupChildrenIntoRows([b1.id, sl.id, b2.id, hidden.id, t1.id], nodes);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].isHorizontal, true);
  assert.deepEqual(
    rows[0].items.map((i) => i.nodeId),
    ['b1', 'b2'],
  );
  assert.equal(rows[0].items[1].spacing, 12);
  assert.equal(rows[1].isHorizontal, false);
  assert.deepEqual(
    rows[1].items.map((i) => i.nodeId),
    ['t1'],
  );
});

test('runtime state helpers cleanly resolve interactive overrides for Interact Mode', () => {
  const chk = createWidgetNode('Checkbox', 'w1', { id: 'chk1', props: { checked: false } });
  const slider = createWidgetNode('SliderFloat', 'w1', { id: 'sld1', props: { value: 0.25 } });
  let runtime = createEmptyRuntimeState();

  assert.equal(getRuntimeBool(runtime, chk, false), false);
  assert.equal(getRuntimeNumber(runtime, slider, 0.25), 0.25);
  assert.equal(getRuntimeActiveTab(runtime, 'tb1', ['tab_a', 'tab_b']), 'tab_a');

  runtime = {
    ...runtime,
    booleans: { chk1: true },
    numbers: { sld1: 0.85 },
    activeTabs: { tb1: 'tab_b' },
  };

  assert.equal(getRuntimeBool(runtime, chk, false), true);
  assert.equal(getRuntimeNumber(runtime, slider, 0.25), 0.85);
  assert.equal(getRuntimeActiveTab(runtime, 'tb1', ['tab_a', 'tab_b']), 'tab_b');
});

test('runtime state handles PopupModal openByDefault/toggle and Menu dropdown state', () => {
  const closedModal = createWidgetNode('PopupModal', 'w1', {
    id: 'pm_closed',
    props: { openByDefault: false },
  });
  const openModal = createWidgetNode('PopupModal', 'w1', {
    id: 'pm_open',
    props: { openByDefault: true },
  });
  let runtime = createEmptyRuntimeState();

  assert.equal(getRuntimePopupOpen(runtime, closedModal), false);
  assert.equal(getRuntimePopupOpen(runtime, openModal), true);
  assert.equal(getRuntimeMenuOpen(runtime, 'menu_file'), false);

  runtime = {
    ...runtime,
    openPopups: { pm_closed: true, pm_open: false },
    openMenus: { menu_file: true },
  };

  assert.equal(getRuntimePopupOpen(runtime, closedModal), true);
  assert.equal(getRuntimePopupOpen(runtime, openModal), false);
  assert.equal(getRuntimeMenuOpen(runtime, 'menu_file'), true);
});

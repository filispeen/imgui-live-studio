import type { ProjectState } from '../model/types';
import { parseAndValidateProjectJson } from '../model/validation';

export const PROJECT_STORAGE_KEY = 'imgui_live_studio_project_v1';
export const THEME_STORAGE_KEY = 'imgui_live_studio_theme_v1';
export const CODE_PANEL_STORAGE_KEY = 'imgui_live_studio_code_panel_v1';

export type StudioTheme = 'dark' | 'light';
export type CodePanelDock = 'bottom' | 'right';

export interface CodePanelPreferences {
  layout: CodePanelDock;
  bottomHeight: number;
  rightWidth: number;
}

export const DEFAULT_CODE_PANEL_PREFS: CodePanelPreferences = {
  layout: 'bottom',
  bottomHeight: 240,
  rightWidth: 440,
};

export interface SaveResult {
  ok: boolean;
  error?: string;
}

export function loadSavedProject(): { project: ProjectState | null; warning?: string } {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { project: null };
  }
  try {
    const raw = window.localStorage.getItem(PROJECT_STORAGE_KEY);
    if (!raw) return { project: null };
    const validated = parseAndValidateProjectJson(raw);
    if (!validated.ok) {
      return {
        project: null,
        warning: `Saved local project was invalid (${validated.errors[0]?.message ?? 'schema mismatch'}). Loaded default template instead.`,
      };
    }
    return { project: validated.project };
  } catch {
    return {
      project: null,
      warning: 'Local storage is unavailable in this browser context.',
    };
  }
}

export function saveProjectToStorage(project: ProjectState): SaveResult {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ok: false, error: 'Local storage is not available.' };
  }
  try {
    const serialized = JSON.stringify(project);
    window.localStorage.setItem(PROJECT_STORAGE_KEY, serialized);
    return { ok: true };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
    return {
      ok: false,
      error: isQuota
        ? 'Browser localStorage quota exceeded. Export JSON manually to back up your project.'
        : 'Unable to save to localStorage. Changes remain active in memory.',
    };
  }
}

export function loadSavedStudioTheme(): StudioTheme {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage read errors
  }
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    // Default IDE theme is Dark unless user explicitly prefers light; respect system preference when no saved value
    return 'dark';
  }
  return 'dark';
}

export function saveStudioTheme(theme: StudioTheme): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage write errors
  }
}

export function loadSavedCodePanelPreferences(): CodePanelPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_CODE_PANEL_PREFS };
  try {
    const raw = window.localStorage.getItem(CODE_PANEL_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CODE_PANEL_PREFS };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_CODE_PANEL_PREFS };
    }
    const record = parsed as Record<string, unknown>;
    const layout: CodePanelDock = record.layout === 'right' ? 'right' : 'bottom';
    const bottomHeight =
      typeof record.bottomHeight === 'number' && Number.isFinite(record.bottomHeight)
        ? Math.max(160, Math.min(900, Math.round(record.bottomHeight)))
        : DEFAULT_CODE_PANEL_PREFS.bottomHeight;
    const rightWidth =
      typeof record.rightWidth === 'number' && Number.isFinite(record.rightWidth)
        ? Math.max(280, Math.min(1100, Math.round(record.rightWidth)))
        : DEFAULT_CODE_PANEL_PREFS.rightWidth;
    return { layout, bottomHeight, rightWidth };
  } catch {
    return { ...DEFAULT_CODE_PANEL_PREFS };
  }
}

export function saveCodePanelPreferences(prefs: CodePanelPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CODE_PANEL_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage write errors
  }
}

export function exportProjectJsonString(project: ProjectState): string {
  return JSON.stringify(project, null, 2);
}

export function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

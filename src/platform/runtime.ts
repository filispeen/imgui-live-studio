import { triggerTextDownload } from '../storage/persistence';

interface TauriWindowShape {
  __TAURI_INTERNALS__?: unknown;
  __TAURI__?: unknown;
}

export interface NativeCommandError {
  code?: string;
  message?: string;
}

export type FileSaveOutcome =
  | { status: 'saved'; target: string; native: boolean }
  | { status: 'cancelled'; native: boolean }
  | { status: 'error'; message: string; native: boolean };

export type FileOpenOutcome =
  | { status: 'opened'; content: string; path: string }
  | { status: 'cancelled' }
  | { status: 'unsupported' }
  | { status: 'error'; message: string };

interface NativeSaveResponse {
  saved: boolean;
  path: string | null;
}

interface NativeOpenResponse {
  cancelled: boolean;
  path: string | null;
  content: string | null;
}

export type TauriInvokeFn = <T>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;

export interface PlatformAdapters {
  isTauri: () => boolean;
  invoke: TauriInvokeFn;
  downloadText: (filename: string, content: string, mimeType: string) => void;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const win = window as unknown as TauriWindowShape;
  return Boolean(win.__TAURI_INTERNALS__ || win.__TAURI__);
}

export async function invokeTauriCommand<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error(`Tauri command "${command}" is unavailable outside the desktop runtime.`);
  }
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(command, args);
}

const DEFAULT_ADAPTERS: PlatformAdapters = {
  isTauri: isTauriRuntime,
  invoke: invokeTauriCommand,
  downloadText: triggerTextDownload,
};

export function extractCommandErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'string' && err.trim().length > 0) {
    return err;
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  if (typeof err === 'object' && err !== null) {
    const record = err as NativeCommandError;
    if (typeof record.message === 'string' && record.message.trim().length > 0) {
      return record.code ? `${record.code}: ${record.message}` : record.message;
    }
  }
  return fallback;
}

export async function saveCppFile(
  defaultFileName: string,
  content: string,
  adapters: PlatformAdapters = DEFAULT_ADAPTERS,
): Promise<FileSaveOutcome> {
  if (!adapters.isTauri()) {
    adapters.downloadText(defaultFileName, content, 'text/x-c++src;charset=utf-8');
    return { status: 'saved', target: defaultFileName, native: false };
  }

  try {
    const response = await adapters.invoke<NativeSaveResponse>('save_text_file', {
      request: {
        defaultName: defaultFileName,
        content,
        filterName: 'C++ Source / Header',
        extensions: ['cpp', 'h', 'hpp'],
      },
    });
    if (!response.saved || !response.path) {
      return { status: 'cancelled', native: true };
    }
    return { status: 'saved', target: response.path, native: true };
  } catch (err) {
    return {
      status: 'error',
      message: extractCommandErrorMessage(err, 'Failed to save C++ file.'),
      native: true,
    };
  }
}

export async function saveJsonFile(
  defaultFileName: string,
  content: string,
  adapters: PlatformAdapters = DEFAULT_ADAPTERS,
): Promise<FileSaveOutcome> {
  if (!adapters.isTauri()) {
    adapters.downloadText(defaultFileName, content, 'application/json;charset=utf-8');
    return { status: 'saved', target: defaultFileName, native: false };
  }

  try {
    const response = await adapters.invoke<NativeSaveResponse>('save_text_file', {
      request: {
        defaultName: defaultFileName,
        content,
        filterName: 'ImGui Live Studio Project',
        extensions: ['json'],
      },
    });
    if (!response.saved || !response.path) {
      return { status: 'cancelled', native: true };
    }
    return { status: 'saved', target: response.path, native: true };
  } catch (err) {
    return {
      status: 'error',
      message: extractCommandErrorMessage(err, 'Failed to save JSON project file.'),
      native: true,
    };
  }
}

export async function openNativeJsonFile(
  adapters: PlatformAdapters = DEFAULT_ADAPTERS,
): Promise<FileOpenOutcome> {
  if (!adapters.isTauri()) {
    return { status: 'unsupported' };
  }

  try {
    const response = await adapters.invoke<NativeOpenResponse>('open_json_file');
    if (response.cancelled || response.content === null || response.path === null) {
      return { status: 'cancelled' };
    }
    return { status: 'opened', content: response.content, path: response.path };
  } catch (err) {
    return {
      status: 'error',
      message: extractCommandErrorMessage(err, 'Failed to open JSON project file.'),
    };
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractCommandErrorMessage,
  isTauriRuntime,
  openNativeCppFile,
  openNativeJsonFile,
  type PlatformAdapters,
  saveCodeFile,
  saveCppFile,
  saveJsonFile,
  savePythonFile,
  saveRustFile,
} from './runtime';

test('isTauriRuntime returns false in Node and plain browser contexts', () => {
  assert.equal(isTauriRuntime(), false);
});

test('saveCppFile, saveRustFile, savePythonFile, and saveJsonFile fall back to browser download outside Tauri', async () => {
  const downloads: Array<{ filename: string; content: string; mimeType: string }> = [];
  const adapters: PlatformAdapters = {
    isTauri: () => false,
    invoke: async () => {
      throw new Error('should not invoke Tauri command');
    },
    downloadText: (filename, content, mimeType) => {
      downloads.push({ filename, content, mimeType });
    },
  };

  const cppRes = await saveCppFile('ui.cpp', '// cpp', adapters);
  assert.deepEqual(cppRes, { status: 'saved', target: 'ui.cpp', native: false });

  const rsRes = await saveRustFile('ui.rs', '// rust', adapters);
  assert.deepEqual(rsRes, { status: 'saved', target: 'ui.rs', native: false });

  const pyRes = await savePythonFile('ui.py', '# python', adapters);
  assert.deepEqual(pyRes, { status: 'saved', target: 'ui.py', native: false });

  const jsonRes = await saveJsonFile('project.json', '{}', adapters);
  assert.deepEqual(jsonRes, { status: 'saved', target: 'project.json', native: false });

  assert.equal(downloads.length, 4);
  assert.equal(downloads[0].mimeType, 'text/x-c++src;charset=utf-8');
  assert.equal(downloads[1].mimeType, 'text/x-rustsrc;charset=utf-8');
  assert.equal(downloads[2].mimeType, 'text/x-python;charset=utf-8');
  assert.equal(downloads[3].mimeType, 'application/json;charset=utf-8');

  const openJsonRes = await openNativeJsonFile(adapters);
  assert.deepEqual(openJsonRes, { status: 'unsupported' });

  const openCppRes = await openNativeCppFile(adapters);
  assert.deepEqual(openCppRes, { status: 'unsupported' });
});

test('saveCodeFile, openNativeJsonFile, and openNativeCppFile use Tauri IPC and handle cancel and structured errors', async () => {
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
  const adapters: PlatformAdapters = {
    isTauri: () => true,
    invoke: async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
      calls.push({ command, args });
      if (command === 'save_text_file') {
        const req = (args?.request ?? {}) as { defaultName?: string; extensions?: string[] };
        if (req.defaultName === 'cancel.cpp') {
          return { saved: false, path: null } as T;
        }
        if (req.defaultName === 'fail.cpp') {
          throw { code: 'WRITE_FAILED', message: 'Disk full' };
        }
        return { saved: true, path: `/tmp/${req.defaultName ?? 'file.txt'}` } as T;
      }
      if (command === 'open_json_file') {
        return { cancelled: false, path: '/tmp/proj.json', content: '{"schemaVersion":1}' } as T;
      }
      if (command === 'open_cpp_file') {
        return {
          cancelled: false,
          path: '/tmp/panel.cpp',
          content: 'ImGui::Begin("Imported"); ImGui::End();',
        } as T;
      }
      throw new Error(`Unexpected command ${command}`);
    },
    downloadText: () => {
      throw new Error('should not trigger browser download in Tauri');
    },
  };

  const ok = await saveCppFile('panel.cpp', 'int x = 1;', adapters);
  assert.deepEqual(ok, { status: 'saved', target: '/tmp/panel.cpp', native: true });

  const okRs = await saveCodeFile('rust', 'panel.rs', 'use imgui::*;', adapters);
  assert.deepEqual(okRs, { status: 'saved', target: '/tmp/panel.rs', native: true });

  const okPy = await saveCodeFile('python', 'panel.py', 'from imgui_bundle import imgui', adapters);
  assert.deepEqual(okPy, { status: 'saved', target: '/tmp/panel.py', native: true });

  const cancelled = await saveCppFile('cancel.cpp', 'int x = 1;', adapters);
  assert.deepEqual(cancelled, { status: 'cancelled', native: true });

  const failed = await saveCppFile('fail.cpp', 'int x = 1;', adapters);
  assert.deepEqual(failed, {
    status: 'error',
    message: 'WRITE_FAILED: Disk full',
    native: true,
  });

  const openedJson = await openNativeJsonFile(adapters);
  assert.deepEqual(openedJson, {
    status: 'opened',
    path: '/tmp/proj.json',
    content: '{"schemaVersion":1}',
  });

  const openedCpp = await openNativeCppFile(adapters);
  assert.deepEqual(openedCpp, {
    status: 'opened',
    path: '/tmp/panel.cpp',
    content: 'ImGui::Begin("Imported"); ImGui::End();',
  });

  assert.equal(calls.length, 7);
  const rustReq = (calls[1].args?.request ?? {}) as { extensions?: string[] };
  assert.deepEqual(rustReq.extensions, ['rs']);
  const pyReq = (calls[2].args?.request ?? {}) as { extensions?: string[] };
  assert.deepEqual(pyReq.extensions, ['py']);

  assert.equal(
    extractCommandErrorMessage({ code: 'PATH_TRAVERSAL', message: 'Blocked' }, 'fallback'),
    'PATH_TRAVERSAL: Blocked',
  );
});

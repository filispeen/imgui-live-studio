import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractCommandErrorMessage,
  isTauriRuntime,
  openNativeJsonFile,
  type PlatformAdapters,
  saveCppFile,
  saveJsonFile,
} from './runtime';

test('isTauriRuntime returns false in Node and plain browser contexts', () => {
  assert.equal(isTauriRuntime(), false);
});

test('saveCppFile and saveJsonFile fall back to browser download outside Tauri', async () => {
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

  const jsonRes = await saveJsonFile('project.json', '{}', adapters);
  assert.deepEqual(jsonRes, { status: 'saved', target: 'project.json', native: false });

  assert.equal(downloads.length, 2);
  assert.equal(downloads[0].mimeType, 'text/x-c++src;charset=utf-8');
  assert.equal(downloads[1].mimeType, 'application/json;charset=utf-8');

  const openRes = await openNativeJsonFile(adapters);
  assert.deepEqual(openRes, { status: 'unsupported' });
});

test('saveCppFile and openNativeJsonFile use Tauri IPC and handle cancel and structured errors', async () => {
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
  const adapters: PlatformAdapters = {
    isTauri: () => true,
    invoke: async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
      calls.push({ command, args });
      if (command === 'save_text_file') {
        const req = (args?.request ?? {}) as { defaultName?: string };
        if (req.defaultName === 'cancel.cpp') {
          return { saved: false, path: null } as T;
        }
        if (req.defaultName === 'fail.cpp') {
          throw { code: 'WRITE_FAILED', message: 'Disk full' };
        }
        return { saved: true, path: '/tmp/panel.cpp' } as T;
      }
      if (command === 'open_json_file') {
        return { cancelled: false, path: '/tmp/proj.json', content: '{"schemaVersion":1}' } as T;
      }
      throw new Error(`Unexpected command ${command}`);
    },
    downloadText: () => {
      throw new Error('should not trigger browser download in Tauri');
    },
  };

  const ok = await saveCppFile('panel.cpp', 'int x = 1;', adapters);
  assert.deepEqual(ok, { status: 'saved', target: '/tmp/panel.cpp', native: true });

  const cancelled = await saveCppFile('cancel.cpp', 'int x = 1;', adapters);
  assert.deepEqual(cancelled, { status: 'cancelled', native: true });

  const failed = await saveCppFile('fail.cpp', 'int x = 1;', adapters);
  assert.deepEqual(failed, {
    status: 'error',
    message: 'WRITE_FAILED: Disk full',
    native: true,
  });

  const opened = await openNativeJsonFile(adapters);
  assert.deepEqual(opened, {
    status: 'opened',
    path: '/tmp/proj.json',
    content: '{"schemaVersion":1}',
  });

  assert.equal(calls.length, 4);
  assert.equal(
    extractCommandErrorMessage({ code: 'PATH_TRAVERSAL', message: 'Blocked' }, 'fallback'),
    'PATH_TRAVERSAL: Blocked',
  );
});

#!/usr/bin/env node
/**
 * Captures reproducible documentation screenshots of ImGui Live Studio
 * against a local `vite preview` build (or a provided --url / SCREENSHOT_URL).
 *
 * Output files (1440x900 @ 2x DPR):
 *   - docs/screenshots/studio-edit-mode.png
 *   - docs/screenshots/style-editor.png
 *   - docs/screenshots/interact-mode.png
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT_DIR, 'docs', 'screenshots');
const DEFAULT_PORT = 4173;
const VIEWPORT = { width: 1440, height: 900 };
const DEVICE_SCALE_FACTOR = 2;

function parseArgs(argv) {
  let url = process.env.SCREENSHOT_URL || null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url' && argv[i + 1]) {
      url = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--url=')) {
      url = arg.slice('--url='.length);
    }
  }
  return { url };
}

async function waitForHttp(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server not ready yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

function startPreviewServer(port) {
  const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error('dist/index.html not found. Run "npm run build" before capturing screenshots.');
  }

  const viteBin = path.join(
    ROOT_DIR,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'vite.cmd' : 'vite',
  );

  const child = spawn(
    viteBin,
    ['preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  child.on('exit', (code) => {
    if (code && code !== 0 && !child.killed) {
      console.error(`vite preview exited unexpectedly (${code}): ${stderr}`);
    }
  });

  return child;
}

async function stopPreviewServer(child) {
  if (!child || child.exitCode !== null) return;

  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited
      }
      resolve();
    }, 3000);

    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });

    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

/**
 * Shared Playwright scenario executed on a fresh 1440x900 @2x page.
 * Kept self-contained so it can run via either the `playwright` Node API
 * or `playwright-cli run-code`.
 */
async function captureScenario(page, targetUrl, outputDir) {
  const shotPath = (name) => path.join(outputDir, name);

  // 1. Studio Edit Mode (default dark workspace + Engine Diagnostics + C++17 output)
  await page.goto(targetUrl, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    window.localStorage.clear();
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="imgui-canvas-surface"]');
  await page.waitForSelector('[data-testid="cpp-code-preview"]');
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.waitForTimeout(350);
  await page.screenshot({ path: shotPath('studio-edit-mode.png'), type: 'png' });

  // 2. Style Editor tab with changed preset (Nordic) and rounded windows on live canvas
  await page.getByRole('tab', { name: 'Style' }).click();
  await page.getByRole('button', { name: 'Nordic', exact: true }).click();
  await page.evaluate(() => {
    const slider = document.getElementById('style-winround');
    if (slider instanceof HTMLInputElement) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(slider, '10');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: shotPath('style-editor.png'), type: 'png' });

  // 3. Interact Mode with Game Settings Panel template & interactive widget updates
  await page.getByRole('button', { name: 'Templates' }).click();
  await page.getByRole('button', { name: 'Load Template' }).nth(1).click();
  await page.waitForTimeout(200);
  await page.getByRole('tab', { name: 'Properties' }).click();
  await page.getByRole('button', { name: 'Interact', exact: true }).click();
  await page.waitForTimeout(200);
  const canvas = page.locator('[data-testid="imgui-canvas-surface"]');
  const audioTab = canvas.getByRole('tab', { name: 'Audio' });
  if ((await audioTab.count()) > 0) {
    await audioTab.first().click();
  }
  const hrtfLabel = canvas.getByText('Headphones HRTF', { exact: true });
  if ((await hrtfLabel.count()) > 0) {
    await hrtfLabel.first().click();
  }
  await page.waitForTimeout(350);
  await page.screenshot({ path: shotPath('interact-mode.png'), type: 'png' });
}

async function tryRunWithPlaywrightPackage(targetUrl) {
  const pkgName = 'playwright';
  let pw;
  try {
    pw = await import(pkgName);
  } catch {
    return false;
  }

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: DEVICE_SCALE_FACTOR,
    });
    const page = await context.newPage();
    await captureScenario(page, targetUrl, OUTPUT_DIR);
  } finally {
    await browser.close();
  }
  return true;
}

function tryRunWithPlaywrightCli(targetUrl) {
  const check = spawnSync('which', ['playwright-cli'], { encoding: 'utf8' });
  if (check.status !== 0) {
    return false;
  }

  const session = `shots-${process.pid}`;
  const runCli = (args) => {
    const res = spawnSync('playwright-cli', [`-s=${session}`, ...args], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    if (res.status !== 0) {
      throw new Error(
        `playwright-cli ${args[0]} failed (${res.status}): ${res.stderr || res.stdout}`,
      );
    }
    return res.stdout;
  };

  try {
    runCli(['open', '--browser=chromium', targetUrl]);

    const code = `async (page) => {
      const browser = page.context().browser();
      const context = await browser.newContext({
        viewport: ${JSON.stringify(VIEWPORT)},
        deviceScaleFactor: ${DEVICE_SCALE_FACTOR},
      });
      const shotPage = await context.newPage();
      const outDir = ${JSON.stringify(OUTPUT_DIR)};
      const target = ${JSON.stringify(targetUrl)};
      try {
        await shotPage.goto(target, { waitUntil: 'networkidle' });
        await shotPage.evaluate(() => window.localStorage.clear());
        await shotPage.reload({ waitUntil: 'networkidle' });
        await shotPage.waitForSelector('[data-testid="imgui-canvas-surface"]');
        await shotPage.waitForSelector('[data-testid="cpp-code-preview"]');
        await shotPage.evaluate(() => document.fonts && document.fonts.ready);
        await shotPage.waitForTimeout(350);
        await shotPage.screenshot({ path: outDir + '/studio-edit-mode.png', type: 'png' });

        await shotPage.getByRole('tab', { name: 'Style' }).click();
        await shotPage.getByRole('button', { name: 'Nordic', exact: true }).click();
        await shotPage.evaluate(() => {
          const slider = document.getElementById('style-winround');
          if (slider instanceof HTMLInputElement) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            setter?.call(slider, '10');
            slider.dispatchEvent(new Event('input', { bubbles: true }));
            slider.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
        await shotPage.waitForTimeout(300);
        await shotPage.screenshot({ path: outDir + '/style-editor.png', type: 'png' });

        await shotPage.getByRole('button', { name: 'Templates' }).click();
        await shotPage.getByRole('button', { name: 'Load Template' }).nth(1).click();
        await shotPage.waitForTimeout(200);
        await shotPage.getByRole('tab', { name: 'Properties' }).click();
        await shotPage.getByRole('button', { name: 'Interact', exact: true }).click();
        await shotPage.waitForTimeout(200);
        const canvas = shotPage.locator('[data-testid="imgui-canvas-surface"]');
        const audioTab = canvas.getByRole('tab', { name: 'Audio' });
        if ((await audioTab.count()) > 0) {
          await audioTab.first().click();
        }
        const hrtfLabel = canvas.getByText('Headphones HRTF', { exact: true });
        if ((await hrtfLabel.count()) > 0) {
          await hrtfLabel.first().click();
        }
        await shotPage.waitForTimeout(350);
        await shotPage.screenshot({ path: outDir + '/interact-mode.png', type: 'png' });
      } finally {
        await context.close();
      }
    }`;

    runCli(['run-code', code]);
  } finally {
    spawnSync('playwright-cli', [`-s=${session}`, 'close'], {
      cwd: ROOT_DIR,
      stdio: 'ignore',
    });
  }
  return true;
}

async function main() {
  const { url: providedUrl } = parseArgs(process.argv.slice(2));
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  let previewServer = null;
  const targetUrl = providedUrl || `http://127.0.0.1:${DEFAULT_PORT}`;

  try {
    if (!providedUrl) {
      previewServer = startPreviewServer(DEFAULT_PORT);
      await waitForHttp(targetUrl);
    }

    const usedPkg = await tryRunWithPlaywrightPackage(targetUrl);
    if (!usedPkg) {
      const usedCli = tryRunWithPlaywrightCli(targetUrl);
      if (!usedCli) {
        throw new Error(
          'Neither the "playwright" npm package nor global "playwright-cli" is available. Install Playwright locally (npx playwright install chromium) and retry.',
        );
      }
    }

    const expected = [
      'studio-edit-mode.png',
      'style-editor.png',
      'interact-mode.png',
    ];
    for (const file of expected) {
      const fullPath = path.join(OUTPUT_DIR, file);
      const stat = fs.statSync(fullPath);
      if (stat.size < 10_000) {
        throw new Error(`Screenshot ${file} looks unexpectedly small (${stat.size} bytes).`);
      }
      console.log(`Captured ${path.relative(ROOT_DIR, fullPath)} (${(stat.size / 1024).toFixed(1)} KB)`);
    }
  } finally {
    await stopPreviewServer(previewServer);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

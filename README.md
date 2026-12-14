# ImGui Live Studio

> [!NOTE]
> The codebase was written entirely by AI, while I designed the architecture and interface. If you run into bugs or notice anything that needs fixing, please open an issue so I can look into it and resolve it.

Client-side web editor for designing Dear ImGui interfaces, customizing `ImGuiStyle`, and generating C++17 code in real time. The application runs in the browser on React, TypeScript, and Vite and targets desktop viewports at least 1024 px wide.

![ImGui Live Studio main interface in Edit mode showing the Engine Diagnostics and Quick Inspector windows alongside the bottom C++17 Output panel](docs/screenshots/studio-edit-mode.png)

## Core features

The editor supports 29 Dear ImGui elements organized in the left `Widget Palette` with search and category filters:

- Containers (8): `Window`, `CollapsingHeader`, `TreeNode`, `Child`, `Group`, `TabBar`, `TabItem`, `Table`.
- Widgets (17): `Text`, `TextColored`, `TextWrapped`, `BulletText`, `Button`, `Checkbox`, `RadioButton`, `SliderFloat`, `SliderInt`, `DragFloat`, `InputText`, `InputTextMultiline`, `Combo`, `ColorEdit4`, `ProgressBar`, `PlotLines`, `Selectable`.
- Layout primitives (4): `SameLine`, `Separator`, `Spacing`, `Dummy`.

The canvas switches between two modes from the top toolbar. In `Edit` mode you select nodes on the canvas or in the `Hierarchy` tree, drag windows by their title bar, resize from the bottom-right corner grip, toggle the background grid (`Grid`) and 8 px snapping (`Snap 8px`), and recenter windows with `Fit Windows`. In `Interact` mode controls respond to clicks, slider drags, tab switches, and text entry inside a separate runtime state that resets via `Reset State` without modifying project defaults.

The `Style` tab in the right inspector includes 5 `ImGuiStyle` presets (`Dark`, `Light`, `Classic`, `Midnight`, `Nordic`), sliders for padding, rounding, border size, font size, and global alpha, plus search and RGBA editing for all 44 `ImGuiCol_*` color slots. The Studio shell has its own dark/light theme toggle that stays isolated from ImGui canvas colors.

The bottom `C++17 Output` drawer updates after every change. Checkboxes for `State`, `Style`, `Full Style`, and `RenderUI` toggle which sections appear in the output (`struct AppState`, `ApplyCustomStyle()` with either all fields or only differences from the base preset, and `RenderUI(AppState& state)`). Generated code can be copied to the clipboard or downloaded as a `.cpp` file.

The current project autosaves to browser `localStorage` with a 400 ms debounce and validates against the schema on load. The `JSON` dialog exports the project as a `.json` file or imports saved JSON after validation. The `Templates` dialog provides 4 starter workspaces: `Debug & Telemetry Overlay`, `Game Settings Panel`, `Scene Inspector`, and `Style Showcase`.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Z` / `Cmd+Z` | Undo last change |
| `Ctrl+Shift+Z` / `Cmd+Shift+Z` or `Ctrl+Y` / `Cmd+Y` | Redo change |
| `Ctrl+D` / `Cmd+D` | Duplicate selected node |
| `Delete` or `Backspace` | Delete selected node in `Edit` mode |
| `Escape` | Clear selection |

## Visual examples

The `Style` tab updates `ImGuiStyle` parameters directly on the canvas. The capture below shows the `Nordic` preset with `WindowRounding` set to 10 px, reflected live in both the windows and generated C++17 code:

![Style tab in the right inspector with the Nordic preset active, WindowRounding set to 10 px, and updated windows on the live canvas](docs/screenshots/style-editor.png)

In `Interact` mode you can test templates and widgets before exporting code. The capture below shows the `Game Settings Panel` template on the `Audio` tab with the `Headphones HRTF` radio option selected:

![Interact mode with the Game Settings Panel template loaded, Audio tab selected, and Headphones HRTF active](docs/screenshots/interact-mode.png)

## Local development and scripts

Node.js 22 or newer is required. Install dependencies and start the development server on port 3000:

```bash
npm ci
npm run dev
```

Available verification, build, and screenshot scripts from `package.json`:

```bash
npm run lint
npm run test -- --run
npm run build
npm run preview
npm run screenshots
npm run clean
```

`npm run lint` runs `tsc --noEmit`. `npm run test` executes the test suite under `src/` via `tsx scripts/run-tests.ts`. `npm run build` outputs static assets to `dist/` and reads the `VITE_BASE_PATH` environment variable (defaulting to `./`).

`npm run screenshots` runs `scripts/capture-screenshots.mjs`, which starts a local `vite preview` server on port 4173, opens the built site from `dist/` in Chromium at 1440x900 (`deviceScaleFactor: 2`), saves three PNG files to `docs/screenshots/`, and stops the preview server on exit. Pass `--url` or set `SCREENSHOT_URL` to capture against an existing server instead.

## Release and CI/CD

The repository contains two workflows in `.github/workflows/`:

- `ci.yml` runs on `push` to `main` and on every `pull_request`. It installs dependencies with `npm ci`, checks types via `tsc --noEmit`, runs the unit test suite, and builds with `npm run build`.
- `release.yml` triggers on git tags matching `v[0-9]*.[0-9]*.[0-9]*` (such as `v1.0.0` or `v1.2.0-rc.1`). Tags containing a hyphen are automatically marked as prereleases.

In `release.yml`, the `verify-and-build` job runs typechecking, unit tests, a production build with `VITE_BASE_PATH="/<repo>/"`, and packages `dist/` into `imgui-live-studio-<tag>.tar.gz`. If any check fails, publishing does not run. After a passing build, `deploy-pages` publishes the bundle to GitHub Pages and `github-release` creates a GitHub Release with generated release notes and the packaged archive attached.

To publish a release:

```bash
git tag v1.0.0
git push origin v1.0.0
```

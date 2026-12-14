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
npm run tauri:dev
npm run tauri:build
npm run clean
```

`npm run lint` runs `tsc --noEmit`. `npm run test` executes the test suite under `src/` via `tsx scripts/run-tests.ts`. `npm run build` outputs static assets to `dist/` and reads the `VITE_BASE_PATH` environment variable (defaulting to `./`).

`npm run screenshots` runs `scripts/capture-screenshots.mjs`, which starts a local `vite preview` server on port 4173, opens the built site from `dist/` in Chromium at 1440x900 (`deviceScaleFactor: 2`), saves three PNG files to `docs/screenshots/`, and stops the preview server on exit. Pass `--url` or set `SCREENSHOT_URL` to capture against an existing server instead.

## Desktop app and local MCP

The repository includes a Tauri v2 desktop wrapper under `src-tauri/` alongside the static web build. Running the app in Tauri adds native file dialogs for opening `.json` projects and saving `.json`, `.cpp`, `.h`, and `.hpp` files, while keeping the browser build compatible with GitHub Pages.

Running the desktop client locally requires the Rust stable toolchain and platform WebView dependencies (on Ubuntu/Debian: `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`, `libssl-dev`, and `pkg-config`). Start development mode or build native installers with:

```bash
npm run tauri:dev
npm run tauri:build
```

When the desktop window starts, the Rust backend launches an embedded Streamable HTTP MCP server bound strictly to `127.0.0.1` on port `4317`:

- MCP endpoint: `http://127.0.0.1:4317/mcp`
- Health check endpoint: `http://127.0.0.1:4317/health`

Set the `IMGUI_STUDIO_MCP_PORT` environment variable before launching the app to use a different local port. If the configured port is already occupied, the desktop app still opens and displays the port conflict on the toolbar MCP indicator. Clicking the toolbar badge (`MCP :4317`) copies the MCP endpoint URL to the clipboard. Incoming requests with external `Origin` headers are rejected with `403 Forbidden`, and optional disk writes validate file extensions (`.cpp`, `.h`, `.hpp`, `.json`) and reject parent directory traversal.

### Manual MCP setup

Confirm that the desktop app is running and listening on the default port:

```bash
curl http://127.0.0.1:4317/health
```

Add the local Streamable HTTP server entry to your MCP client configuration (merging into your existing `mcpServers` object):

```json
{
  "mcpServers": {
    "imgui-live-studio": {
      "type": "streamable-http",
      "url": "http://127.0.0.1:4317/mcp"
    }
  }
}
```

Clients that expect `"transport": "http"` or only a `"url"` field should keep the same endpoint value (`http://127.0.0.1:4317/mcp`).

Available MCP tools exposed by the embedded server:

- `imgui_list_capabilities`: returns all 29 widget/container/layout types, parent-child nesting rules, 5 `ImGuiStyle` presets, 44 `ImGuiCol_*` color slots, and 4 starter templates.
- `imgui_get_state`: returns the current `ProjectState` and a window summary from the open canvas.
- `imgui_create_project`: creates a blank single-window project or loads one of the 4 starter templates by id or name.
- `imgui_mutate_tree`: adds, updates, moves, reorders, duplicates, deletes, or selects nodes directly through the TypeScript project reducer.
- `imgui_set_style`: switches `ImGuiStyle` presets, updates geometry fields (`WindowRounding`, `FramePadding`, `Alpha`, and others), and sets `ImGuiCol_*` RGBA colors.
- `imgui_export_cpp`: generates C++17 code with section toggles (`headers`, `state`, `style`, `fullStyle`, `renderUi`) and optional validated export to a `.cpp`, `.h`, or `.hpp` file via `savePath`.
- `imgui_load_json`: validates a schema v1 project JSON string or object and loads it onto the live canvas.

### Copy-and-paste setup prompt for AI agents

Paste the prompt below into an AI coding agent (such as Claude Code, Cursor, or Antigravity) to configure and verify the local MCP connection automatically:

```text
Configure the local ImGui Live Studio MCP server for this environment by following these steps:

1. Check that ImGui Live Studio is running by sending a GET request to http://127.0.0.1:4317/health. If it is unreachable, ask me to launch the ImGui Live Studio desktop app (or confirm a custom IMGUI_STUDIO_MCP_PORT) before continuing.
2. Locate the MCP configuration file used by your current client or IDE (for example, .mcp.json, ~/.claude.json, .cursor/mcp.json, or the active client MCP settings file).
3. Register a local Streamable HTTP MCP server named "imgui-live-studio" with URL "http://127.0.0.1:4317/mcp". Preserve all existing MCP servers and unrelated settings in the file.
4. Reload or connect to the "imgui-live-studio" MCP server and call the "imgui_list_capabilities" tool to verify the connection.
5. Report the updated configuration file path and confirm the number of widgets, style presets, and templates returned by "imgui_list_capabilities".
```

## Release and CI/CD

The repository contains two workflows in `.github/workflows/`:

- `ci.yml` runs on `push` to `main` and on every `pull_request` with PR-level concurrency cancellation. Two parallel jobs run on `ubuntu-latest`: `web-verify` (Node 22 with npm cache, `tsc --noEmit`, the unit test suite via `npm run test`, and `npm run build`) and `rust-verify` (Rust stable with `rustfmt` and `clippy`, Linux Tauri v2 packages, `Swatinem/rust-cache@v2` for `src-tauri -> target`, formatting check with `cargo fmt`, strict lints with `cargo clippy` treating warnings as errors, and `cargo test`).
- `release.yml` triggers on git tags matching `v[0-9]*.[0-9]*.[0-9]*` (such as `v1.0.0` or `v1.2.0-rc.1`). Tags containing a hyphen are automatically marked as prereleases.

In `release.yml`, `verify-and-build-web` runs typechecking, unit tests, a GitHub Pages production build with `VITE_BASE_PATH="/<repo>/"`, uploads the Pages artifact, and archives `dist/` into `imgui-live-studio-web-<tag>.tar.gz`. When that job passes, `deploy-pages` publishes the static site to GitHub Pages and `build-desktop` builds native installers in parallel on `windows-latest` and `ubuntu-latest` (`.exe`, `.msi`, `.deb`, `.AppImage`) using npm and Rust caching. Once both `verify-and-build-web` and `build-desktop` succeed, `github-release` creates a GitHub Release with generated release notes, the web archive, and all desktop installers attached.

To publish a release:

```bash
git tag v1.0.0
git push origin v1.0.0
```

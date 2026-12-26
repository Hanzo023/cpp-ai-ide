# C++ AI Studio

A browser-based **C++ and polyglot IDE** powered by real **GCC (`g++`/`gcc`)**, **GDB/MI step debugging**, **Intel x86-64 assembly inspection**, and **sandboxed execution** — with an offline-capable **Android APK** build via Capacitor.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-cpp--ai--ide--docker.onrender.com-0ea5e9?style=for-the-badge)](https://cpp-ai-ide-docker.onrender.com)
[![Version](https://img.shields.io/badge/Version-v2.0.11-10b981?style=for-the-badge)](./package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-zinc.svg?style=for-the-badge)](./LICENSE)

---

## Try It Live

**Open the live app:** [https://cpp-ai-ide-docker.onrender.com](https://cpp-ai-ide-docker.onrender.com)

No installation required. You can write, compile, run, and step-debug C/C++ directly in the browser.

> **Good to know when testing the live demo:**
> - **Cold start:** The live server runs on Render's Docker free tier and sleeps after idle time, so the first visit may take **~30–60 seconds** to wake up.
> - **Your files stay private:** Public cloud mode keeps your edits in your browser's **IndexedDB** instead of shared server disk, so visitors never overwrite each other's files.
> - **No API key required:** Core editing, compilation, debugging, assembly inspection, and exports work without an API key. The AI panel, diff previews, and Settings Vault UI are **temporarily removed** (since `c4019ca`); optional backend AI endpoints and dormant client modules remain in the repo for when AI is re-enabled.
> - **Included runtimes on the live container:** `g++`, `gdb`, `python3`, plus in-browser workers for JavaScript, TypeScript, SQL (SQLite WASM), HTML/CSS/JS Live Preview, and Pseudocode.

---

## Quick Walkthrough (What to Try First)

1. **Compile & Run C++:** Edit code in the Monaco editor and press `Ctrl+Enter` (or click **Run**) to compile with `g++` and execute in an isolated sandbox. Interactive `std::cin` / `scanf` prompts stream live in the **Console** tab, or open **Batch stdin** / **Input (stdin)** to pass pre-filled input (touch-friendly on mobile and tablet).
2. **Step Debug & Inspect Memory:** Press `Ctrl+Shift+D` to launch a real `gdb -i=mi` debug session. Step through lines, inspect the call stack and local variables, and watch changed values highlight between steps in **Step & Memory**.
3. **View Intel Assembly:** Open the **Assembly** tab to inspect GCC-generated Intel x86-64 output (`-O0` / `-O2`) with bidirectional source-line highlighting.
4. **Try Other Languages or Pseudocode:** Create a `.py`, `.js`, `.ts`, `.sql`, `.html`, or `.pseudo` file. Paste Python inside a `.cpp` file to see the **cross-language mismatch detector** suggest a 1-click language switch.
5. **Export Your Work:** Open the **Export** modal from the File Rail or Command Palette (`Ctrl+K`) to download formatted **PDF**, **Word (`.docx`)**, a **Workspace `.zip`**, or raw source files.

---

## Features

### 1. Real C/C++ Compilation, Debugging & Assembly
- **Native GCC Toolchain:** Compiles real C++ and C with capability-probed standard flags (`c++23`, `c++26`, `c++20`, `c++17`, `c23`, `c17`, `c11`), SHA-256 compile caching, and `<iostream>` precompiled header warm-up for faster builds.
- **Structured Diagnostics:** Parses compiler diagnostics (including GCC SARIF 2.1.0 when supported) into inline Monaco squiggles and the **Problems** tab with click-to-jump navigation.
- **Live & Batch I/O:** Streams `stdout`/`stderr` and accepts interactive `stdin` over WebSocket (`/ws/exec`), or runs with pre-supplied **Batch stdin** (`POST /api/run`).
- **Real GDB/MI Debugger:** Step-over, step-into, step-out, continue, validated multi-file breakpoints, call stack frames, local variable inspection, and frame-over-frame delta highlighting over `/ws/debug`. Uses `-gdb-set mi-async off` and a `stopWaiter` identity guard (`server/cpp/gdbMiSession.ts`) to prevent `^running` + `*stopped` race conditions.
- **Intel Assembly View:** On-demand `-S -masm=intel -fverbose-asm` output mapped to source lines for quick optimization comparisons.
- **OS-Enforced Sandboxing:** Runs compiled binaries with timeout, memory, core-dump, and file-size limits via Windows Job Objects (`sandbox/win32_sandbox.cpp`) on Windows or `sandbox/unix_sandbox.sh` (`timeout --foreground`) + non-root `sandbox` user in Linux/Docker.

### 2. Polyglot Workbench (48 Languages)

| Tier | Languages | How They Run | Special Dock Views |
|---|---|---|---|
| **Built-in Native & Browser Runtimes (8)** | **C++**, **C**, **Python 3**, **JavaScript**, **TypeScript**, **SQL (SQLite)**, **HTML / CSS / JS**, **Pseudocode** | `g++`/`gcc` + `gdb`, sandboxed `python3`, isolated Web Workers / Node.js, `sqlite3` / `sql.js` WASM Worker, sandboxed `<iframe>` (`allow-scripts` only) | `Console`, `Problems`, `Step & Memory` (C/C++/Pseudocode), `Assembly` (C/C++), `SQL Results` table, `Live Preview` |
| **Auto-Detected Toolchains (4)** | **Java**, **Go**, **Rust**, **C#** | Automatically enabled when `javac`, `go`, `rustc`, or `dotnet` is installed locally or in Docker | `Console`, `Problems` |
| **Syntax Highlighting (36)** | Kotlin, Swift, R, Bash, PHP, Ruby, Scala, Dart, Lua, Perl, Julia, Elixir, Clojure, F#, Pascal, Objective-C, MIPS Assembly, Solidity, WGSL, SystemVerilog, CSS/SCSS/Less, JSON, YAML, XML/SVG, Markdown, GraphQL, Dockerfile, PowerShell, Batch, INI/TOML, Tcl, Scheme, ABAP, Apex | Monaco syntax coloring (clearly labeled highlight-only — never fakes execution) | — |

- **Cross-Language Mismatch Detector:** Deterministically flags unmistakable foreign syntax (e.g., Python `def foo():` inside a `.cpp` file) after stripping comments and strings, offering a 1-click **Switch Language** action.
- **Omni-Dialect Pseudocode:** Runs offline in a Web Worker with full step-by-step memory snapshots across 5 dialects: **Universal**, **Textbook (`ACCEPT`/`DISPLAY`)**, **Cambridge IGCSE / A-Level**, **French Algorithme (`LIRE`/`AFFICHER`)**, and **IB / AP CSP**.

### 3. Exports, Themes & Mobile Support
- **Unified Export Modal:** Export single files or multi-file selections to **PDF** (`.pdf`), **Word** (`.docx`), **Workspace Archive** (`.zip`), or **Raw Source**.
- **Themes & Layout:** Obsidian Dark and Daylight Light themes, resizable/collapsible File Rail and Bottom Dock, horizontal wheel/auto-scrolling tab bars, and Focus/Zen mode (`Ctrl+\`).
- **Mobile & Tablet Ready:** Responsive 3-tab mobile navigation (`Code`, `Console`, `Files`), soft-keyboard-aware Monaco sizing, touch-friendly **Batch stdin** / **Input (stdin)** controls (44px hit targets, 16px input font below `lg`, capped dock/drawer heights, 250ms debounced stdin auto-focus), and a Capacitor **Android APK** project.

> **Status of AI features:** Active AI UI triggers (the right **AI Rail**, `Ctrl+Shift+A`, **Diff Preview** banner, inline AI actions, and the **Settings → AI & Vault** tab) were removed in `c4019ca`. Backend routes (`server/ai/*`) and unmounted client modules (`src/components/ai/*`, `src/hooks/useAiAssistant.ts`, `src/storage/cryptoVault.ts`, `src/services/directAiClient.ts`) remain in the repository but are not wired into `src/App.tsx`.

---

## Run Locally

### Prerequisites
- **Node.js** `>= 20.11.0` and `npm`
- **Optional (for native execution & debugging):** `g++`/`gcc`, `gdb`, and `python3` on your `PATH` (in-browser JS/TS, SQL, HTML Live Preview, and Pseudocode work without them)

### Setup
```bash
git clone https://github.com/Hanzo023/cpp-ai-ide.git
cd cpp-ai-ide
npm install
cp .env.example .env
```

Start the Express/WebSocket backend and Vite frontend together:
```bash
npm run dev
```

- **Frontend:** `http://localhost:5173`
- **Backend API / WebSockets:** `http://127.0.0.1:3001`

In local mode (`PUBLIC_CLOUD_MODE=false`), workspace files are stored on disk under `workspace/`. You can also switch between Local Disk and Browser `IndexedDB` from the File Rail.

> **Windows background launcher:** Use `npm run dev:silent` to start in the background, `npm run dev:status` to inspect, and `npm run dev:stop` to stop.

---

## Deploy with Docker or Render

### Docker
The multi-stage [`Dockerfile`](./Dockerfile) builds the Vite frontend and runs a hardened non-root `sandbox` container with Node 22, `g++`, `gdb`, and `python3`:

```bash
# Slim image (recommended for 512 MB RAM tiers)
docker build -t cpp-ai-studio .
docker run --rm -p 3001:3001 cpp-ai-studio

# Optional: include OpenJDK, Go, and Rust toolchains (larger image, 1 GB+ RAM recommended)
docker build --build-arg INSTALL_POLYGLOT_TOOLCHAINS=true -t cpp-ai-studio-polyglot .
```

### Render
[`render.yaml`](./render.yaml) is preconfigured for Render Docker deployment with `/api/health` checks, `PUBLIC_CLOUD_MODE=true`, `ALLOW_LOCAL_ENDPOINTS=false`, and `MAX_CONCURRENT_COMPILES=2`.

### Key Environment Variables (from [`.env.example`](./.env.example))

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | Server listen port (injected automatically by Render) |
| `HOST` | `127.0.0.1` (dev) / `0.0.0.0` (prod/Docker) | Network interface to bind |
| `PUBLIC_CLOUD_MODE` | `false` (`true` in Docker) | Serves server `workspace/` read-only, gates optional backend AI routes behind admin unlock, disables local endpoints |
| `ALLOW_LOCAL_ENDPOINTS` | `true` (`false` in cloud) | Allows optional backend routes to reach local Ollama (`127.0.0.1:11434/v1`) |
| `ALLOWED_ORIGINS` | Localhost dev origins | Comma-separated CORS/WebSocket origin allowlist (supports wildcard subdomains like `https://*.onrender.com`) |
| `MAX_CONCURRENT_COMPILES` | `2` | Limits parallel native compiles to prevent OOM on small containers |
| `ADMIN_UNLOCK_PASSWORD` | *(unset)* | Optional password for backend AI endpoints (unused by the current UI) |
| `ADMIN_SESSION_SECRET` | *(auto-generated)* | Secret used to sign admin unlock session cookies |
| `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | *(unset)* | Optional server-side keys for backend AI endpoints (not active in current UI) |
| `GEMINI_MODEL` | `gemini-4-hydrogen` | Default Gemini model for backend AI endpoints |
| `GEMINI_WATCHDOG_MODEL` | `gemini-3.5-flash-lite` | Default fast Gemini model for backend Watchdog/prediction routes |

---

## Android APK (Capacitor)

The repository maintains an **Android-only** Capacitor project under `android/` and a GitHub Actions workflow ([`.github/workflows/build-apk.yml`](./.github/workflows/build-apk.yml)) that installs Android SDK `platforms;android-36` + `build-tools;36.0.0` and compiles/publishes an offline-capable Android APK on pushes to `main`.

- **In-app offline execution:** Pseudocode (with step debugger), JavaScript, TypeScript, SQL (`sql.js` WASM), and HTML/CSS/JS Live Preview.
- **Remote native toolchains:** Point **Settings → General → Backend Server URL Override** at an HTTPS Docker runner (such as the Render instance) for GCC/G++ and GDB/MI. (`usesCleartextTraffic` is disabled in `AndroidManifest.xml`, so plain `http://` LAN servers are blocked.)
- **Debug signing caveat:** CI currently runs `./gradlew assembleDebug` without a persisted release keystore, so each workflow run signs with an ephemeral debug key (`versionCode 1`). Upgrading across separately built APKs may fail with *"App not installed"* unless the previous build is uninstalled first.

To build/sync locally:
```bash
npm run apk:sync    # npx cap sync android
npm run apk:build   # npm run client:build && npx cap sync android
```

> **iPhone / iPad:** No standalone iOS app or `.ipa` is maintained. Open [https://cpp-ai-ide-docker.onrender.com](https://cpp-ai-ide-docker.onrender.com) in Safari → **Share → Add to Home Screen** to use the hosted web app with live GCC/GDB.

---

## Testing, Linting & CI

TypeScript runs with `strict: true`, `noUnusedLocals: true`, and `noUnusedParameters: true` (`tsconfig.json`), and build/type-only packages live in `devDependencies`.

```bash
npm run typecheck         # TypeScript check across src, server, shared, tests, e2e
npm run lint              # Biome 2.6.12 lint (biome.json; non-blocking in CI)
npm run build             # Alias for client:build (tsc -p tsconfig.build.json --noEmit && vite build)
npm run test              # All Vitest suites (10 unit + 4 integration files)
npm run test:unit         # Unit & contract tests (tests/unit/ — 10 files, 82 tests)
npm run test:integration  # API, toolchain, WebSocket & sandbox tests (tests/integration/ — 4 files, 27 tests)
npm run test:e2e          # Playwright Chromium E2E tests (e2e/ — 5 specs)
```

[`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs on `ubuntu-24.04` (Node 22, `g++`, `gdb`, `python3`) for pushes to `main` and pull requests: `npm ci` → `npm run typecheck` → `npm run lint -- --reporter=summary` (`continue-on-error: true` while legacy lint findings are resolved) → `npm run build` → `npm test`.

---

## Project Structure

```text
cpp-ai-ide/
├── shared/          # Shared TS types, language catalog (48 langs), server contracts, SSE parser, SEARCH/REPLACE, foreign syntax detector, pseudocode engine
├── server/          # Express + WebSocket (/ws/exec, /ws/debug) backend
│   ├── cpp/         # gccRunner, sarifParser, gdbMiSession, sandboxRunner
│   ├── runners/     # Capability-probed polyglot runner registry & process helpers
│   ├── ai/          # Optional backend AI service & prompts (unused by current UI)
│   └── workspace/   # Hardened local/read-only workspace service
├── sandbox/         # win32_sandbox.cpp (Windows Job Objects) & unix_sandbox.sh (Linux/Docker limits)
├── scripts/         # Windows silent dev launcher helpers (dev-silent.{cmd,ps1,vbs})
├── src/             # React 19 + Monaco Editor + Tailwind frontend
│   ├── components/  # Layout rails, dock tabs (Console, Problems, Step & Memory, Assembly, SQL, Live Preview), modals; unmounted ai/
│   ├── hooks/       # Compiler, debugger, workspace, theme hooks; unmounted useAiAssistant
│   ├── services/    # API/WS clients, Web Workers (JS/SQL/Pseudocode), IntelliSense, local inline predictions, PDF/DOCX/ZIP exports; unused directAiClient
│   ├── storage/     # IndexedDB store (unmounted cryptoVault)
│   └── types/       # Frontend workbench state contracts
├── android/         # Capacitor Android project (Android-only)
├── .github/workflows/ # ci.yml (typecheck, Biome lint, build, Vitest) & build-apk.yml (Android APK)
├── tests/           # Vitest unit (10 files) & integration (4 files) suites
├── e2e/             # Playwright end-to-end specs (5 specs)
├── biome.json       # Biome 2.6.12 lint-only configuration
├── tsconfig.json / tsconfig.build.json # Strict TS config (noUnusedLocals/Parameters)
├── vite.config.ts / vitest.config.ts / playwright.config.ts
├── Dockerfile       # Multi-stage Node 22 + g++ + gdb + python3 runtime
└── render.yaml      # Render Docker Blueprint
```

For deeper design notes, see [`ARCHITECTURE.md`](./ARCHITECTURE.md) and [`UI-SPEC.md`](./UI-SPEC.md).

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl + Enter` | Compile & Run active file |
| `Ctrl + Shift + D` | Start Step Debugger & Memory view |
| `Ctrl + S` | Save active file |
| `Ctrl + K` or `F1` | Open Command Palette |
| `Ctrl + Shift + L` | Quick-switch language via Command Palette |
| `F8` / `Shift + F8` | Jump to next / previous diagnostic (`Alt+F8` left to Monaco peek) |
| `Ctrl + B` | Toggle left File Rail |
| `Ctrl + J` | Toggle bottom Inspection Dock |
| `Ctrl + \` | Toggle Focus / Zen Mode |
| `Ctrl + ,` | Open Settings (`General` & `Compiler`) |
| `Esc` | Exit Focus Mode |

*(On macOS, use `Cmd` in place of `Ctrl`.)*

---

## License

Licensed under the [MIT License](./LICENSE).

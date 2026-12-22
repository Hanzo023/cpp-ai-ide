# C++ AI Studio

A browser-based **C++ and polyglot IDE** powered by real **GCC (`g++`/`gcc`)**, **GDB/MI step debugging**, **Intel x86-64 assembly inspection**, **sandboxed execution**, and a **streaming AI coding assistant** with hash-verified diff previews.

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
> - **AI features (Bring Your Own Key):** Server-side API keys are locked in public cloud mode. Open **Settings** (`Ctrl+,`) to add your own Gemini, Anthropic, or OpenAI key to the encrypted browser Vault (AES-GCM-256 in IndexedDB). You do not need an API key to compile, run, debug, or inspect assembly.
> - **Included runtimes on the live container:** `g++`, `gdb`, `python3`, plus in-browser workers for JavaScript, TypeScript, SQL (SQLite WASM), HTML/CSS/JS Live Preview, and Pseudocode.

---

## Quick Walkthrough (What to Try First)

1. **Compile & Run C++:** Edit code in the Monaco editor and press `Ctrl+Enter` (or click **Run**) to compile with `g++` and execute in an isolated sandbox. Interactive `std::cin` / `scanf` prompts stream live in the **Console** tab, or toggle **Batch stdin** to pass pre-filled input.
2. **Step Debug & Inspect Memory:** Press `Ctrl+Shift+D` to launch a real `gdb -i=mi` debug session. Step through lines, inspect the call stack and local variables, and watch changed values highlight between steps in **Step & Memory**.
3. **View Intel Assembly:** Open the **Assembly** tab to inspect GCC-generated Intel x86-64 output (`-O0` / `-O2`) with bidirectional source-line highlighting.
4. **Try Other Languages or Pseudocode:** Create a `.py`, `.js`, `.ts`, `.sql`, `.html`, or `.pseudo` file. Paste Python inside a `.cpp` file to see the **cross-language mismatch detector** suggest a 1-click switch or AI conversion.
5. **Export Your Work:** Open the **Export** modal from the File Rail or Command Palette (`Ctrl+K`) to download formatted **PDF**, **Word (`.docx`)**, a **Workspace `.zip`**, or raw source files.

---

## Features

### 1. Real C/C++ Compilation, Debugging & Assembly
- **Native GCC Toolchain:** Compiles real C++ and C with capability-probed standard flags (`c++23`, `c++26`, `c++20`, `c++17`, `c23`, `c17`, `c11`), SHA-256 compile caching, and `<iostream>` precompiled header warm-up for faster builds.
- **Structured Diagnostics:** Parses compiler diagnostics (including GCC SARIF 2.1.0 when supported) into inline Monaco squiggles and the **Problems** tab with click-to-jump navigation.
- **Live & Batch I/O:** Streams `stdout`/`stderr` and accepts interactive `stdin` over WebSocket (`/ws/exec`), or runs with pre-supplied **Batch stdin** (`POST /api/run`).
- **Real GDB/MI Debugger:** Step-over, step-into, step-out, continue, call stack frames, local variable inspection, and frame-over-frame delta highlighting over `/ws/debug`.
- **Intel Assembly View:** On-demand `-S -masm=intel -fverbose-asm` output mapped to source lines for quick optimization comparisons.
- **OS-Enforced Sandboxing:** Runs compiled binaries with timeout, memory, core-dump, and file-size limits via Windows Job Objects (`sandbox/win32_sandbox.cpp`) on Windows or `sandbox/unix_sandbox.sh` + non-root `sandbox` user in Linux/Docker.

### 2. Polyglot Workbench (48 Languages)

| Tier | Languages | How They Run | Special Dock Views |
|---|---|---|---|
| **Built-in Native & Browser Runtimes (8)** | **C++**, **C**, **Python 3**, **JavaScript**, **TypeScript**, **SQL (SQLite)**, **HTML / CSS / JS**, **Pseudocode** | `g++`/`gcc` + `gdb`, sandboxed `python3`, isolated Web Workers / Node.js, `sqlite3` / `sql.js` WASM Worker, sandboxed `<iframe>` (`allow-scripts` only) | `Console`, `Problems`, `Step & Memory` (C/C++/Pseudocode), `Assembly` (C/C++), `SQL Results` table, `Live Preview` |
| **Auto-Detected Toolchains (4)** | **Java**, **Go**, **Rust**, **C#** | Automatically enabled when `javac`, `go`, `rustc`, or `dotnet` is installed locally or in Docker | `Console`, `Problems` |
| **Syntax Highlighting (36)** | Kotlin, Swift, R, Bash, PHP, Ruby, Scala, Dart, Lua, Perl, Julia, Elixir, Clojure, F#, Pascal, Objective-C, MIPS Assembly, Solidity, WGSL, SystemVerilog, CSS/SCSS/Less, JSON, YAML, XML/SVG, Markdown, GraphQL, Dockerfile, PowerShell, Batch, INI/TOML, Tcl, Scheme, ABAP, Apex | Monaco syntax coloring + AI editing support (clearly labeled highlight-only — never fakes execution) | — |

- **Cross-Language Mismatch Detector:** Deterministically flags unmistakable foreign syntax (e.g., Python `def foo():` inside a `.cpp` file) after stripping comments and strings, offering **Switch Language** or **Convert with AI**.
- **Omni-Dialect Pseudocode:** Runs offline in a Web Worker with full step-by-step memory snapshots across 5 dialects: **Universal**, **Textbook (`ACCEPT`/`DISPLAY`)**, **Cambridge IGCSE / A-Level**, **French Algorithme (`LIRE`/`AFFICHER`)**, and **IB / AP CSP**.

### 3. Streaming AI Coding Assistant
- **Multi-Provider Support:** Streaming SSE across **Google Gemini** (`@google/genai`, default `gemini-4-hydrogen`, plus `gemini-4-argon`, `gemini-4-carbon`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.8-flash`), **Anthropic Claude** (`claude-sonnet-4-20250514`, `claude-3-7-sonnet-latest`), **OpenAI** (`gpt-4o`, `o3-mini`), and **local Ollama** (local development only).
- **Safe Diff Previews:** Proposed code changes use hash-verified `SEARCH/REPLACE` blocks reviewed in Monaco's `DiffEditor` before applying — preserving `Ctrl+Z` undo and refusing to overwrite stale files.
- **Background Watchdog & Inline Predictions:** Debounced Watchdog analysis (`gemini-3.5-flash-lite` by default) and hybrid ghost-text completion combining local C++ IntelliSense with optional Gemini predictions.
- **Security Hygiene:** API keys can be stored in an encrypted browser Vault (`IndexedDB` + non-extractable AES-GCM-256 `CryptoKey`), server-side keys support an **Admin Key Lock** (`ADMIN_UNLOCK_PASSWORD`), endpoints are SSRF-validated, and secrets are redacted from error output.

### 4. Exports, Themes & Mobile Support
- **Unified Export Modal:** Export single files or multi-file selections to **PDF** (`.pdf`), **Word** (`.docx`), **Workspace Archive** (`.zip`), or **Raw Source**.
- **Themes & Layout:** Obsidian Dark and Daylight Light themes, resizable/collapsible File Rail, Bottom Dock, and AI Rail, plus Focus/Zen mode (`Ctrl+\`).
- **Mobile & Tablet Ready:** Responsive layout with mobile navigation and soft-keyboard-aware Monaco sizing. Includes a Capacitor **Android APK** project and automated GitHub Actions build.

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
| `PUBLIC_CLOUD_MODE` | `false` (`true` in Docker) | Serves server `workspace/` read-only, locks server AI keys behind admin unlock, disables local endpoints |
| `ALLOW_LOCAL_ENDPOINTS` | `true` (`false` in cloud) | Allows connecting to local Ollama (`127.0.0.1:11434/v1`) |
| `ALLOWED_ORIGINS` | Localhost dev origins | Comma-separated CORS/WebSocket origin allowlist (supports wildcard subdomains like `https://*.onrender.com`) |
| `MAX_CONCURRENT_COMPILES` | `2` | Limits parallel native compiles to prevent OOM on small containers |
| `ADMIN_UNLOCK_PASSWORD` | *(unset)* | Optional password to unlock server-side AI keys in the UI |
| `ADMIN_SESSION_SECRET` | *(auto-generated)* | Secret used to sign admin unlock session cookies |
| `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | *(unset)* | Optional server-side provider keys (users can always supply their own in the browser Vault) |
| `GEMINI_MODEL` | `gemini-4-hydrogen` | Default Gemini model for chat & refactoring |
| `GEMINI_WATCHDOG_MODEL` | `gemini-3.5-flash-lite` | Fast Gemini model for Watchdog & inline predictions |

---

## Android APK (Capacitor)

The repository includes an `android/` Capacitor project and a GitHub Actions workflow ([`.github/workflows/build-apk.yml`](./.github/workflows/build-apk.yml)) that compiles and publishes an offline-capable Android APK on pushes to `main`.

- **In-app offline execution:** Pseudocode (with step debugger), JavaScript, TypeScript, SQL (`sql.js` WASM), and HTML/CSS/JS Live Preview.
- **Remote native toolchains:** Point **Settings → Backend Server URL Override** at a local PC or Docker deployment (such as the Render instance) for GCC/G++ and GDB/MI.

To build/sync locally:
```bash
npm run apk:build
```

## iOS (Website App & `.ipa` Beta)

- **Easiest option — use the website (no extra steps):** Open [https://cpp-ai-ide-docker.onrender.com](https://cpp-ai-ide-docker.onrender.com) in Safari on iPhone/iPad → **Share → Add to Home Screen**. It opens full-screen like an app, never expires, requires no signing or computer, and includes live GCC/GDB compilation via the hosted server.
- **Want to run it locally/offline as an `.ipa`? (Extra steps required):** Unlike Android's `.apk`, Apple does **not** allow tapping an unsigned `.ipa` to install it directly. To run the native `.ipa` locally on an iPhone/iPad, you must:
  1. Download **`cpp-ai-studio-unsigned.ipa`** from the latest iOS **Beta** release (built separately from the Android `.apk` by [`.github/workflows/build-ipa.yml`](./.github/workflows/build-ipa.yml)).
  2. Sign and install it using **AltStore**, **SideStore**, or **Sideloadly** with your Apple ID (free Apple IDs expire every **7 days** unless auto-refreshed), **or** open `ios/App/App.xcodeproj` in **Xcode** on a Mac to sign and deploy directly (a paid **$99/yr** Apple Developer account is required for 1-year signing or **TestFlight**).
  - *If you don't want to deal with signing/sideloading, just use the website link above.*
  - **Maintainer note:** The iOS workflow runs on manual dispatch (**Actions → Build Unsigned iOS IPA → Run workflow**) or `v*-ios*` tags (not on every push, to avoid burning 10× private-repo macOS minutes). To sync locally: `npm run ios:build` (requires macOS + Xcode to archive/run).

---

## Testing & Type Checking

```bash
npm run typecheck         # TypeScript check
npm run test              # All Vitest suites
npm run test:unit         # Unit & contract tests (tests/unit/)
npm run test:integration  # API, toolchain, WebSocket & sandbox tests (tests/integration/)
npm run test:e2e          # Playwright Chromium E2E tests (e2e/)
```

---

## Project Structure

```text
cpp-ai-ide/
├── shared/          # Shared TS types, language catalog, SSE parser, SEARCH/REPLACE, foreign syntax detector, pseudocode engine
├── server/          # Express + WebSocket (/ws/exec, /ws/debug) backend
│   ├── cpp/         # gccRunner, sarifParser, gdbMiSession, sandboxRunner
│   ├── runners/     # Capability-probed polyglot runner registry
│   ├── ai/          # Streaming multi-provider AI service & prompts
│   └── workspace/   # Hardened local/read-only workspace service
├── sandbox/         # win32_sandbox.cpp (Windows Job Objects) & unix_sandbox.sh (Linux/Docker limits)
├── src/             # React 19 + Monaco Editor + Tailwind frontend
│   ├── components/  # Layout rails, dock tabs (Console, Problems, Step & Memory, Assembly, SQL, Live Preview), AI rail, modals
│   ├── hooks/       # Compiler, debugger, AI assistant, workspace, and theme hooks
│   ├── services/    # API/WS clients, Web Workers (JS/SQL/Pseudocode), IntelliSense, hybrid predictions, PDF/DOCX/ZIP exports
│   └── storage/     # IndexedDB store & non-extractable Web Crypto API key vault
├── android/         # Capacitor Android project
├── tests/           # Vitest unit & integration suites
├── e2e/             # Playwright end-to-end specs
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
| `F8` / `Shift + F8` | Jump to next / previous diagnostic |
| `Ctrl + B` | Toggle left File Rail |
| `Ctrl + J` | Toggle bottom Inspection Dock |
| `Ctrl + Shift + A` | Toggle right AI Rail |
| `Ctrl + \` | Toggle Focus / Zen Mode |
| `Ctrl + ,` | Open Settings & API Key Vault |
| `Esc` | Stop AI stream or exit Focus Mode |

*(On macOS, use `Cmd` in place of `Ctrl`.)*

---

## License

Licensed under the [MIT License](./LICENSE).

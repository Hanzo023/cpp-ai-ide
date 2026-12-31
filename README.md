# C++ AI Studio

A browser-based **C++ and polyglot IDE** powered by real **GCC (`g++`/`gcc`)**, **SARIF 2.1.0 diagnostics**, a **closed-loop compiler-verified AI repair agent**, **bilingual Socratic Tutor mode (English & Khmer)**, **GDB/MI step debugging**, **Intel x86-64 assembly inspection**, and **OS-enforced sandboxed execution** — with an offline-capable **Android APK** build via Capacitor.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-cpp--ai--ide--docker.onrender.com-0ea5e9?style=for-the-badge)](https://cpp-ai-ide-docker.onrender.com)
[![Version](https://img.shields.io/badge/Version-v3.3.8-10b981?style=for-the-badge)](./package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-zinc.svg?style=for-the-badge)](./LICENSE)

---

## Try It Live

**Open the live app:** [https://cpp-ai-ide-docker.onrender.com](https://cpp-ai-ide-docker.onrender.com)

No installation required. Write, compile, run, step-debug, and iteratively repair C/C++ directly in the browser.

> **Good to know when testing the live demo:**
> - **Cold start:** The live server runs on Render's Docker free tier and sleeps after idle time, so the first visit may take **~30–60 seconds** to wake up.
> - **Your files stay private:** Public cloud mode keeps edits in your browser's **IndexedDB** instead of shared server disk, so visitors never overwrite each other's files.
> - **Bring Your Own Key (BYOK) or Local-Only:** Core editing, GCC compilation, GDB/MI debugging, assembly inspection, and exports work without an API key. For **Auto-Fix Agent**, **Socratic Tutor**, and **AI Chat**, enter your own Gemini, Anthropic, or OpenAI key in the encrypted browser vault (or configure server-side keys when self-hosting).
> - **Included runtimes on the live container:** `g++`, `gdb`, `python3`, plus in-browser workers for JavaScript, TypeScript, SQL (SQLite WASM), HTML/CSS/JS Live Preview, and Pseudocode.

---

## System & Agentic Architecture

Every AI-proposed C/C++ repair in **Auto-Fix Agent** mode is verified against the real `g++`/`gcc` compiler and executed in an OS-enforced sandbox before it is surfaced to the user as a **Verified by GCC + Sandbox** diff.

```mermaid
flowchart LR
    subgraph Client["Browser Frontend (React 19 + Monaco + IndexedDB)"]
        UI["Editor & AiRail (Chat / Auto-Fix / Socratic)"]
        Timeline["AgentTraceTimeline & SHA-256 Diff Preview"]
        UI --> Timeline
    end

    subgraph Server["Express + WebSocket Server (Node.js)"]
        API["REST / SSE (/api/run, /api/ai/stream, /api/ai/agent-repair)"]
        WS["WebSockets (/ws/exec, /ws/debug)"]
        Agent["Closed-Loop Repair Agent (maxIterations = 4)"]
        Socratic["Socratic Tutor Prompt Engine (EN / Khmer)"]
        API --> Agent
        API --> Socratic
    end

    subgraph Toolchains["Native Execution & Verification Layer"]
        GCC["GCC g++/gcc (SARIF 2.1.0 Diagnostics)"]
        Sandbox["OS Sandbox (Win32 Job Object / Linux ulimit + non-root)"]
        GDB["GDB/MI Step Debugger (gdb -i=mi)"]
    end

    LLM["LLM Provider (Gemini / Anthropic / OpenAI / Ollama)"]

    UI -- "HTTPS / SSE" --> API
    UI -- "Interactive I/O & Debug" --> WS
    Agent -- "Compile & Parse SARIF" --> GCC
    GCC -- "Structured Diagnostics" --> Agent
    Agent -- "Execute Binary + stdin" --> Sandbox
    Sandbox -- "exitCode + stdout/stderr" --> Agent
    Agent <-- "SEARCH/REPLACE Patches" --> LLM
    Socratic <-- "Hints & Guiding Questions" --> LLM
    WS <--> Sandbox
    WS <--> GDB
    Agent -- "SSE trace_step & verified_patch" --> Timeline
```

---

## Empirical Evaluation Results (`cpp_bug_bench`)

To validate whether closed-loop compiler and sandbox feedback improves C++ bug repair over single-shot prompting, the repository includes a reproducible 20-case benchmark suite ([`evals/datasets/cpp_bug_bench.json`](./evals/datasets/cpp_bug_bench.json)) covering **Syntax & Type**, **Memory & Undefined Behavior**, **Logic & Algorithms**, and **CS Curriculum** bugs. Every benchmark case is pre-verified to fail `g++` compilation or runtime stdout matching before repair.

Full measured report: [`evals/results/benchmark-report.md`](./evals/results/benchmark-report.md) (`gemini-3.5-flash-lite`, `maxIterations = 4`, `N = 20`):

| Metric | Baseline (Single-Shot LLM) | Closed-Loop Verified Agent | Delta |
|---|---:|---:|---:|
| **Compile Pass Rate** | 95.0% (19/20) | **100.0% (20/20)** | **+5.0 pp** |
| **Test Pass Rate (End-to-End)** | 95.0% (19/20) | **100.0% (20/20)** | **+5.0 pp** |
| **Patch Valid Rate** | 100.0% (20/20) | **100.0% (20/20)** | 0.0 pp |
| **Avg Iterations** | 1.0 | 2.2 | +1.2 |
| **Avg Latency (ms)** | 4,790 ms | 6,208 ms | +1,418 ms |

### Category Breakdown

| Category | Cases | Baseline Test Pass | Agent Test Pass | Agent Avg Iter | Key Observation |
|---|---:|---:|---:|---:|---|
| **Syntax & Type** (`syntax_type`) | 5 | 100.0% (5/5) | **100.0% (5/5)** | 2.0 | Single repair pass + verification pass |
| **Memory & UB** (`memory_ub`) | 5 | 80.0% (4/5) | **100.0% (5/5)** | 2.2 | Recovered `mem-03` (dangling pointer after `std::vector` reallocation) on iteration 3 after baseline failed compilation |
| **Logic & Algorithms** (`logic_algo`) | 5 | 100.0% (5/5) | **100.0% (5/5)** | 2.0 | Verified against expected stdout in OS sandbox |
| **CS Curriculum** (`cs_curriculum`) | 5 | 100.0% (5/5) | **100.0% (5/5)** | 2.4 | Self-corrected `cs-02` (struct tie-break) and `cs-05` (prime sieve boundary) on iteration 3 via runtime stdout diffs |

Reproduce the benchmark locally with your own `.env` API key:

```bash
npm run eval -- --limit 3   # Quick 3-case smoke run
npm run eval                # Full 20-case benchmark -> evals/results/benchmark-report.md
```

---

## Socratic Tutor Mode (English & Khmer)

Standard coding assistants make it trivial for introductory CS students to paste an assignment, copy a working `SEARCH/REPLACE` patch, and bypass the debugging process entirely. **Socratic Tutor Mode** (`AiRail` → **Socratic Tutor**) flips that default into an active-learning workflow:

- **No First-Turn Solution Dumps:** Enforced at the system-prompt layer (`server/ai/prompts.ts` → `buildSocraticSystemPrompt`), the tutor refuses to emit complete code fixes or `SEARCH/REPLACE` blocks on the first turn.
- **Compiler-Grounded Guidance:** Cites exact **GCC SARIF line numbers** and diagnostic messages from the active editor buffer so hints point to the real root cause rather than generic advice.
- **Structured Pedagogical Cadence:** Responds with **1 focused conceptual hint** explaining *why* the compiler or runtime behavior occurred, followed by **1 targeted guiding question** that prompts the student to reason through the fix themselves.
- **Bilingual Support (`EN | ខ្មែរ`):** Students can toggle between **English** and **Khmer (`ខ្មែរ`)** directly in the `AiRail` header. In Khmer mode, conceptual explanations and guiding questions are written in clear Khmer while preserving C++ keywords, standard library symbols, and identifiers in English — lowering the language barrier for Cambodian CS students without diluting technical vocabulary.

---

## Engineering Decisions & Trade-Offs (ADRs)

| ADR | Decision | Trade-Off Accepted | Why It Wins Here |
|---|---|---|---|
| **ADR-1: Compiler-in-the-Loop Grounding** | Run `runCompilerVerifiedRepairAgent` in a bounded loop (`maxIterations = 4`) that feeds real GCC SARIF 2.1.0 errors and OS sandbox stdout/exit codes back into the LLM, with identical-diagnostic stall detection. | **+1,418 ms** average latency (+1.2 iterations) compared to single-shot prompting. | Eliminates unverified "looks plausible" patches — pushing end-to-end test pass rate from 95% to **100%** on `cpp_bug_bench` and surfacing a live `AgentTraceTimeline` with a **Verified by GCC + Sandbox** badge. |
| **ADR-2: `SEARCH/REPLACE` + SHA-256 Stale-Patch Guards** | Express AI edits as localized `SEARCH/REPLACE` blocks anchored to a SHA-256 `baseHash` of the original file, verified before applying in the Diff Preview. | Slightly stricter model formatting requirements than raw full-file code dumps. | Prevents silent truncation of long files and guarantees that edits made by the user while the agent is streaming cannot be clobbered by a stale patch. |
| **ADR-3: OS-Enforced Sandboxing** | Execute compiled binaries inside Windows Job Objects (`sandbox/win32_sandbox.cpp`) on Windows and `timeout --foreground` + `ulimit` + non-root `sandbox` user (`sandbox/unix_sandbox.sh`) on Linux/Docker. | Narrower isolation boundary than per-invocation microVMs (e.g., Firecracker). | Sub-second cold start and low memory overhead (<512 MB Render tier) while still enforcing wall-clock timeouts, memory caps, file-size limits, and fork/process containment. |
| **ADR-4: Socratic Pedagogical Guardrails** | Isolate tutoring into a dedicated `socratic_tutor` mode with explicit prompt-level anti-spoiler constraints and bilingual (`en` / `km`) instruction framing. | Prompt-level guardrails can be bypassed if a student switches back to `Auto-Fix Agent` or `Chat` mode. | Preserves full flexibility for developers and instructors while giving students a low-friction, zero-latency study mode that teaches debugging instead of copy-pasting. |

---

## Quick Walkthrough (What to Try First)

1. **Compile & Run C++:** Edit code in Monaco and press `Ctrl+Enter` (or click **Run**) to compile with `g++` and run in an isolated sandbox. Interactive `std::cin` / `scanf` prompts stream live in **Console**, or switch to **Batch stdin** / **Input (stdin)** for pre-filled input.
2. **Run Auto-Fix Agent:** Open the right **AI Rail**, switch the mode selector to **Auto-Fix Agent**, optionally enter **Test Stdin** and **Expected Output**, and submit. Watch each `compile`, `run`, `diagnose`, `patch`, and `verify` step stream live in **AgentTraceTimeline**, then review and apply the **Verified by GCC + Sandbox** diff.
3. **Learn with Socratic Tutor:** Switch the **AI Rail** to **Socratic Tutor**, choose `EN` or `ខ្មែរ`, and ask about a compiler error or logic bug to receive line-cited hints and guiding questions.
4. **Step Debug & Inspect Memory:** Press `Ctrl+Shift+D` to launch a real `gdb -i=mi` session. Step through lines, inspect the call stack and locals, and watch changed values highlight between steps in **Step & Memory**.
5. **View Intel Assembly:** Open the **Assembly** tab to inspect GCC-generated Intel x86-64 output (`-O0` / `-O2`) with bidirectional source-line highlighting.
6. **Try Other Languages or Export:** Create `.py`, `.js`, `.ts`, `.sql`, `.html`, or `.pseudo` files, or open **Export** (`Ctrl+K`) to download formatted **PDF**, **Word (`.docx`)**, or a **Workspace `.zip`**.

---

## Features

### 1. Real C/C++ Compilation, Debugging, Assembly & AI Agent
- **Native GCC Toolchain:** Compiles real C++ and C with capability-probed standard flags (`c++23`, `c++26`, `c++20`, `c++17`, `c23`, `c17`, `c11`), SHA-256 compile caching, and `<iostream>` precompiled header warm-up.
- **Structured SARIF Diagnostics:** Parses GCC SARIF 2.1.0 diagnostics into inline Monaco squiggles, the **Problems** tab, and structured context for the AI repair loop and Socratic tutor.
- **Closed-Loop Auto-Fix Agent (`POST /api/ai/agent-repair`):** Iteratively compiles, executes in the OS sandbox, checks exit codes and expected stdout, patches via `SEARCH/REPLACE`, and streams live `AgentTraceStep` events to `AgentTraceTimeline`.
- **Socratic Tutor (`EN | ខ្មែរ`) & AI Chat (`POST /api/ai/stream`):** Supports Gemini, Anthropic, OpenAI, and local Ollama endpoints with SHA-256-guarded Diff Previews and an encrypted client-side API key vault.
- **Real GDB/MI Debugger:** Step-over, step-into, step-out, continue, validated multi-file breakpoints, call stack frames, local variable inspection, and frame-over-frame delta highlighting over `/ws/debug`. Uses `-gdb-set mi-async off`, a `stopWaiter` identity guard, and standalone-newline preservation for `_IONBF` unbuffered `std::endl` chunks (`server/cpp/gdbMiSession.ts`) so **Step & Memory** output matches **Console**.
- **Compiler Error Gutter Dots:** Highlights every line with compiler errors via a centered red dot (`.diag-error-glyph`) just before the line number, a subtle line wash (`.diag-error-line`), overview-ruler markers, and line-grouped hover tooltips — including auto-showing the mobile gutter when errors are present.
- **Intel Assembly View:** On-demand `-S -masm=intel -fverbose-asm` output mapped to source lines.
- **OS-Enforced Sandboxing:** Windows Job Objects (`sandbox/win32_sandbox.cpp`) on Windows and `sandbox/unix_sandbox.sh` (`timeout --foreground`, `ulimit`, non-root `sandbox` user) on Linux/Docker.

### 2. Polyglot Workbench (48 Languages)

| Tier | Languages | How They Run | Special Dock Views |
|---|---|---|---|
| **Built-in Native & Browser Runtimes (8)** | **C++**, **C**, **Python 3**, **JavaScript**, **TypeScript**, **SQL (SQLite)**, **HTML / CSS / JS**, **Pseudocode** | `g++`/`gcc` + `gdb`, sandboxed `python3`, isolated Web Workers / Node.js, `sqlite3` / `sql.js` WASM Worker, sandboxed `<iframe>` (`allow-scripts` only) | `Console`, `Problems`, `Step & Memory` (C/C++/Pseudocode), `Assembly` (C/C++), `SQL Results` table, `Live Preview` |
| **Auto-Detected Toolchains (4)** | **Java**, **Go**, **Rust**, **C#** | Automatically enabled when `javac`, `go`, `rustc`, or `dotnet` is installed locally or in Docker | `Console`, `Problems` |
| **Syntax Highlighting (36)** | Kotlin, Swift, R, Bash, PHP, Ruby, Scala, Dart, Lua, Perl, Julia, Elixir, Clojure, F#, Pascal, Objective-C, MIPS Assembly, Solidity, WGSL, SystemVerilog, CSS/SCSS/Less, JSON, YAML, XML/SVG, Markdown, GraphQL, Dockerfile, PowerShell, Batch, INI/TOML, Tcl, Scheme, ABAP, Apex | Monaco syntax coloring (clearly labeled highlight-only — never fakes execution) | — |

- **Cross-Language Mismatch Detector:** Deterministically flags unmistakable foreign syntax (e.g., Python `def foo():` inside a `.cpp` file) after stripping comments and strings, offering a 1-click **Switch Language** action.
- **Omni-Dialect Pseudocode:** Runs offline in a Web Worker with full step-by-step memory snapshots across 5 dialects: **Universal**, **Textbook (`ACCEPT`/`DISPLAY`)**, **Cambridge IGCSE / A-Level**, **French Algorithme (`LIRE`/`AFFICHER`)**, and **IB / AP CSP**.

### 3. Design System, Exports & Mobile Support
- **Drafting Slate Typography & Theme:** Self-hosted **`Schibsted Grotesk`** (UI sans, `400–700` + italic), **`Newsreader`** (editorial serif display headings), and **`IBM Plex Mono`** (`400–700` + italic comments, tabular numerals, `15px` default editor size, ligatures off by default) bundled via `@fontsource` under CSP `font-src 'self' data:`. Ships flat **Drafting Slate** Dark (`#0F1216` / `#4EB6C2`) and Light (`#F7F8FA` / `#0E5A64`) themes with zero leftover neon glow or blur chrome.
- **Two-Pane Split Export Studio:** Export single files or multi-file selections to **PDF** (`.pdf`), **Word** (`.docx`), **Workspace Archive** (`.zip`), or **Raw Source** with a live preview pane.
- **Responsive Layout & Mobile Ergonomics:** Resizable/collapsible File Rail (`Local Disk` / `Sandbox` switcher), Bottom Dock, and AI Rail with Focus/Zen mode (`Ctrl+\`). On phones (`< 768px`), the AI Rail collapses into a sleek `48px` header bar with an expandable controls drawer, moves the `Admin Key Locked` bar into the scroll stream, and uses a compact single-row composer with `44×44px` touch targets. Includes a Capacitor **Android APK** project.

---

## Run Locally

### Prerequisites
- **Node.js** `>= 24.0.0` (Node 20.11+ also supported in CI/dev) and `npm`
- **Optional (for native C/C++/Python execution & debugging):** `g++`/`gcc`, `gdb`, and `python3` on your `PATH` (in-browser JS/TS, SQL, HTML Live Preview, and Pseudocode work without them)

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
The multi-stage [`Dockerfile`](./Dockerfile) builds the Vite frontend and runs a hardened non-root `sandbox` container with Node, `g++`, `gdb`, and `python3`:

```bash
# Slim image (recommended for 512 MB RAM tiers)
docker build -t cpp-ai-studio .
docker run --rm -p 3001:3001 cpp-ai-studio

# Optional: include OpenJDK, Go, and Rust toolchains (larger image, 1 GB+ RAM recommended)
docker build --build-arg INSTALL_POLYGLOT_TOOLCHAINS=true -t cpp-ai-studio-polyglot .
```

### Render
[`render.yaml`](./render.yaml) is preconfigured for Render Docker deployment with `/api/health` checks, `PUBLIC_CLOUD_MODE=true`, `ALLOW_LOCAL_ENDPOINTS=false`, `MAX_CONCURRENT_COMPILES=2`, and `buildFilter.ignoredPaths` (`*.md`, `**/*.md`) so docs-only commits skip auto-deploy while any code or config change still redeploys.

### Key Environment Variables (from [`.env.example`](./.env.example))

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | Server listen port (injected automatically by Render) |
| `HOST` | `127.0.0.1` (dev) / `0.0.0.0` (prod/Docker) | Network interface to bind |
| `PUBLIC_CLOUD_MODE` | `false` (`true` in Docker) | Serves server `workspace/` read-only, gates server-key AI routes behind admin unlock (BYOK headers still supported), disables local Ollama endpoints |
| `ALLOW_LOCAL_ENDPOINTS` | `true` (`false` in cloud) | Allows backend AI routes to reach local Ollama (`127.0.0.1:11434/v1`) |
| `ALLOWED_ORIGINS` | Localhost dev origins | Comma-separated CORS/WebSocket origin allowlist (supports wildcard subdomains like `https://*.onrender.com`) |
| `MAX_CONCURRENT_COMPILES` | `2` | Limits parallel native compiles to prevent OOM on small containers |
| `ADMIN_UNLOCK_PASSWORD` | *(unset)* | Optional password to unlock server-side AI keys in `PUBLIC_CLOUD_MODE` |
| `ADMIN_SESSION_SECRET` | *(auto-generated)* | Secret used to sign admin unlock session cookies |
| `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | *(unset)* | Server-side API keys for AI Chat, Socratic Tutor, Auto-Fix Agent, and `npm run eval` |
| `GEMINI_MODEL` | `gemini-4-hydrogen` | Default Gemini model for AI streaming & repair agent |
| `GEMINI_WATCHDOG_MODEL` | `gemini-3.5-flash-lite` | Default fast Gemini model for lightweight prediction / eval runs |

---

## Android APK (Capacitor)

The repository maintains an **Android-only** Capacitor project under `android/` and a GitHub Actions workflow ([`.github/workflows/build-apk.yml`](./.github/workflows/build-apk.yml)) that installs Android SDK `platforms;android-36` + `build-tools;36.0.0` and compiles/publishes an offline-capable Android APK on pushes to `main`.

- **In-app offline execution:** Pseudocode (with step debugger), JavaScript, TypeScript, SQL (`sql.js` WASM), and HTML/CSS/JS Live Preview.
- **Remote native toolchains:** Point **Settings → General → Backend Server URL Override** at an HTTPS Docker runner (such as the Render instance) for GCC/G++, GDB/MI, and Auto-Fix Agent. (`usesCleartextTraffic` is disabled in `AndroidManifest.xml`, so plain `http://` LAN servers are blocked.)
- **Debug signing caveat:** CI currently runs `./gradlew assembleDebug` without a persisted release keystore, so each workflow run signs with an ephemeral debug key (`versionCode 1`). Upgrading across separately built APKs may fail with *"App not installed"* unless the previous build is uninstalled first.

To build/sync locally:
```bash
npm run apk:sync    # npx cap sync android
npm run apk:build   # npm run client:build && npx cap sync android
```

> **iPhone / iPad:** No standalone iOS app or `.ipa` is maintained. Open [https://cpp-ai-ide-docker.onrender.com](https://cpp-ai-ide-docker.onrender.com) in Safari → **Share → Add to Home Screen** to use the hosted web app with live GCC/GDB.

---

## Testing, Evaluation, Linting & CI

TypeScript runs with `strict: true`, `noUnusedLocals: true`, and `noUnusedParameters: true` (`tsconfig.json`), and build/type-only packages live in `devDependencies`.

```bash
npm run typecheck         # TypeScript check across src, server, shared, tests, e2e
npm run lint              # Biome 2.6.12 lint (biome.json; non-blocking in CI)
npm run build             # Alias for client:build (tsc -p tsconfig.build.json --noEmit && vite build)
npm run test              # All Vitest suites (unit + integration)
npm run test:unit         # Unit & contract tests (tests/unit/ — 20 files, 176 tests)
npm run test:integration  # API, toolchain, WebSocket & sandbox tests (tests/integration/)
npm run test:e2e          # Playwright Chromium E2E tests (e2e/)
npm run eval              # Run 20-case C++ bug-repair benchmark (supports --limit N)
```

[`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs on `ubuntu-24.04` (Node, `g++`, `gdb`, `python3`) for pushes to `main` and pull requests: `npm ci` → `npm run typecheck` → `npm run lint -- --reporter=summary` (`continue-on-error: true` while legacy lint findings are resolved) → `npm run build` → `npm test`.

---

## Project Structure

```text
cpp-ai-ide/
├── shared/          # Shared TS types (AgentMode, AgentRepairEvent, etc.), language catalog (48 langs), SSE parser, SEARCH/REPLACE + SHA-256 patcher, foreign syntax detector, pseudocode engine
├── server/          # Express + WebSocket (/ws/exec, /ws/debug) backend
│   ├── cpp/         # gccRunner, sarifParser, gdbMiSession, sandboxRunner
│   ├── runners/     # Capability-probed polyglot runner registry & process helpers
│   ├── ai/          # aiService, repairAgent (closed-loop GCC+sandbox agent), prompts (Socratic EN/km & repair prompts)
│   └── workspace/   # Hardened local/read-only workspace service
├── evals/           # Quantitative C++ bug-repair evaluation harness
│   ├── datasets/    # cpp_bug_bench.json (20 pre-verified C++20 bug cases)
│   ├── run_eval.ts  # Baseline single-shot vs. closed-loop verified agent runner
│   └── results/     # latest.json & benchmark-report.md
├── sandbox/         # win32_sandbox.cpp (Windows Job Objects) & unix_sandbox.sh (Linux/Docker limits)
├── scripts/         # Windows silent dev launcher helpers (dev-silent.{cmd,ps1,vbs})
├── src/             # React 19 + Monaco Editor + Tailwind frontend
│   ├── components/  # Layout rails, dock tabs (Console, Problems, Step & Memory, Assembly, SQL, Live Preview), modals, ai/ (AiRail, AgentTraceTimeline, DiffPreview)
│   ├── hooks/       # Compiler, debugger, workspace, theme, and useAiAssistant (Chat / Auto-Fix Agent / Socratic Tutor)
│   ├── services/    # API/WS clients (streamAgentRepair), Web Workers (JS/SQL/Pseudocode), IntelliSense, exports
│   ├── storage/     # IndexedDB store & encrypted cryptoVault
│   └── types/       # Frontend workbench state contracts
├── android/         # Capacitor Android project (Android-only)
├── .github/workflows/ # ci.yml (typecheck, Biome lint, build, Vitest) & build-apk.yml (Android APK)
├── tests/           # Vitest unit (20 files) & integration suites
├── e2e/             # Playwright end-to-end specs
├── biome.json       # Biome 2.6.12 lint-only configuration
├── tsconfig.json / tsconfig.build.json # Strict TS config (noUnusedLocals/Parameters)
├── vite.config.ts / vitest.config.ts / playwright.config.ts
├── Dockerfile       # Multi-stage Node + g++ + gdb + python3 runtime
└── render.yaml      # Render Docker Blueprint
```

For deeper design notes, see [`DESIGN.md`](./DESIGN.md), [`ARCHITECTURE.md`](./ARCHITECTURE.md), and [`UI-SPEC.md`](./UI-SPEC.md).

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
| `Ctrl + ,` | Open Settings |
| `Esc` | Exit Focus Mode |

*(On macOS, use `Cmd` in place of `Ctrl`.)*

---

## License

Licensed under the [MIT License](./LICENSE).

# System & Compiler Architecture — Ground-Up Rebuild (`C++ AI Studio`)

**Architectural thesis:** A **unified, capability-probed workbench** (**`v3.3.8`**, `engines.node >=24.0.0`) built around **real GCC (`g++ 16.2.0`) + GDB/MI (`18.1`)** inside an **OS-enforced execution sandbox**, **Gate B1 zero-setup polyglot checkers (`server/checkers/` + `shared/pseudocode/analyzer.ts`)**, an **all-language `LanguageRunner` + Cross-Language Mismatch Detector (`detectForeignLanguageSyntax`)**, the **Drafting Slate design system** (self-hosted `Schibsted Grotesk`, `Newsreader`, and `IBM Plex Mono`), **restored AI Rail with hash-verified Diff Preview (`3825f34`)**, **Firebase Auth gate + Firestore cross-device sync (`70e56b0`, `2d05980`)**, **zero-token PDF/DOCX/OCR File Upload Card importer**, **Two-Pane Split Export Studio (PDF + DOCX + ZIP)**, and an **Android-only Capacitor offline wrapper**.

---

## 1. Host Baseline & Target Deployment Matrix

Verified host environment on Windows (`d:\C++ compiler with ai agent`):

| Component | Verified Status on Windows Host | Rebuild Implication |
|---|---|---|
| **C/C++ Compiler** | `g++` / `gcc` **16.2.0** (WinLibs MinGW-W64 UCRT), `cmake` **4.4.4**, `mingw32-make`, `ninja` | Primary native compiler (`-std=c++23` default; `c++26`, `c++20`, `c++17` selectable). Compile a tiny Win32 sandbox launcher `.exe` directly with `g++` (zero MSVC/`node-gyp` dependency). |
| **Diagnostics & ASM** | `-fdiagnostics-format=sarif-stderr` (SARIF 2.1.0), `-S -masm=intel` | **`-fdiagnostics-format=json` is removed in GCC 16** — use `sarif-stderr`. `clangd` is absent on host; design an LSP-compatible `DiagnosticsProvider` interface so `clangd` drops in cleanly later. |
| **Debugger** | `gdb` **18.1** (`-q -i=mi` verified) | Drives real step debugging, call stack frames, and local variable inspection (`-stack-list-locals --simple-values`), replacing the broken 4,000-line TypeScript AST VM. |
| **Web / Scripting** | `node` **v24.18.0**, `npm` **12.1.0**, `python` **3.13.15** (with `sqlite3` **3.50.4**), `git` **2.55.0** | Powers Express/WS server, `tsx`/`tsc`, and Python/SQLite runners. |
| **Browser QA** | Playwright **1.65.1** (`chromium-1255` cached in `%LOCALAPPDATA%\ms-playwright`) | Add `@playwright/test` to `devDependencies` and wire full-stack E2E tests alongside `vitest`. |
| **Static Analysis & Caching** | **`Cppcheck 2.22.0`**, **`ccache 4.14.2`** (both installed locally) | Available for offline static C/C++ analysis and incremental rebuild acceleration. |
| **Sanitizers (Verified Unavailable)** | **`-fsanitize=address`**, **`-fsanitize=undefined`**, **`-fsanitize=thread`** fail to link on WinLibs MinGW-W64 `g++ 16.2.0` (`ld.exe: cannot find -lasan / -lubsan / -ltsan`) | Do **not** assume ASan/UBSan/TSan work on the local Windows host; run sanitizer checks in Linux/Docker CI instead. |
| **Absent / Removed** | `clang++`, `clang-tidy`, `clangd`, `valgrind`, `cl` (MSVC), `docker`, `wsl`, `java`, `gradle`, `go`, `rustc`, `php`, `ruby`, local Android SDK, standalone **iOS** (`ios/`, `@capacitor/ios`, `build-ipa.yml` removed) | **Android APK** builds run via Capacitor (`android/`, `@capacitor/{core,android,cli}`) in GitHub Actions (`build-apk.yml`). Enable Java/Go/Rust/C# dynamically via `GET /api/capabilities` when present locally or built into the Docker image. |

### Hosting Decision: Host Locally First (Portable Cloud-Ready Design)

- **Primary Execution Target (Host Locally First):** Run `npm run dev` directly on the local Windows PC (`g++ 16.2.0`, `gdb 18.1`, `python 3.13.15`, `node 24.18.0`) backed by the real `workspace/` directory (`1.cpp`–`12.cpp`) and the Win32 Job Object sandbox (`sandbox/win32_sandbox.cpp`).
- **Portable Future Cloud & Browser Workers:** Keep `Dockerfile`, `render.yaml` (`runtime: docker`), `ALLOWED_ORIGINS`, `PUBLIC_CLOUD_MODE`, and client `VITE_API_BASE_URL` / Settings backend URL cleanly wired so the app deploys unchanged to Docker hosts later, while `sql.js`, the JS/TS Web Worker, `shared/pseudocode/`, and the sandboxed HTML Live Preview stay functional offline without downloading a 50 MB `@yowasp/clang` Wasm bundle right now.

### Hosting Reality Check: Vercel vs. Docker Cloud vs. Local PC

| Host / Target | Native `g++` / `gdb` | Persistent WebSockets | Filesystem & Limits | Fit for `C++ AI Studio` |
|---|---|---|---|---|
| **Local PC (Windows / Linux / macOS)** | Yes (`g++ 16.2` + `gdb 18.1` verified) | Yes (unlimited local WS) | Full `workspace/` disk + `IndexedDB` | **Best primary dev target** (Win32 Job Object / Unix sandbox). |
| **Vercel (Serverless / Fluid)** | **No** (Amazon Linux Lambda; no `g++`; **250 MB** uncompressed bundle cap) | **Limited** (beta WS pinned to function max duration — drops long debug/terminal sessions) | Read-only except ephemeral `/tmp` (~512 MB shared with RAM); Hobby 10s / Fluid max timeouts | **Static Frontend + AI SSE Proxy ONLY** (`Browser-Only` mode). Cannot host native `g++`/`gdb` backend. |
| **Railway (Docker)** | **Yes** (custom `Dockerfile`) | **Yes** (WS exempt from HTTP duration limits while active) | **0.5 GB RAM / 1 vCPU** free tier ($5/30d trial, then $1/mo credit); sleeps 5–10 min idle | Strong Docker option for low-traffic demos. |
| **Fly.io (Docker VM)** | **Yes** (custom `Dockerfile`) | **Yes** (full micro-VM WS) | Up to **3× 256 MB** VMs on $5/mo credit (**card required**) | Tight 256 MB RAM per free VM for `g++` C++23 compiles; fine on 512 MB+ tier. |
| **Koyeb (Docker)** | **Yes** (custom `Dockerfile`) | **Yes** (active WS prevents sleep) | **512 MB RAM / 0.1 vCPU / 2 GB SSD** (**card verification required**); 1 hr idle sleep | Good Docker free-tier fit for C++/Python/Node. |
| **Google Cloud Run** | **Yes** (custom `Dockerfile`) | **Capped** (max **60 min** WS request timeout; default 5 min; requires client reconnect) | Up to **32 GiB RAM** (Always-Free monthly CPU/GB-sec grant; **card required**); scales to zero | Best free RAM headroom for heavy C++23/polyglot Docker if client handles WS reconnect. |
| **Render (Docker)** | **Yes** (`runtime: docker`, replacing broken `runtime: node`) | **Yes** (severed on spin-down; 30s `SIGTERM` window) | **512 MB RAM**, ephemeral FS, **15-min** idle spin-down (~1 min cold start), `PORT=10000` | Viable only after switching `render.yaml` to `runtime: docker` + concurrency cap. |

> **Docker Image Profile Decision:** A lean default `Dockerfile` (**`node:24-bookworm-slim`**, matching `engines.node >=24.0.0` + `g++` + `gdb` + `python3`, with `--no-audit --no-fund` and `rm -rf /root/.npm`) fits comfortably inside **512 MB RAM** containers when concurrent compiles are bounded (`max 2`). Adding `openjdk` + `rust` + `golang` + `.NET SDK` bloats the image to multi-GB and risks OOM on 256–512 MB free tiers — expose an explicit **`ARG INSTALL_POLYGLOT_TOOLCHAINS=false`** build profile so full polyglot toolchains install cleanly on 1 GB+ Docker targets without breaking slim deploys.

### Browser-Only C++ Wasm Reality Check (`Vercel` / Offline Fallback)
- **Viable Engine:** `@yowasp/clang` (`wasm32-wasi` Clang/LLD + `libc++` via in-memory VFS) or Wasmer JS SDK running inside a **dedicated Web Worker**.
- **Hard Constraints:** Compressed download is **30–50+ MB** (**100+ MB uncompressed**); C++23 `<iostream>`/`<format>`/`std::ranges` templates require ~8 MB Wasm stack and large resizable `WebAssembly.Memory` (risking OOM on constrained mobile tabs); `wasm32` uses 4-byte pointers; no `std::thread`, native sockets, or `gdb -i=mi` step debugging.
- **Architectural Rule:** **Lazy-load `clang-wasm` on demand** (with explicit download progress UI and Worker `terminate()` timeout) ONLY when operating in `Browser-Only (Vercel/Offline)` mode without a native backend. **Never** bundle Wasm compilers into the initial app chunk, and **never** call dead public Piston (`emkc.org`, HTTP 401 since Feb 15, 2026).

> **Legacy Removals (Completed):** Removed `local-cpp-bridge.mjs`, `server/admin/admin_protocol.ts`, `monitor.py`, the custom C++ AST VM, `@google/generative-ai`, and standalone iOS packaging (`ios/`, `.github/workflows/build-ipa.yml`, `@capacitor/ios`). Capacitor **Android** (`android/`, `@capacitor/{core,android,cli}`) is actively maintained. The Right AI Rail, Diff Preview, and Settings `AI & Vault` tab were **restored in `3825f34`**.

---

## 2. C++ Compilation, Execution, Diagnostics & Debugging Architecture

### 2.1 Compiler Invocation & Multi-File Resolution
Every C/C++ compile runs inside a freshly created ephemeral directory (`tmpDir`, `0700` on Unix) via `spawn(compilerBin, args, { shell: false })` — **never** shell string interpolation.

- **Standards Selector:** Default **`-std=c++23`** (verified with `<print>`/`std::println` on `g++ 16.2.0`); user-selectable **`c++26`**, **`c++23`**, **`c++20`**, **`c++17`** (plus `c17`/`c23` for `.c`).
- **Build Modes:**
  - `single` (default for independent files like `workspace/1.cpp`–`12.cpp`): Compiles the active file plus any non-`main()` companion `.cpp` units whose matching local header (`#include "foo.h"`) is included. Avoids brittle regex stripping of `int main()` by **never passing multiple `main()` TUs** in `single` mode.
  - `multi`: Compiles all `.cpp`/`.c` files in the workspace (`-I<tmpDir>`) and surfaces real `ld` linker diagnostics if duplicate `main()` definitions exist.
- **Fast Compile Path & Caching:** `-O0 -pipe -Wall -Wextra`, SHA-256 LRU binary cache (up to 20 binaries keyed on compiler version + flags + source tree hash), and optional `.gch` PCH for `<iostream>`, `<string>`, `<vector>`, `<algorithm>`, `<cmath>`, `<print>`.

### 2.2 Structured Diagnostics (`SARIF 2.1.0` + LSP-Ready Boundary)
```text
g++ -std=c++23 -fsyntax-only -fdiagnostics-format=sarif-stderr <files...>
```
1. **SARIF Parser (`server/cpp/sarifParser.ts`):** Maps `runs[0].results[]` into `CompilerDiagnostic` (`fileName`, `severity`, `line`, `column`, `endLine`, `endColumn`, `message`, `ruleId`, `fixes[]`). Includes **GCC 16.2.0 SARIF+PCH retry** handling so precompiled headers do not break structured diagnostics.
2. **Sanitization Guard:** Strip `invocations[].arguments`, `originalUriBaseIds`, and host `tmpDir` prefixes before returning diagnostics or raw stderr.
3. **LSP Drop-In Boundary:** Both `sarif-stderr` and any future `clangd` WebSocket JSON-RPC adapter emit the identical `CompilerDiagnostic[]` contract for Monaco markers and the **Problems** table.

### 2.3 Intel Assembly Output (`-S -masm=intel`)
- Compile on demand with `g++ -std=<std> -O<0|2> -g1 -S -masm=intel -fverbose-asm <entry> -o out.s`.
- Parse `.loc <fileId> <line> <col>` directives to return `{ asmLines: { text: string; sourceLine?: number }[] }` for Godbolt-style bidirectional source-to-assembly line highlighting.

### 2.4 Live Interactive I/O (`WS /ws/exec`)
`workspace/3.cpp`–`12.cpp` print un-newlined prompts (`cout << "Enter ...: ";`) followed by `cin >> var;`:
- **Batch Mode (`POST /api/run`)** for pre-supplied `stdin` and automated tests.
- **Interactive Mode (`WS /ws/exec`)** streaming `stdout`/`stderr` chunks in real time and piping client `{ type: 'stdin', data }` directly to `child.stdin` (with optional C `setvbuf(stdout, NULL, _IONBF, 0)` constructor toggle for raw `printf` prompts). Enforces 30s idle / 60s wall-clock limits and explicit `{ type: 'kill' }`.

### 2.5 Real Step-by-Step Debugger (`gdb -q -i=mi` on `WS /ws/debug`)
Replaces the scrapped AST VM for C/C++ using real `gdb -q -i=mi` against `g++ -std=<std> -g -O0` (with WinLibs `mingw64\bin` in `PATH` or `-static` so DLLs resolve cleanly):
- Drives `-gdb-set mi-async off`, `-break-insert` (validated multi-file breakpoints from `890d93b`), `-exec-run`, `-exec-next`, `-exec-step`, `-exec-finish`, `-exec-continue`, `-gdb-exit`.
- **`stopWaiter` race guard & unbuffered newline preservation:** `runExecAndAwaitStop` captures `myWaiter` before `await sendMiCommand(miExecCmd)` and only sets `inferiorRunning = true` / calls `armStdinWatcher()` if `stopWaiter === myWaiter` on resume — preventing same-chunk `^running` + `*stopped` records from marking a stopped inferior as running. `handleParsedLine` normalizes trailing `\r` and preserves empty lines (standalone `"\n"` chunks emitted by `_IONBF` `std::endl`) as inferior stdout while `inferiorRunning` is `true`, keeping **Step & Memory** stdout aligned with **Console**.
- Captures `-stack-list-frames`, `-stack-list-locals --simple-values`, `-stack-list-arguments --simple-values`, and bounded pointer dereferences via `-data-evaluate-expression`.
- Client computes frame-over-frame diffs (`changedVariables[]`) for Python-Tutor-style **delta highlighting**. Limit 1 active debug session per client, 60s idle TTL, full process-tree cleanup on WS close.

### 2.6 OS Execution Sandbox (Windows & Linux/Docker)

| Environment | Isolation Mechanism | Enforced Limits |
|---|---|---|
| **Windows (Local Host)** | **`sandbox_exec.exe`** (Win32 C++ wrapper compiled from `sandbox/win32_sandbox.cpp` via host `g++ 16.2.0`; zero MSVC/`node-gyp` dependency) using **Windows Job Objects** (`CreateJobObjectW`, `SetInformationJobObject`, `CREATE_SUSPENDED` + `AssignProcessToJobObject`, `CreateRestrictedToken` when supported). | `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` (entire tree killed on crash/timeout), `ActiveProcessLimit = 4`, `JobMemoryLimit = 256 MB`, `JOB_OBJECT_UILIMIT_NONE`, **10s** batch / **60s** interactive timeout, **1 MB** output cap, isolated `tmpDir`. |
| **Linux / Docker Cloud** | Unprivileged `sandbox` UID/GID + `tmpDir` (`0700`) + `sandbox/unix_sandbox.sh` (`timeout --foreground` from `890d93b`, preventing orphan process hangs and distinguishing signals/timeouts from real OOM) + `ulimit` (`-t`, `-v`, `-u`, `-f`). | **10s** CPU/wall-clock, **256 MB** RAM (safe under 512 MB container), max 32 procs, **1 MB** output cap, `-pid` process-group `SIGKILL` cleanup. |

---

## 3. All-Language `LanguageRunner` & Cross-Language Mismatch Detector

### 3.1 Capability-Probed Runner Registry (`GET /api/capabilities`)
On boot, the server probes installed runtimes and returns exact capabilities alongside current hosting mode (`local` | `docker` | `browser-only`):

| Language | Execution Backend (Local / Docker) | Browser-Only (`Vercel` / Offline) | Dock Output / Special Capabilities |
|---|---|---|---|
| **C++ / C** | `g++ 16.2` (`c++23`/`26`/`20`/`17`, `c17`/`c23`) + `gdb -i=mi` + OS Sandbox | Lazy opt-in **`@yowasp/clang` Wasm Worker** | `Console`, `Problems` (SARIF), `Step & Memory`, `Assembly` |
| **Python 3** | `python 3.13` (`-I -B` in OS Sandbox; `ast.parse` syntax check) | Optional lazy Pyodide Worker | `Console`, `Problems` |
| **JS / TS** | Sandboxed `node` / `tsx` subprocess | **Isolated Web Worker** (`worker.terminate()`) | `Console`, `Problems` (replaces unsafe main-thread `new Function()`) |
| **SQL (SQLite)** | Python stdlib `sqlite3` (`3.50.4`) reading file-backed `script.sql` (`:memory:`) | **`sql.js` WASM Worker** | Structured **`SQL Results` table** (`{ columns, rows }[]`) + `Console` |
| **HTML / CSS / JS** | Client-rendered (no server exec needed) | **Sandboxed `<iframe sandbox="allow-scripts">`** (no `allow-same-origin`) | **`Live Preview` pane** |
| **Universal Pseudocode** | Shared TS engine (`shared/pseudocode/`) | **Identical TS engine in Web Worker** (100% offline parity) | `Console`, `Problems`, `Step & Memory` |
| **Java, Go, Rust, C#** | Auto-enabled **only** when `javac`/`go`/`rustc`/`dotnet` SDK is detected locally or installed in Docker (`INSTALL_POLYGLOT_TOOLCHAINS=true`) | Marked `"Requires Local/Docker Toolchain"` | `Console`, `Problems` (never routed to dead Piston) |
| **30+ Extra Languages** | Monaco syntax highlighting built-in (`ruby`, `php`, `swift`, `kotlin`, `bash`, `r`, `json`, `yaml`, `markdown`, `rust`, `go`, etc.) | Monaco highlighting + explicit `"Highlight-Only (No Runtime)"` badge | Never fakes execution |

### 3.2 Zero-Setup Polyglot Checkers (`server/checkers/` & `shared/pseudocode/analyzer.ts`)
Gate B1 adds capability-probed static checkers routed behind the same `CompilerDiagnostic[]` contract:
- **C / C++ (`server/checkers/cppCheckers.ts`):** Strict GCC flags, `Cppcheck` (`2.22.0` local), GCC `-fanalyzer`, and `ccache` (`4.14.2` local) wrapper detection.
- **JS / TS (`server/checkers/jsTsChecker.ts`):** Syntax & diagnostic probing via local Node/TypeScript tooling.
- **Python (`server/checkers/pythonAstChecker.ts`):** Python AST diagnostics without executing user code.
- **HTML / SQL (`server/checkers/webSqlChecker.ts`):** Deterministic HTML and SQL syntax checking.
- **Pseudocode (`shared/pseudocode/analyzer.ts`):** Static analyzer complementing the omni-dialect interpreter (`shared/pseudocode/`).

### 3.3 Universal Pseudocode Engine (`shared/pseudocode/`)
Preserves all 5 dialects (`universal`, `textbook`, `cambridge`, `french`, `ib_ap`): case-insensitive keywords, zero semicolon requirement, `<-` / `←` / `:=` / `=` / `SET..TO`, `{var}` interpolation, zero-space quotes (`Display"Hello"`), `OUTPUT`/`PRINT`/`DISPLAY`/`AFFICHER`, `INPUT`/`ACCEPT`/`LIRE`, `IF..ENDIF`, `FOR..TO..STEP..NEXT`, `WHILE..ENDWHILE`, `REPEAT..UNTIL`, `FUNCTION`/`PROCEDURE`, 1D/2D arrays, and full step snapshots.

### 3.4 Cross-Language Mismatch Detector (`shared/foreignSyntaxDetector.ts`)
Shared deterministic static analyzer (0ms, runs in browser on edit/paste AND server-side) that separates **foreign-language code** from real compiler syntax errors:

1. **Comment & String Stripping First:** Strips active-language comments and string/char literals so `std::cout << "def foo():";` in C++ never triggers false positives.
2. **Typed Output (`ForeignSyntaxDiagnostic`):** Emitted distinctly from compiler errors (mapped to `--diag-foreign` in `UI-SPEC.md`):
   ```typescript
   export interface ForeignSyntaxDiagnostic {
     category: 'foreign_syntax';
     line: number;
     column: number;
     endColumn: number;
     selectedLanguage: SupportedLanguageId;
     detectedLanguage: SupportedLanguageId;
     matchedConstruct: string;
     message: string;
     actions: [
       { type: 'switch_language'; label: string; targetLanguage: SupportedLanguageId },
       { type: 'convert_with_ai'; label: string; sourceLanguage: SupportedLanguageId; targetLanguage: SupportedLanguageId }
     ];
   }
   ```
3. **Rule Matrix (Selected vs. Unmistakable Foreign Constructs):**
   - **Python** (`def name(...):`, `elif ...:`, `from x import y`, `__name__ == "__main__"`, un-semicoloned `print(...)`)
   - **C / C++** (`#include <...>`, `std::cout`/`std::cin`/`std::endl`, `cout <<`, `cin >>`, `int main(`)
   - **JS / TS** (`console.log/warn/error(`, `===` / `!==`, `const`/`let` + `=> {`, `interface Foo {`)
   - **Pseudocode** (`BEGIN`/`DEBUT`/`ALGORITHME`, `DISPLAY`/`OUTPUT`/`AFFICHER`/`ACCEPT`/`LIRE`, `DECLARE x : INTEGER`, `<-`/`←`, `ENDIF`/`ENDWHILE`)
   - **SQL** (`SELECT ... FROM`, `CREATE TABLE`, `INSERT INTO`, `ALTER TABLE`)
   - **HTML** (`<!DOCTYPE html>`, `<html>`/`<body>`/`<div>` outside C++ `#include <...>`)
   - **Java / Go / Rust** (`public static void main`, `System.out.println`, `package main` + `func main(`, `fn main(` + `println!(`)
4. **Action Contracts:** Both **"Switch to `<Lang>`"** and **"Convert with AI"** are wired in the active UI (`ProblemsTab.tsx`, `CodeEditor.tsx`, restored in `3825f34`).

---

## 4. AI Coding Assistant Architecture *(Restored in `3825f34`, Updated in `5bca894` / `45ec101` / `70e56b0`)*

> **Current UI Status:** Commit `3825f34` restored the right **AI Rail**, `Ctrl+Shift+A`, **Diff Preview** (`DiffEditor`), inline AI triggers (`Fix with AI` / `Convert with AI` / `Explain with AI`), and **Settings → AI & Vault**. Model defaults and failover chains are defined in `shared/geminiModels.ts`.

### 4.1 Single-SDK `@google/genai` + Multi-Provider SSE
Consolidate all LLM logic in `server/ai/aiService.ts` using **only `@google/genai`** for Google models (removing `@google/generative-ai`):

- **Fast Default Chat & Watchdog (`gemini-3.5-flash-lite`):** `DEFAULT_GEMINI_CHAT_MODEL` and `DEFAULT_GEMINI_FAST_MODEL` (`70e56b0`), supports `thinkingLevel: 'minimal'`, debounced watchdog with LRU cache and `5s` failover across the active model chain (`primary → gemini-3.5-flash-lite → gemini-3.8-flash → gemini-4-helium`).
- **Balanced Tier (`gemini-3.8-flash`):** Requires `thinkingLevel: 'low'` minimum (`supportsMinimalThinking()` returns `false`).
- **Gemini 4 Lineup (`45ec101`, `70e56b0`):** `gemini-4-helium` (supports `'minimal'` thinking), `gemini-4-hydrogen`, `gemini-4-neon` (**Pay-As-You-Go** notice in AI Rail), and `gemini-4-carbon` (**Pay-As-You-Go** notice). Deprecated aliases (e.g., `gemini-2.5-flash`, `gemini-4-argon`, `gemini-3.1-flash-lite`) are normalized via `normalizeGeminiModel()`.
- **Anthropic / OpenAI / Ollama:** Normalized behind the same SSE event schema; Ollama (`127.0.0.1:11434/v1`) enabled only when `!isCloudProduction && ALLOW_LOCAL_ENDPOINTS === 'true'`.

### 4.2 Unified SSE Protocol, Cancellation & Credential Security
`POST /api/ai/stream` (`text/event-stream`, `X-Accel-Buffering: no`) emits:
```typescript
export type AIStreamEvent =
  | { type: 'thought'; delta: string }
  | { type: 'text'; delta: string }
  | { type: 'patch'; patch: ProposedPatch }
  | { type: 'error'; message: string; code?: string }
  | { type: 'done'; model: string; usage?: { inputTokens?: number; outputTokens?: number } };
```
- **True Cancellation:** `req.on('close', () => abortController.abort())` propagates `signal` directly into `@google/genai`, Anthropic, OpenAI, and Ollama streams.
- **Shared CRLF-Safe SSE Parser (`shared/sseParser.ts`):** Handles split chunks and `\r?\n\r?\n` frames cleanly without dropping parse errors.
- **Key & SSRF Hygiene:** Always send Gemini keys in **`x-goog-api-key`** HTTP headers (never URL `?key=`). Run `redactSecrets()` on all errors/logs. Enforce `isSafeEndpoint()` blocking private CIDRs, cloud metadata IPs, integer/octal IPs, and loopback in production.

### 4.3 Context Envelopes & Hash-Verified `SEARCH/REPLACE` Diffs
1. **Envelope:** `{ fileName, baseHash: sha256(code), totalLines, cursorLine, selectionRange?, activeLanguage, diagnostics, foreignDiagnostics, numberedCodeWindow }` (`1 | ...` lines, bounded window for >400-line files, plus explicit `@file` / `@terminal` attachments).
2. **Patch Format:** Model proposes edits in fenced `SEARCH/REPLACE` blocks (or structured patch payload) referencing exact lines `1..totalLines`.
3. **Verification & Application (`Propose -> Diff Preview -> Accept/Reject`):**
   - Reject auto-apply if `currentFileSha256 !== patch.baseHash` (prompt to re-verify).
   - Require **exactly 1 exact match** of `SEARCH` in the target file (`\r\n`/`\n` normalized only when unambiguous; never global `String.replace()` or blind line splicing).
   - Preview in Monaco **`DiffEditor`**; **Accept** applies via `editor.executeEdits('ai-patch', ...)` preserving `Ctrl+Z` undo.

---

## 5. Auth Gate, Cross-Device Sync, Persistence, File Importer, Mobile/APK & Security

### 5.1 Firebase Auth Gate & Firestore Cross-Device Sync (`3825f34`, `70e56b0`, `2d05980`)
- **Auth Gate (`src/hooks/useAuth.ts`, `src/services/authService.ts`, `src/components/modals/AuthModal.tsx`):** Activated when `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, and `VITE_FIREBASE_PROJECT_ID` are set (`3e718b6` passes `VITE_FIREBASE_*` build args through Docker and `render.yaml`). Supports **Email/Password**, **password reset**, and **Google OAuth on web** (disabled inside Android APK WebView where popup OAuth fails). **Passkey / WebAuthn is not implemented yet.**
- **Firestore Cross-Device Sync (`src/hooks/useCloudSync.ts`, `src/services/syncService.ts`, `src/components/modals/SyncMergePromptModal.tsx`, `firestore.rules`):** Syncs workspace files across signed-in devices with a one-time merge prompt, conflict-safe renaming, pre-merge backup snapshots, and one-click **Unmerge / Restore** in **Settings → Sync & Devices**. **API keys are strictly excluded from Firestore payloads.** Commit `2d05980` resolved an infinite remote-file reload loop in `SettingsModal.tsx` and `useCloudSync.ts`.
- **Release Notes & Show-Once Update Notice (`shared/changelog.ts`, `src/components/modals/WhatsNewModal.tsx`):** **Settings → News & Updates** renders **static release notes from `APP_CHANGELOG`** in `shared/changelog.ts` (not a live external C++ news feed). `WhatsNewModal` displays once per device (`LAST_SEEN_UPDATE_KEY`) and mirrors seen state via `cloudSync.mirrorSeenUpdateId`.

### 5.2 Zero-Token File Upload Card Importer (`3825f34`)
- **Client Extractors (`src/components/modals/ImportFileModal.tsx`, `src/services/fileImportService.ts`, `src/services/cppCodeExtractor.ts`, `src/services/ocrService.ts`):** Locally extracts code from **PDF** (`pdfjs-dist`), **Word `.docx`** (`jszip`), **images/screenshots via OCR** (`tesseract.js`), clipboard image pastes, and global drag-and-drop without spending LLM tokens.
- **Google Drive Link Import (`server/import/driveLinkService.ts`):** Fetches shared Drive links server-side for review and optional syntax check preview before insertion into the workspace.

### 5.3 Dual Storage Architecture & Mobile/Tablet Stdin
- **Browser `IndexedDB` (`src/storage/idbStore.ts`):** Stores **sandbox project files** (used in `Browser-Only` / `Cloud Docker` / Android APK modes so public users never collide on server disk) plus chat thread stores. **`src/storage/cryptoVault.ts`** (non-extractable AES-GCM-256 `CryptoKey` with rotation support) is mounted in **Settings → AI & Vault**. `localStorage` holds lightweight UI prefs (`theme`, panel sizes, C++ standard, disk-mode language overrides from `2cf45b3`, `LAST_SEEN_UPDATE_KEY`, and the backend URL override configured in **Settings → General**).
- **Local Disk (`workspace/` via `/api/workspace/*`):** Active in Local PC mode (`PUBLIC_CLOUD_MODE !== 'true'`), guarded by `fs.realpathSync` + `workspaceRoot + path.sep` checks, `listFiles()` size cap, and binary sniffing (`890d93b`). In `Cloud Docker`, `/api/workspace/*` serves read-only starter templates while user edits persist in `IndexedDB`.
- **Touch-Friendly Mobile & Tablet Stdin (`00fad1b`):** `BottomDock` exposes `toggle-batch-stdin-btn` below `640px` (`44px` hit target); `ConsoleTab` provides an idle `Input (stdin)` trigger, caps `batch-stdin-drawer` at `40%`, uses `16px` input font below `lg`, and scrolls focused inputs into view; `App.tsx` caps non-minimized dock `maxHeight` (`65%` tablet / `75%` desktop) and selects the `console` tab when tapping **Console** in `MobileNav`; `useCompiler.ts` debounces interactive stdin auto-focus by `250ms` when `batchStdin` is empty.

### 5.4 Android-Only Capacitor Packaging
- **Pipeline:** `android/` + `capacitor.config.ts` + `.github/workflows/build-apk.yml` (runs on pushes to `main` and `workflow_dispatch`; installs `platforms;android-36` + `build-tools;36.0.0`, runs `test:unit`, `client:build`, `npx cap sync android`, and `./gradlew assembleDebug --stacktrace`). Standalone iOS packaging (`ios/`, `@capacitor/ios`, `build-ipa.yml`) has been removed; iPhone/iPad users use the hosted web app via Safari **Add to Home Screen**.
- **Signing & HTTPS caveats:** CI signs with an **ephemeral debug key** (`versionCode 1`, no persisted release keystore), so upgrading across builds may require uninstalling the prior APK. `usesCleartextTraffic` is `false` (`AndroidManifest.xml`), so remote GCC/GDB backends configured in **Settings → General → Backend Server URL Override** must use HTTPS.

### 5.5 Unified Export Service (`src/services/exportService.ts`)
Consolidated behind one Export dialog/menu (zero duplicated navbar/tree/editor buttons):
- **ZIP Workspace Archive (`jszip`)**: Exports/imports multi-file workspaces cleanly across both Local Disk and `IndexedDB` modes.
- **Formatted PDF (`jspdf`, dynamic `import('jspdf')`)**: A4 line-numbered code export with header metadata (`fileName`, `language`, standard, date, page numbers) and optional compiler output appendix.
- **Microsoft Word (`.docx` via dynamic `import('docx')`)**: Genuine OOXML `.docx` (`Document`, `Packer`, line-numbered `Table`, header metadata) compatible with Word, Google Docs, and academic submission portals.

### 5.6 Drafting Slate UI System, Preferences & Web Audio Cues
- **Visual Design (`v3.3.8`):** Ships the flat **Drafting Slate** Dark (`#0F1216` / `#161B22` / `#1F2630`, `#4EB6C2` primary) and Light (`#F7F8FA` / `#FFFFFF` / `#EEF1F4`, `#0E5A64` primary) design system with self-hosted `@fontsource` fonts (**`Schibsted Grotesk`**, **`Newsreader`**, **`IBM Plex Mono`**), zero blur/aurora chrome, and CSP-safe local bundling.
- **Preferences & Audio (`src/hooks/useUiPreferences.ts`, `src/services/uiAudio.ts`):** Client-side UI preference persistence and optional Web Audio interaction cues.
- **Deploy Filtering (`render.yaml`):** Configures `buildFilter.ignoredPaths` (`*.md`, `**/*.md`) so Markdown-only commits do not trigger Docker redeploys.

### 5.7 Server & CSP Hardening
- **No unauthenticated local bridge (`local-cpp-bridge.mjs` deleted):** Single local server (`127.0.0.1:3001`), strict origin allowlist (`http://localhost:5173`, `http://127.0.0.1:3001`, `ALLOWED_ORIGIN`), `express.json({ limit: '2mb' })`, rate limiting + compile concurrency semaphore (`max 2` concurrent `g++` jobs in 512 MB Docker).
- **Hardened CSP (`index.html`):** Restrict `default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, explicit `connect-src`, and isolate client JS/TS execution in a Web Worker rather than main-thread `new Function()`.

---

## 6. Clean Modular Repository Blueprint

```text
d:\C++_compiler_with_ai_agent\
├── .github/workflows/           # ci.yml (Ubuntu 24.04 verify) & build-apk.yml (Android APK)
├── android/                     # Capacitor 8 Android project (Android-only)
├── shared/                      # Shared pure TS contracts & analyzers (client + server + tests)
│   ├── types.ts                 # ExecutionResult, CompilerDiagnostic, ForeignSyntaxDiagnostic, AIStreamEvent
│   ├── languages.ts             # 48-language catalog & standards metadata
│   ├── geminiModels.ts          # Gemini 3.5/3.8 defaults, Gemini 4 lineup, alias & failover helpers
│   ├── changelog.ts             # Static release notes registry (APP_CHANGELOG, LATEST_UPDATE_ID)
│   ├── serverContracts.ts       # Shared backend DTOs
│   ├── sseParser.ts             # Chunk/CRLF-safe SSE frame decoder
│   ├── searchReplace.ts         # Deterministic SEARCH/REPLACE parser & SHA-256 applier
│   ├── foreignSyntaxDetector.ts # Comment/string-aware cross-language mismatch detector
│   └── pseudocode/              # Omni-dialect lexer, parser, analyzer, validator, & step interpreter
├── sandbox/
│   ├── win32_sandbox.cpp        # Compiled via host g++ -> win32_sandbox.exe (Job Object + limits)
│   └── unix_sandbox.sh          # Docker/Linux timeout --foreground + ulimit runner
├── scripts/                     # Windows silent launcher scripts (dev-silent.{cmd,ps1,vbs}) & generate-changelog.mjs
├── server/
│   ├── index.ts                 # Express + WS (/ws/exec, /ws/debug) + static SPA + SIGTERM
│   ├── config.ts                # Env validation, origin allowlist, SSRF guard, secret redactor
│   ├── checkers/                # Gate B1 polyglot zero-setup checkers (cppCheckers, jsTsChecker, pythonAstChecker, webSqlChecker)
│   ├── cpp/                     # gccRunner, sarifParser, gdbMiSession, sandboxRunner, index
│   ├── runners/                 # registry.ts (capability-probed runners) & processHelpers.ts
│   ├── ai/                      # aiService.ts & prompts.ts (active backend SSE routes)
│   ├── import/                  # driveLinkService.ts (Google Drive link fetcher for File Upload Card)
│   └── workspace/               # Hardened workspaceService.ts (read-only template seed in public cloud)
├── src/
│   ├── main.tsx & App.tsx       # Workbench shell (1,399 lines; V3 Soft Glass 3-pane desktop + bottom dock + 4-tab mobile nav)
│   ├── storage/                 # idbStore.ts, cryptoVault.ts (rotating AES-GCM-256 key vault)
│   ├── services/                # apiClient, authService, syncService, fileImportService, cppCodeExtractor, ocrService, workerRunner, js/sql/pseudocode workers, cppIntellisense, hybridPrediction, exportService, directAiClient, uiAudio
│   ├── hooks/                   # useAuth, useCloudSync, useAiAssistant, useCompiler, useDebugger, useWorkspace, useTheme, useUiPreferences
│   ├── components/              # layout/, dock/, editor/, modals/ (Auth, Settings, Import, Export, SyncMergePrompt, WhatsNew), ai/
│   └── types/workbench.ts       # Workbench layout & state types
├── tests/                       # Vitest unit (19 files, 168 tests) & integration (5 files, 35 tests)
├── e2e/                         # Playwright full-stack Chromium E2E specs (5 specs)
├── firestore.rules / firebase.json # Cross-device Firestore sync security rules & config
├── biome.json                   # Biome 2.6.12 lint-only config
├── tsconfig.json / tsconfig.build.json # Strict TS (noUnusedLocals/Parameters)
├── Dockerfile                   # Multi-stage Node 24 (`node:24-bookworm-slim`) + g++ + gdb + python3 (+ optional polyglot ARG)
├── render.yaml                  # runtime: docker, PORT-aware healthcheck
├── capacitor.config.ts          # Android-only Capacitor configuration
└── vite.config.ts / vitest.config.ts / playwright.config.ts
```

---

## 7. Automated QA Stack, Static Checks & CI

- **TypeScript (`tsconfig.json`):** `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true` (`2cf45b3`); build/type-only packages live in `devDependencies`.
- **Linting (`biome.json`):** Biome `2.6.12` lint-only configuration (`npm run lint`); currently non-blocking (`continue-on-error: true`) in CI while legacy findings are resolved.
- **GitHub Actions CI (`.github/workflows/ci.yml`):** Runs on `ubuntu-24.04` (Node 22, `g++`, `gdb`, `python3`) for pushes to `main` and PRs: `npm ci` → `npm run typecheck` → `npm run lint -- --reporter=summary` → `npm run build` → `npm test`.

| Tier | Tooling | Current Coverage |
|---|---|---|
| **1. Unit & Contract** | **Vitest** (`tests/unit/` — **19 files, 168 tests**) | `sarifParser`, `shared` (`searchReplace`, `sseParser`, `foreignSyntaxDetector`, pseudocode dialects, `geminiModels`, `changelog`), `cppIntellisense`, `inlinePredict`, `exportService`, `workspacePersistence`, `envSyncAndErrors`, `toolchainProbe`, `adminKeyLock`, `cryptoVault`, `syncService`, `cloudSyncSafety`, `aiSlashCommands`, `cppCodeExtractor`, `driveLinkService`, `fileImportService`, `silentLauncher` (Win32-gated). |
| **2. API & Sandbox Integration** | **Vitest + `fetch`/`ws`** on ephemeral Express port (`tests/integration/` — **5 files, 35 tests**) | Inlined lab fixtures (`890d93b`) covering `g++` compile/run (`c++23`/`c++26` with `<print>` probe), interactive `stdin` over `WS /ws/exec`, SARIF mapping, Intel ASM `.loc` mapping, real `gdb -i=mi` stepping (`wsExecAndDebug.test.ts` fails fast on unexpected WS `error` events after `9b6d197` and accumulates chunked stdout after `a6721e3`), Gate B1 `polyglotCheckers.test.ts` (7/7), Python/JS/TS/SQLite execution, and **OS Sandbox containment** (timeout, OOM, Win32 fork-bomb). |
| **3. Browser Full-Stack E2E** | **`@playwright/test`** (`e2e/` — **5 specs**) | `01-boot-cpp-compile-stdin-sarif`, `02-debugger-and-assembly`, `03-foreign-syntax-and-multi-runtime`, `04-layout-collapse-theme-ai-export` (restored AI Rail, 5 Settings tabs, Dark/Light parity & PDF/DOCX/ZIP export), and `05-responsive-visual-audit` (desktop/tablet/mobile `scrollWidth <= clientWidth` & 44px touch targets). |

# System & Compiler Architecture — Ground-Up Rebuild (`C++ AI Studio`)

**Architectural thesis:** Replace the scrapped 3-tier failover/custom-AST-VM tangle with a **unified, capability-probed workbench** built around **real GCC (`g++ 16.2.0`) + GDB/MI (`18.1`)** inside an **OS-enforced execution sandbox**, an **all-language `LanguageRunner` + Cross-Language Mismatch Detector (`detectForeignLanguageSyntax`)**, **unified PDF + DOCX export**, and a **single-SDK `@google/genai` streaming AI pipeline** with **hash-verified `SEARCH/REPLACE` diff previews**.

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
| **Absent / Removed** | `clang++`, `clangd`, `cl` (MSVC), `docker`, `wsl`, `java`, `gradle`, `go`, `rustc`, `php`, `ruby`, Android SDK | Delete `android/` and `@capacitor/*`. Enable Java/Go/Rust/C# dynamically via `GET /api/capabilities` when present locally or built into the Docker image. |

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

> **Docker Image Profile Decision:** A lean default `Dockerfile` (`node:22-bookworm-slim` + `g++` + `gdb` + `python3`) fits comfortably inside **512 MB RAM** containers when concurrent compiles are bounded (`max 2`). Adding `openjdk` + `rust` + `golang` + `.NET SDK` bloats the image to multi-GB and risks OOM on 256–512 MB free tiers — expose an explicit **`ARG INSTALL_POLYGLOT_TOOLCHAINS=false`** build profile so full polyglot toolchains install cleanly on 1 GB+ Docker targets without breaking slim deploys.

### Browser-Only C++ Wasm Reality Check (`Vercel` / Offline Fallback)
- **Viable Engine:** `@yowasp/clang` (`wasm32-wasi` Clang/LLD + `libc++` via in-memory VFS) or Wasmer JS SDK running inside a **dedicated Web Worker**.
- **Hard Constraints:** Compressed download is **30–50+ MB** (**100+ MB uncompressed**); C++23 `<iostream>`/`<format>`/`std::ranges` templates require ~8 MB Wasm stack and large resizable `WebAssembly.Memory` (risking OOM on constrained mobile tabs); `wasm32` uses 4-byte pointers; no `std::thread`, native sockets, or `gdb -i=mi` step debugging.
- **Architectural Rule:** **Lazy-load `clang-wasm` on demand** (with explicit download progress UI and Worker `terminate()` timeout) ONLY when operating in `Browser-Only (Vercel/Offline)` mode without a native backend. **Never** bundle Wasm compilers into the initial app chunk, and **never** call dead public Piston (`emkc.org`, HTTP 401 since Feb 15, 2026).

> **Legacy Removals (Mandatory):** Delete `local-cpp-bridge.mjs` (unauthenticated `127.0.0.1:3005` PNA surface), `server/admin/admin_protocol.ts` (`diybt`/`subiryn`/`Son 😭💔`), `monitor.py`, `server/compiler/{lexer,parser,analyzer,vm,multi_file_preprocessor}.ts` (for C++ compilation), `android/`, `@capacitor/*`, `@google/generative-ai`, and hardcoded `cpp-ai-ide.onrender.com` / `emkc.org` URLs.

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
1. **SARIF Parser (`server/cpp/sarifParser.ts`):** Maps `runs[0].results[]` into `CompilerDiagnostic` (`fileName`, `severity`, `line`, `column`, `endLine`, `endColumn`, `message`, `ruleId`, `fixes[]`).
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
- Drives `-gdb-set mi-async off`, `-break-insert`, `-exec-run`, `-exec-next`, `-exec-step`, `-exec-finish`, `-exec-continue`, `-gdb-exit`.
- Captures `-stack-list-frames`, `-stack-list-locals --simple-values`, `-stack-list-arguments --simple-values`, and bounded pointer dereferences via `-data-evaluate-expression`.
- Client computes frame-over-frame diffs (`changedVariables[]`) for Python-Tutor-style **delta highlighting**. Limit 1 active debug session per client, 60s idle TTL, full process-tree cleanup on WS close.

### 2.6 OS Execution Sandbox (Windows & Linux/Docker)

| Environment | Isolation Mechanism | Enforced Limits |
|---|---|---|
| **Windows (Local Host)** | **`sandbox_exec.exe`** (Win32 C++ wrapper compiled from `sandbox/win32_sandbox.cpp` via host `g++ 16.2.0`; zero MSVC/`node-gyp` dependency) using **Windows Job Objects** (`CreateJobObjectW`, `SetInformationJobObject`, `CREATE_SUSPENDED` + `AssignProcessToJobObject`, `CreateRestrictedToken` when supported). | `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` (entire tree killed on crash/timeout), `ActiveProcessLimit = 4`, `JobMemoryLimit = 256 MB`, `JOB_OBJECT_UILIMIT_NONE`, **10s** batch / **60s** interactive timeout, **1 MB** output cap, isolated `tmpDir`. |
| **Linux / Docker Cloud** | Unprivileged `sandbox` UID/GID + `tmpDir` (`0700`) + `ulimit` (`-t`, `-v`, `-u`, `-f`) + optional `nsjail`/network isolation when permitted. | **10s** CPU/wall-clock, **256 MB** RAM (safe under 512 MB container), max 32 procs, **1 MB** output cap, `-pid` process-group `SIGKILL` cleanup. |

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
| **Universal Pseudocode** | Shared TS engine (`shared/pseudocode/`) | **Identical TS engine in Web Worker** (100% offline parity) | `Console`, `Problems`, `Step & Memory` + **1-click AI English-to-Runnable preview** |
| **Java, Go, Rust, C#** | Auto-enabled **only** when `javac`/`go`/`rustc`/`dotnet` SDK is detected locally or installed in Docker (`INSTALL_POLYGLOT_TOOLCHAINS=true`) | Marked `"Requires Local/Docker Toolchain"` | `Console`, `Problems` (never routed to dead Piston) |
| **30+ Extra Languages** | Monaco syntax highlighting built-in (`ruby`, `php`, `swift`, `kotlin`, `bash`, `r`, `json`, `yaml`, `markdown`, `rust`, `go`, etc.) | Monaco highlighting + explicit `"Highlight-Only (No Runtime)"` badge | Never fakes execution |

### 3.2 Universal Pseudocode Engine (`shared/pseudocode/`)
Preserves all 5 dialects (`universal`, `textbook`, `cambridge`, `french`, `ib_ap`): case-insensitive keywords, zero semicolon requirement, `<-` / `←` / `:=` / `=` / `SET..TO`, `{var}` interpolation, zero-space quotes (`Display"Hello"`), `OUTPUT`/`PRINT`/`DISPLAY`/`AFFICHER`, `INPUT`/`ACCEPT`/`LIRE`, `IF..ENDIF`, `FOR..TO..STEP..NEXT`, `WHILE..ENDWHILE`, `REPEAT..UNTIL`, `FUNCTION`/`PROCEDURE`, 1D/2D arrays, and full step snapshots.

### 3.3 Cross-Language Mismatch Detector (`shared/foreignSyntaxDetector.ts`)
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
4. **Action Contracts:** Clicking **"Switch to `<Lang>`"** changes editor language + updates file extension prompt if untitled; clicking **"Convert with AI"** triggers the AI assistant using `SEARCH/REPLACE` diff preview (never silent overwrite).

---

## 4. AI Coding Assistant Architecture

### 4.1 Single-SDK `@google/genai` + Multi-Provider SSE
Consolidate all LLM logic in `server/ai/aiService.ts` using **only `@google/genai`** for Google models (removing `@google/generative-ai`):

- **Primary Chat & Refactoring (`gemini-3.8-flash`):** `thinkingConfig: { thinkingLevel: 'low' | 'medium' | 'high' }` (never `MINIMAL`); **keep default `temperature: 1.0`** per Gemini 3 reasoning guidance; stream thoughts and answer deltas cleanly.
- **Debounced Watchdog (`gemini-3.5-flash-lite`):** 6s `AbortController` timeout, 45s LRU cache (`fileHash + diagHash + cursorLine`), skips unfinished syntax on `activeCursorLine`.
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

## 5. Persistence, Unified Exports (`PDF` + `DOCX`) & Security

### 5.1 Dual Storage Architecture
- **Browser `IndexedDB` (`src/storage/idbStore.ts`):** Stores **chat threads & messages** (eliminating 5 MB `localStorage` limits), **sandbox project files** (used in `Browser-Only` / `Vercel` / `Cloud Docker` modes so public users never collide on server disk), and the **non-extractable AES-GCM-256 `CryptoKey`** (`extractable: false`) encrypting API keys. `localStorage` holds only lightweight UI prefs (`theme`, panel sizes, C++ standard).
- **Local Disk (`workspace/` via `/api/workspace/*`):** Active in Local PC mode (`PUBLIC_CLOUD_MODE !== 'true'`), guarded by `fs.realpathSync` + `workspaceRoot + path.sep` checks, preserving existing `workspace/1.cpp`–`12.cpp`. In `Cloud Docker`, `/api/workspace/*` serves read-only starter templates while user edits persist in `IndexedDB`.

### 5.2 Unified Export Service (`src/services/exportService.ts`)
Consolidated behind one Export dialog/menu (zero duplicated navbar/tree/editor buttons):
- **ZIP Workspace Archive (`jszip`)**: Exports/imports multi-file workspaces cleanly across both Local Disk and `IndexedDB` modes.
- **Formatted PDF (`jspdf`, dynamic `import('jspdf')`)**: A4 line-numbered code export with header metadata (`fileName`, `language`, standard, date, page numbers) and optional compiler output appendix.
- **Microsoft Word (`.docx` via dynamic `import('docx')`)**: Genuine OOXML `.docx` (`Document`, `Packer`, line-numbered `Table`, header metadata) compatible with Word, Google Docs, and academic submission portals.

### 5.3 Server & CSP Hardening
- **No unauthenticated local bridge (`local-cpp-bridge.mjs` deleted):** Single local server (`127.0.0.1:3001`), strict origin allowlist (`http://localhost:5173`, `http://127.0.0.1:3001`, `ALLOWED_ORIGIN`), `express.json({ limit: '2mb' })`, rate limiting + compile concurrency semaphore (`max 2` concurrent `g++` jobs in 512 MB Docker).
- **Hardened CSP (`index.html`):** Restrict `default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, explicit `connect-src`, and isolate client JS/TS execution in a Web Worker rather than main-thread `new Function()`.

---

## 6. Clean Modular Repository Blueprint

```text
d:\C++ compiler with ai agent\
├── shared/                      # Shared pure TS contracts & analyzers (client + server + tests)
│   ├── types.ts                 # ExecutionResult, CompilerDiagnostic, ForeignSyntaxDiagnostic, AIStreamEvent
│   ├── sseParser.ts             # Chunk/CRLF-safe SSE frame decoder
│   ├── searchReplace.ts         # Deterministic SEARCH/REPLACE parser & SHA-256 applier
│   ├── foreignSyntaxDetector.ts # Comment/string-aware cross-language mismatch detector
│   └── pseudocode/              # Omni-dialect lexer, parser, validator, & step interpreter
├── sandbox/
│   ├── win32_sandbox.cpp        # Compiled via host g++ -> win32_sandbox.exe (Job Object + limits)
│   └── unix_sandbox.sh          # Docker/Linux ulimit + isolated temp runner
├── server/
│   ├── index.ts                 # Express + WS (/ws/exec, /ws/debug) + static SPA + SIGTERM
│   ├── config.ts                # Env validation, origin allowlist, SSRF guard, secret redactor
│   ├── cpp/                     # gccRunner.ts, sarifParser.ts, gdbMiSession.ts, sandboxRunner.ts
│   ├── runners/                 # Capability-probed LanguageRunner registry (C/C++, Python, JS/TS, SQL, Pseudocode, optional Java/Go/Rust/C#)
│   ├── ai/                      # aiService.ts (@google/genai + multi-provider) & prompts.ts
│   └── workspace/               # Hardened workspaceService.ts (read-only template seed in public cloud)
├── src/
│   ├── main.tsx & App.tsx       # Thin workbench shell (<=300 lines)
│   ├── storage/                 # IndexedDB (threads, sandbox files, non-extractable crypto vault)
│   ├── services/                # Typed API/WS/SSE clients, Worker runners, exportService (PDF/DOCX/ZIP)
│   ├── hooks/                   # Editor, compiler, GDB debug, AI stream, & panel hooks
│   └── components/              # UI modules implementing UI-SPEC.md
├── tests/                       # Vitest unit + real API/sandbox integration suites
├── e2e/                         # Playwright full-stack Chromium E2E specs
├── Dockerfile                   # Multi-stage Node 22 + g++ + gdb + python3 (+ optional polyglot ARG)
├── render.yaml                  # runtime: docker, PORT-aware healthcheck
└── playwright.config.ts         # webServer launching Vite + Express
```

---

## 7. Automated End-to-End QA Stack

| Tier | Tooling | Must-Pass Coverage |
|---|---|---|
| **1. Unit & Contract** | **Vitest** (`tests/unit/`) | `sarifParser` (SARIF 2.1.0 + temp-path redaction), `searchReplace` (SHA-256 mismatch & ambiguous match rejection), `sseParser`, `foreignSyntaxDetector` (Python/JS/Pseudocode/C++/SQL/HTML positive & string/comment negative cases), `shared/pseudocode` (all 5 dialects + step traces), SSRF/path guards, Web Crypto vault, PDF/DOCX export helpers. |
| **2. API & Sandbox Integration** | **Vitest + `fetch`/`ws`** on ephemeral Express port (`tests/integration/`) | Real `g++ 16.2` compile & execute across **`workspace/1.cpp`–`12.cpp`** (`-std=c++23`/`c++26`, `<string>`, `abs()`, interactive `stdin` over `WS /ws/exec`), SARIF error mapping, Intel ASM `.loc` mapping, real `gdb -i=mi` stepping + locals, Python/SQLite/JS-TS execution, **OS Sandbox containment** (infinite loop timeout, >256 MB OOM kill, fork-bomb block), and SSE disconnect `AbortController` cleanup. |
| **3. Browser Full-Stack E2E** | **`@playwright/test`** (`e2e/` on cached Chromium `1.65.1`) | `webServer` boots Vite + Express -> **C++ Edit & Run** (live `stdin` prompt, SARIF problem jump); **Debug & Assembly** (`gdb -i=mi` step + delta highlight + ASM sync); **Foreign Syntax Detection** (paste Python into `.cpp` -> distinct `--diag-foreign` underline -> 1-click Switch Language); **SQL Table & HTML Preview**; **AI SSE Stream & Diff Preview Accept + `Ctrl+Z` undo**; **PDF/DOCX/ZIP export + Dark/Light themes**; **Mobile Viewports (`360x800`, `390x844`, `430x932`, `768x1024`)** verifying `scrollWidth <= clientWidth` and zero `console.error`/`pageerror`/5xx errors. |

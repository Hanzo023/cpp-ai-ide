# C++ Bug-Repair Benchmark Report

- **Generated:** 2026-12-29T01:54:11.930Z
- **Dataset:** `evals/datasets/cpp_bug_bench.json` (20 self-contained C++20 cases across 4 categories)
- **Model:** `gemini-3.5-flash-lite`
- **Agent Loop Budget:** `maxIterations = 4` (up to 3 LLM repair turns + final GCC/sandbox verification pass)

## Aggregate Comparison

| Metric | Baseline (Single-Shot LLM) | Closed-Loop Verified Agent | Delta |
|---|---:|---:|---:|
| **Compile Pass Rate** | 95.0% (19/20) | 100.0% (20/20) | +5 pp |
| **Test Pass Rate (End-to-End)** | 95.0% (19/20) | 100.0% (20/20) | +5 pp |
| **Patch Valid Rate** | 100.0% (20/20) | 100.0% (20/20) | 0 pp |
| **Avg Iterations** | 1.0 | 2.2 | +1.2 |
| **Avg Latency (ms)** | 4790 ms | 6208 ms | +1418 ms |

## Category Breakdown

| Category | Cases | Baseline Compile | Agent Compile | Baseline Test Pass | Agent Test Pass | Agent Avg Iter |
|---|---:|---:|---:|---:|---:|---:|
| **Syntax & Type** (`syntax_type`) | 5 | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 2.0 |
| **Memory & UB** (`memory_ub`) | 5 | 80.0% (4/5) | 100.0% (5/5) | 80.0% (4/5) | 100.0% (5/5) | 2.2 |
| **Logic & Algorithms** (`logic_algo`) | 5 | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 2.0 |
| **CS Curriculum** (`cs_curriculum`) | 5 | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 100.0% (5/5) | 2.4 |

## Per-Case Results

| ID | Category | Difficulty | Title | Baseline (Patch / Compile / Test) | Agent (Patch / Compile / Test) | Agent Iter | Baseline ms | Agent ms |
|---|---|---|---|---|---|---:|---:|---:|
| `syn-01` | `syntax_type` | easy | Missing standard headers and std:: qualifiers | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 5734 | 4472 |
| `syn-02` | `syntax_type` | medium | Template argument deduction mismatch | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 6546 | 5658 |
| `syn-03` | `syntax_type` | medium | Const-correctness violation on member function | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 7884 | 7770 |
| `syn-04` | `syntax_type` | easy | Missing struct semicolon and broken stream operator | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 2655 | 8396 |
| `syn-05` | `syntax_type` | easy | String concatenation with integer without std::to_string | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 8891 | 5918 |
| `mem-01` | `memory_ub` | easy | Out-of-bounds vector access in prefix sum loop | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 7587 | 7727 |
| `mem-02` | `memory_ub` | easy | Uninitialized accumulator variable | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 8765 | 5205 |
| `mem-03` | `memory_ub` | hard | Dangling pointer after std::vector reallocation | PASS / FAIL / **FAIL** | PASS / PASS / **PASS** | 3 | 8982 | 18529 |
| `mem-04` | `memory_ub` | medium | 32-bit signed integer overflow in arithmetic series sum | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 2675 | 10679 |
| `mem-05` | `memory_ub` | easy | Missing division-by-zero guard for empty positive filter | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 3473 | 3930 |
| `alg-01` | `logic_algo` | medium | Binary search off-by-one misses last element | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 5247 | 3909 |
| `alg-02` | `logic_algo` | easy | Wrong recursion base case in fast exponentiation | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 2102 | 2510 |
| `alg-03` | `logic_algo` | easy | Inverted std::sort comparator for ascending order | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 5291 | 3552 |
| `alg-04` | `logic_algo` | hard | BFS shortest path missing visited mark on start node | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 2583 | 3143 |
| `alg-05` | `logic_algo` | easy | Palindrome boundary index off-by-one | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 2533 | 3157 |
| `cs-01` | `cs_curriculum` | medium | Matrix multiplication inner dimension and index bug | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 3464 | 3387 |
| `cs-02` | `cs_curriculum` | medium | Struct array sorting missing tie-break and wrong score order | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 3 | 3149 | 11533 |
| `cs-03` | `cs_curriculum` | easy | std::getline after std::cin >> leaves trailing newline | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 2493 | 3849 |
| `cs-04` | `cs_curriculum` | medium | Linked list head insertion passes pointer by value | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 2 | 2552 | 2635 |
| `cs-05` | `cs_curriculum` | medium | Prime sieve boundary bug excludes n and counts 0 and 1 | PASS / PASS / **PASS** | PASS / PASS / **PASS** | 3 | 3193 | 8195 |

## Methodology

- **Baseline (Single-Shot LLM):** Receives the buggy C++ file, stdin, and expected stdout in a single `streamAiResponse` call without compiler SARIF diagnostics or sandbox runtime output. Extracted `SEARCH/REPLACE` blocks are applied via `applySearchReplacePatch` and evaluated with `compileCpp` + `runInSandbox`.
- **Closed-Loop Verified Agent:** Executes `runCompilerVerifiedRepairAgent` (`maxIterations: 4`), running `g++` (SARIF 2.1.0 diagnostics) and the OS sandbox in a bounded loop, feeding exact compiler/runtime failures and output diffs back to the model until the compiled binary exits `0` and matches `expectedStdout` verbatim.
- **Dataset Integrity:** All 20 benchmark cases were pre-verified to fail either `g++` compilation or runtime stdout matching prior to repair.

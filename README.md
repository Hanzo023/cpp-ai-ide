# C++ AI Studio & Introspective Compiler IDE

A full-fledged, online-grade C++ IDE and compiler with an integrated AI Agent and visual internal compiler pipeline (Tokens, AST, Symbol Table, and Memory Stack/Heap Inspector).

---

## ⚡ Features

### 1. Full C++ IDE & Workspace Management
- **VS Code-Grade Editor**: Powered by Monaco Editor with syntax coloring, bracket matching, indentation guides, error squiggles, and gutter diagnostic markers.
- **Multi-File Workspace**: Create, rename, delete, and save `.cpp` and `.h` files directly to disk in the `workspace/` folder.
- **Preloaded Interactive Projects**:
  - `main.cpp`: Interactive calculator, functions, and pointer demo.
  - `memory_leak_demo.cpp`: Demonstrating dynamic allocation traps that the AI agent spots instantly.
  - `pointer_bugs.cpp`: Null pointer dereference and out-of-bounds array access.
  - `binary_search.cpp`: Step-by-step algorithm execution with memory visualization.
  - `structs_and_classes.cpp`: Custom data structures.
- **One-Click File Export**: Download active C++ files directly from the browser.

### 2. Dual Compilation & Interactive Execution Engine
- **Introspective Compiler & Step Debugger**:
  - Modular Lexer tokenizing all C++ keywords, operators, and literals.
  - Recursive-descent AST Parser with error recovery.
  - Semantic Analyzer with scope trees and static bug checks.
  - Step-by-step Virtual Machine simulating call stacks, local variable frames, and heap allocations (`new`/`delete`).
- **Standard Native C++ Runner**:
  - Automatically detects and connects to host `g++`, `clang++`, or `cl` if installed.
  - Runs standard C++ with `#include <iostream>`, `<vector>`, `<string>`, `<algorithm>`, etc.
- **Interactive Stdin/Stdout Terminal**:
  - Full console output with execution duration (ms) and exit codes.
  - Live `stdin` prompt for programs that read user input (`std::cin >> x`).

### 3. Compiler Pipeline & Memory Visualizer
- **Tokens Stream Tab**: Searchable, filterable table of every lexical token with exact line/column mappings.
- **Interactive AST Visualizer**: Hierarchical, collapsible syntax tree graph showing Program, FunctionDecl, VarDecl, Statements, and Expressions.
- **Symbol Table Tab**: Scopes hierarchy showing variable names, types, scope depths, and simulated memory addresses.
- **Memory Inspector Tab**: Live diagram showing Call Stack frames, variable values, pointer references, and Heap memory blocks with leak alerts.

### 4. Integrated AI Agent ("Code Doctor")
- **Instant Spotting (Watch Mode)**:
  - Continuously monitors code as you type (debounced) or on compile.
  - Spots memory leaks (`new` without `delete`), buffer overflows (array out-of-bounds), null pointer dereferences, uninitialized variables, and syntax flaws.
  - Displays instant anomaly cards with explanations and a **1-Click Apply Fix** button that applies the diff directly to Monaco Editor!
- **Interactive Copilot Chat**:
  - Real-time conversation with full awareness of your open file, compiler errors, and AST.
  - Quick action chips: "Explain Code", "Find Memory Leaks", "Optimize Speed", "Generate Tests".
- **Multi-Model Provider Support**:
  - Anthropic Claude (Claude 3.5 Sonnet)
  - Google Gemini (Gemini 1.5 Flash)
  - OpenAI (GPT-4o)
  - Local Ollama (Offline)
  - Built-in heuristic analyzer fallback that works completely offline with zero API key requirement!

---

## 🚀 Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Run the Full IDE (Backend + Frontend)
```bash
npm run dev
```
Open **[http://localhost:5173](http://localhost:5173)** in your browser.

### 3. Run Unit Tests
```bash
npm run test
```

---

## ⌨️ Keyboard Shortcuts
- **`Ctrl + S`**: Save file to disk
- **`Ctrl + Enter`**: Compile and Run program
- **`Ctrl + Space`**: Autocomplete in Monaco Editor

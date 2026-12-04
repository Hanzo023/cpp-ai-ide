import type {
  CppStandard,
  CStandard,
  DialectDefinition,
  LanguageCategory,
  LanguageDefinition,
  PseudocodeDialectId,
  SupportedLanguageId,
} from './types';

export interface LanguageCategoryInfo {
  id: LanguageCategory;
  title: string;
  description: string;
}

export const LANGUAGE_CATEGORIES: LanguageCategoryInfo[] = [
  {
    id: 'core',
    title: 'Systems & Native',
    description: 'Compiled systems languages (C++23/26, C17/23, Rust, Go)',
  },
  {
    id: 'algorithms',
    title: 'Algorithms & Pseudocode',
    description: 'Omni-dialect pseudocode with offline line-by-line step debugging',
  },
  {
    id: 'scripting',
    title: 'Scripting & Data',
    description: 'Python 3, JavaScript, TypeScript, and SQLite SQL queries',
  },
  {
    id: 'web',
    title: 'Web Preview',
    description: 'Sandboxed live HTML/CSS/JS rendering',
  },
  {
    id: 'enterprise',
    title: 'JVM & .NET Toolchains',
    description: 'Capability-detected Java and C# toolchains when installed',
  },
  {
    id: 'highlight',
    title: 'Syntax-Highlighted Languages',
    description: 'Monaco syntax coloring and AI assistance (no runtime execution)',
  },
];

export const CPP_STANDARDS: { id: CppStandard; label: string; flag: string }[] = [
  { id: 'c++23', label: 'C++23', flag: '-std=c++23' },
  { id: 'c++26', label: 'C++26', flag: '-std=c++26' },
  { id: 'c++20', label: 'C++20', flag: '-std=c++20' },
  { id: 'c++17', label: 'C++17', flag: '-std=c++17' },
];

export const C_STANDARDS: { id: CStandard; label: string; flag: string }[] = [
  { id: 'c23', label: 'C23', flag: '-std=c23' },
  { id: 'c17', label: 'C17', flag: '-std=c17' },
  { id: 'c11', label: 'C11', flag: '-std=c11' },
];

export const PSEUDOCODE_DIALECTS: DialectDefinition[] = [
  {
    id: 'universal',
    name: 'Universal Auto-Tolerant',
    description: 'Accepts ACCEPT/DISPLAY, INPUT/PRINT, <- or =, and {var} interpolation',
    badge: 'Default',
    sampleCode: `// Universal Omni-Dialect Pseudocode
BEGIN
    DECLARE name : STRING
    DECLARE age : INTEGER

    DISPLAY "Enter your name: "
    INPUT name

    DISPLAY "Enter your age: "
    ACCEPT age

    nextAge <- age + 5
    DISPLAY "Hello {name}, in 5 years you will be {nextAge}!"
END
`,
  },
  {
    id: 'textbook',
    name: 'Textbook ACCEPT/DISPLAY',
    description: 'University CS textbook notation with START/STOP and ACCEPT/DISPLAY',
    badge: 'Textbook',
    sampleCode: `// Textbook ACCEPT/DISPLAY Dialect
START
    ACCEPT a
    ACCEPT b
    COMPUTE sum = a + b
    DISPLAY "Sum of {a} and {b} is: ", {sum}
STOP
`,
  },
  {
    id: 'cambridge',
    name: 'Cambridge IGCSE / A-Level',
    description: 'Cambridge specification: DECLARE, INPUT, OUTPUT, <-, FOR..TO..NEXT',
    badge: 'IGCSE',
    sampleCode: `// Cambridge IGCSE / A-Level Pseudocode
DECLARE Count : INTEGER
DECLARE Total : INTEGER
Total <- 0

FOR Count <- 1 TO 5
    OUTPUT "Step ", Count, " total = ", Total
    Total <- Total + Count
NEXT Count

OUTPUT "Final Sum = ", Total
`,
  },
  {
    id: 'french',
    name: 'French Algorithme (Lire/Afficher)',
    description: 'Francophone algorithm notation: ALGORITHME, DEBUT, LIRE, AFFICHER, FIN',
    badge: 'FR',
    sampleCode: `// Style Algorithmique Francophone
ALGORITHME CalculPrix
VARIABLES
    prixHT : Reel
    tauxTVA : Reel
    prixTTC : Reel
DEBUT
    AFFICHER "Entrez le prix HT : "
    LIRE prixHT
    tauxTVA <- 0.20
    prixTTC <- prixHT * (1 + tauxTVA)
    AFFICHER "Prix TTC : {prixTTC}"
FIN
`,
  },
  {
    id: 'ib_ap',
    name: 'IB / AP CSP',
    description: 'AP Computer Science Principles & International Baccalaureate Pseudocode',
    badge: 'IB / AP',
    sampleCode: `// IB / AP CSP Pseudocode
DISPLAY("Enter score: ")
INPUT score
IF (score >= 50) THEN
    DISPLAY("Pass with score: {score}")
ELSE
    DISPLAY("Try again")
ENDIF
`,
  },
];

export const SUPPORTED_LANGUAGES: LanguageDefinition[] = [
  // 1. Core Executable Languages (8 built-in)
  {
    id: 'cpp',
    name: 'C++',
    runtime: 'GCC 16 (g++ -std=c++23) + GDB/MI',
    category: 'core',
    executable: true,
    requiresServerToolchain: true,
    extensions: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.h'],
    defaultFileName: 'main.cpp',
    monacoLang: 'cpp',
    supportsDebug: true,
    supportsAssembly: true,
  },
  {
    id: 'c',
    name: 'C',
    runtime: 'GCC 16 (gcc -std=c17) + GDB/MI',
    category: 'core',
    executable: true,
    requiresServerToolchain: true,
    extensions: ['.c'],
    defaultFileName: 'main.c',
    monacoLang: 'c',
    supportsDebug: true,
    supportsAssembly: true,
  },
  {
    id: 'python',
    name: 'Python 3',
    runtime: 'CPython 3.13 (Sandboxed)',
    category: 'scripting',
    executable: true,
    requiresServerToolchain: true,
    extensions: ['.py'],
    defaultFileName: 'main.py',
    monacoLang: 'python',
  },
  {
    id: 'javascript',
    name: 'JavaScript',
    runtime: 'Isolated Web Worker / Node.js',
    category: 'scripting',
    executable: true,
    extensions: ['.js', '.mjs', '.cjs'],
    defaultFileName: 'index.js',
    monacoLang: 'javascript',
  },
  {
    id: 'typescript',
    name: 'TypeScript',
    runtime: 'Isolated Worker / TSX',
    category: 'scripting',
    executable: true,
    extensions: ['.ts'],
    defaultFileName: 'index.ts',
    monacoLang: 'typescript',
  },
  {
    id: 'sql',
    name: 'SQL (SQLite)',
    runtime: 'SQLite3 / sql.js WASM Worker',
    category: 'scripting',
    executable: true,
    extensions: ['.sql'],
    defaultFileName: 'queries.sql',
    monacoLang: 'sql',
  },
  {
    id: 'html',
    name: 'HTML / CSS / JS',
    runtime: 'Sandboxed Live Preview Iframe',
    category: 'web',
    executable: true,
    extensions: ['.html', '.htm'],
    defaultFileName: 'index.html',
    monacoLang: 'html',
  },
  {
    id: 'pseudocode',
    name: 'Pseudocode',
    runtime: 'Omni-Dialect Visualizer Worker',
    category: 'algorithms',
    executable: true,
    extensions: ['.pseudo', '.algo'],
    defaultFileName: 'algorithm.pseudo',
    monacoLang: 'plaintext',
    supportsDebug: true,
    defaultDialect: 'universal',
  },

  // 2. Capability-Detected Server / Docker Toolchains (4)
  {
    id: 'java',
    name: 'Java',
    runtime: 'OpenJDK (javac / java)',
    category: 'enterprise',
    executable: true,
    requiresServerToolchain: true,
    extensions: ['.java'],
    defaultFileName: 'Main.java',
    monacoLang: 'java',
  },
  {
    id: 'go',
    name: 'Go',
    runtime: 'Go Toolchain (go run)',
    category: 'core',
    executable: true,
    requiresServerToolchain: true,
    extensions: ['.go'],
    defaultFileName: 'main.go',
    monacoLang: 'go',
  },
  {
    id: 'rust',
    name: 'Rust',
    runtime: 'Rust Compiler (rustc)',
    category: 'core',
    executable: true,
    requiresServerToolchain: true,
    extensions: ['.rs'],
    defaultFileName: 'main.rs',
    monacoLang: 'rust',
  },
  {
    id: 'csharp',
    name: 'C#',
    runtime: '.NET SDK (dotnet)',
    category: 'enterprise',
    executable: true,
    requiresServerToolchain: true,
    extensions: ['.cs'],
    defaultFileName: 'Program.cs',
    monacoLang: 'csharp',
  },

  // 3. 34 Syntax-Highlighted Monaco Languages (Highlight-Only)
  {
    id: 'kotlin',
    name: 'Kotlin',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.kt', '.kts'],
    defaultFileName: 'Main.kt',
    monacoLang: 'kotlin',
  },
  {
    id: 'swift',
    name: 'Swift',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.swift'],
    defaultFileName: 'main.swift',
    monacoLang: 'swift',
  },
  {
    id: 'r',
    name: 'R',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.r', '.R'],
    defaultFileName: 'analysis.r',
    monacoLang: 'r',
  },
  {
    id: 'bash',
    name: 'Bash / Shell',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.sh', '.bash', '.zsh'],
    defaultFileName: 'script.sh',
    monacoLang: 'shell',
  },
  {
    id: 'php',
    name: 'PHP',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.php'],
    defaultFileName: 'index.php',
    monacoLang: 'php',
  },
  {
    id: 'ruby',
    name: 'Ruby',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.rb'],
    defaultFileName: 'main.rb',
    monacoLang: 'ruby',
  },
  {
    id: 'scala',
    name: 'Scala',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.scala', '.sc'],
    defaultFileName: 'Main.scala',
    monacoLang: 'scala',
  },
  {
    id: 'dart',
    name: 'Dart',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.dart'],
    defaultFileName: 'main.dart',
    monacoLang: 'dart',
  },
  {
    id: 'lua',
    name: 'Lua',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.lua'],
    defaultFileName: 'main.lua',
    monacoLang: 'lua',
  },
  {
    id: 'perl',
    name: 'Perl',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.pl', '.pm'],
    defaultFileName: 'script.pl',
    monacoLang: 'perl',
  },
  {
    id: 'julia',
    name: 'Julia',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.jl'],
    defaultFileName: 'main.jl',
    monacoLang: 'julia',
  },
  {
    id: 'elixir',
    name: 'Elixir',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.ex', '.exs'],
    defaultFileName: 'main.ex',
    monacoLang: 'elixir',
  },
  {
    id: 'clojure',
    name: 'Clojure',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.clj', '.cljs'],
    defaultFileName: 'core.clj',
    monacoLang: 'clojure',
  },
  {
    id: 'fsharp',
    name: 'F#',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.fs', '.fsx'],
    defaultFileName: 'Program.fs',
    monacoLang: 'fsharp',
  },
  {
    id: 'pascal',
    name: 'Pascal',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.pas'],
    defaultFileName: 'main.pas',
    monacoLang: 'pascal',
  },
  {
    id: 'objective-c',
    name: 'Objective-C',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.m', '.mm'],
    defaultFileName: 'main.m',
    monacoLang: 'objective-c',
  },
  {
    id: 'mips',
    name: 'MIPS Assembly',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.asm', '.s'],
    defaultFileName: 'program.asm',
    monacoLang: 'mips',
  },
  {
    id: 'solidity',
    name: 'Solidity',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.sol'],
    defaultFileName: 'Contract.sol',
    monacoLang: 'solidity',
  },
  {
    id: 'wgsl',
    name: 'WGSL Shader',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.wgsl'],
    defaultFileName: 'shader.wgsl',
    monacoLang: 'wgsl',
  },
  {
    id: 'systemverilog',
    name: 'SystemVerilog',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.sv', '.v'],
    defaultFileName: 'module.sv',
    monacoLang: 'systemverilog',
  },
  {
    id: 'css',
    name: 'CSS',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.css'],
    defaultFileName: 'styles.css',
    monacoLang: 'css',
  },
  {
    id: 'scss',
    name: 'SCSS',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.scss'],
    defaultFileName: 'styles.scss',
    monacoLang: 'scss',
  },
  {
    id: 'less',
    name: 'Less',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.less'],
    defaultFileName: 'styles.less',
    monacoLang: 'less',
  },
  {
    id: 'json',
    name: 'JSON',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.json', '.jsonc'],
    defaultFileName: 'data.json',
    monacoLang: 'json',
  },
  {
    id: 'yaml',
    name: 'YAML',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.yml', '.yaml'],
    defaultFileName: 'config.yaml',
    monacoLang: 'yaml',
  },
  {
    id: 'xml',
    name: 'XML / SVG',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.xml', '.svg'],
    defaultFileName: 'layout.xml',
    monacoLang: 'xml',
  },
  {
    id: 'markdown',
    name: 'Markdown',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.md', '.mdx'],
    defaultFileName: 'README.md',
    monacoLang: 'markdown',
  },
  {
    id: 'graphql',
    name: 'GraphQL',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.graphql', '.gql'],
    defaultFileName: 'schema.graphql',
    monacoLang: 'graphql',
  },
  {
    id: 'dockerfile',
    name: 'Dockerfile',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.dockerfile'],
    defaultFileName: 'Dockerfile',
    monacoLang: 'dockerfile',
  },
  {
    id: 'powershell',
    name: 'PowerShell',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.ps1', '.psm1'],
    defaultFileName: 'script.ps1',
    monacoLang: 'powershell',
  },
  {
    id: 'bat',
    name: 'Windows Batch',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.bat', '.cmd'],
    defaultFileName: 'build.bat',
    monacoLang: 'bat',
  },
  {
    id: 'ini',
    name: 'INI / TOML',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.ini', '.toml', '.cfg'],
    defaultFileName: 'settings.ini',
    monacoLang: 'ini',
  },
  {
    id: 'tcl',
    name: 'Tcl',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.tcl'],
    defaultFileName: 'script.tcl',
    monacoLang: 'tcl',
  },
  {
    id: 'scheme',
    name: 'Scheme / Lisp',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.scm', '.ss'],
    defaultFileName: 'main.scm',
    monacoLang: 'scheme',
  },
  {
    id: 'abap',
    name: 'ABAP',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.abap'],
    defaultFileName: 'program.abap',
    monacoLang: 'abap',
  },
  {
    id: 'apex',
    name: 'Apex',
    runtime: 'Highlight-Only (No Runtime)',
    category: 'highlight',
    executable: false,
    extensions: ['.cls', '.trigger'],
    defaultFileName: 'Handler.cls',
    monacoLang: 'apex',
  },
];

export const STARTER_TEMPLATES: Partial<Record<SupportedLanguageId, string>> = {
  cpp: `#include <iostream>
#include <vector>

int main() {
    std::vector<int> values = {10, 20, 30};
    int sum = 0;
    for (int v : values) {
        sum += v;
    }
    std::cout << "Sum = " << sum << std::endl;
    return 0;
}
`,
  c: `#include <stdio.h>

int main(void) {
    int numbers[] = {10, 20, 30, 40};
    int sum = 0;
    for (int i = 0; i < 4; i++) {
        sum += numbers[i];
    }
    printf("Sum = %d\\n", sum);
    return 0;
}
`,
  python: `def main():
    values = [x ** 2 for x in range(1, 6)]
    print("Squares:", values)

if __name__ == "__main__":
    main()
`,
  javascript: `const numbers = [1, 2, 3, 4, 5];
const doubled = numbers.map((n) => n * 2);
console.log("Doubled:", doubled);
`,
  typescript: `interface Task {
  id: number;
  title: string;
}

const item: Task = { id: 1, title: "Compile C++23" };
console.log(\`[\${item.id}] \${item.title}\`);
`,
  sql: `CREATE TABLE students (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    score REAL
);

INSERT INTO students (name, score) VALUES ('Alice', 94.5);
INSERT INTO students (name, score) VALUES ('Bob', 87.0);
INSERT INTO students (name, score) VALUES ('Claire', 91.2);

SELECT id, name, score,
       CASE WHEN score >= 90 THEN 'A' ELSE 'B' END AS grade
FROM students
ORDER BY score DESC;
`,
  html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    body { font-family: system-ui, sans-serif; padding: 24px; background: #f8fafc; color: #0f172a; }
    .card { padding: 16px; border: 1px solid #cbd5e1; border-radius: 6px; background: #ffffff; max-width: 420px; }
    button { margin-top: 12px; padding: 8px 14px; border: 0; border-radius: 4px; background: #0284c7; color: #fff; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h2>Sandboxed Live Preview</h2>
    <p id="status">Clicks: 0</p>
    <button id="btn">Increment</button>
  </div>
  <script>
    let count = 0;
    document.getElementById('btn').addEventListener('click', () => {
      count += 1;
      document.getElementById('status').textContent = 'Clicks: ' + count;
      console.log('Clicked:', count);
    });
  </script>
</body>
</html>
`,
  pseudocode: PSEUDOCODE_DIALECTS[0].sampleCode,
  java: `public class Main {
    public static void main(String[] args) {
        int sum = 0;
        for (int i = 1; i <= 5; i++) {
            sum += i;
        }
        System.out.println("Sum = " + sum);
    }
}
`,
  go: `package main

import "fmt"

func main() {
    sum := 0
    for i := 1; i <= 5; i++ {
        sum += i
    }
    fmt.Println("Sum =", sum)
}
`,
  rust: `fn main() {
    let sum: i32 = (1..=5).sum();
    println!("Sum = {}", sum);
}
`,
  csharp: `using System;

class Program {
    static void Main() {
        Console.WriteLine("Hello from C# .NET!");
    }
}
`,
  json: `{
  "workbench": "cpp-ai-studio",
  "standard": "c++23"
}
`,
  markdown: `# Notes

- C++23 default with \`g++ 16.2\`
- GDB step debugging enabled
`,
};

const LANGUAGE_MAP = new Map<SupportedLanguageId, LanguageDefinition>(
  SUPPORTED_LANGUAGES.map((lang) => [lang.id, lang])
);

export function getLanguageDefinition(id: SupportedLanguageId): LanguageDefinition {
  return LANGUAGE_MAP.get(id) ?? SUPPORTED_LANGUAGES[0];
}

export function getMonacoLanguageId(id: SupportedLanguageId): string {
  return getLanguageDefinition(id).monacoLang;
}

export function isExecutableLanguage(id: SupportedLanguageId): boolean {
  return getLanguageDefinition(id).executable;
}

export function getExecutableLanguages(): LanguageDefinition[] {
  return SUPPORTED_LANGUAGES.filter((l) => l.executable);
}

export function getHighlightOnlyLanguages(): LanguageDefinition[] {
  return SUPPORTED_LANGUAGES.filter((l) => !l.executable);
}

export function detectLanguageFromFilename(fileName: string): SupportedLanguageId {
  const trimmed = (fileName || '').trim();
  if (!trimmed) return 'cpp';

  const base = trimmed.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (base === 'dockerfile' || base.endsWith('.dockerfile')) {
    return 'dockerfile';
  }

  const dotIdx = base.lastIndexOf('.');
  if (dotIdx === -1) return 'cpp';
  const ext = base.slice(dotIdx);

  // Explicit check so `.h` defaults to C++ while `.c` maps to C
  if (ext === '.h') return 'cpp';
  if (ext === '.c') return 'c';

  for (const lang of SUPPORTED_LANGUAGES) {
    if (lang.extensions.some((e) => e.toLowerCase() === ext)) {
      return lang.id;
    }
  }

  return 'cpp';
}

export function getStarterTemplate(
  id: SupportedLanguageId,
  dialect: PseudocodeDialectId = 'universal'
): string {
  if (id === 'pseudocode') {
    const found = PSEUDOCODE_DIALECTS.find((d) => d.id === dialect);
    return found ? found.sampleCode : PSEUDOCODE_DIALECTS[0].sampleCode;
  }
  const direct = STARTER_TEMPLATES[id];
  if (direct) return direct;
  const def = getLanguageDefinition(id);
  return `// ${def.name} (${def.defaultFileName})\n`;
}

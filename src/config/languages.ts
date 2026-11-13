import { SupportedLanguageId, PseudocodeDialectId, LanguageDefinition } from '../types';

export interface LanguageCategory {
  id: 'core' | 'algorithms' | 'scripting' | 'enterprise';
  title: string;
  description: string;
}

export const LANGUAGE_CATEGORIES: LanguageCategory[] = [
  {
    id: 'core',
    title: 'Core Systems & Native',
    description: 'High-performance compiled systems languages with multi-file linking',
  },
  {
    id: 'algorithms',
    title: 'Algorithms & Education',
    description: 'Omni-tolerant pseudocode with line-by-line time-travel visualization',
  },
  {
    id: 'scripting',
    title: 'Scripting & Data',
    description: 'Dynamic scripting, query, and scientific languages',
  },
  {
    id: 'enterprise',
    title: 'Enterprise & Mobile',
    description: 'Strongly typed enterprise runtimes and mobile systems',
  },
];

export interface DialectOption {
  id: PseudocodeDialectId;
  name: string;
  description: string;
  badge: string;
  sampleCode: string;
}

export const PSEUDOCODE_DIALECTS: DialectOption[] = [
  {
    id: 'universal',
    name: 'Universal Auto-Tolerant',
    description: 'Accepts all styles: ACCEPT/DISPLAY, INPUT/PRINT, <- or =, and {var} braces',
    badge: 'Recommended',
    sampleCode: `// Universal Omni-Dialect Pseudocode
BEGIN
    DECLARE name : STRING
    DECLARE age : INTEGER
    
    DISPLAY "Enter your name: "
    INPUT name
    
    DISPLAY "Enter your age: "
    ACCEPT age
    
    p = age + 5
    DISPLAY "Hello {name}, in 5 years you will be {p}!"
END
`,
  },
  {
    id: 'textbook',
    name: 'Textbook ACCEPT/DISPLAY',
    description: 'Classic university and CS textbook dialect with explicit ACCEPT and DISPLAY',
    badge: 'Textbook',
    sampleCode: `// Textbook ACCEPT/DISPLAY Dialect
START
    ACCEPT a
    ACCEPT b
    COMPUTE sum = a + b
    DISPLAY "The sum of {a} and {b} is: ", {sum}
STOP
`,
  },
  {
    id: 'cambridge',
    name: 'Cambridge IGCSE / A-Level',
    description: 'Official Cambridge standard: DECLARE, INPUT, OUTPUT, <-, FOR TO NEXT',
    badge: 'IGCSE/A-Level',
    sampleCode: `// Cambridge Assessment International Education Style
DECLARE Count : INTEGER
DECLARE Total : INTEGER
Total <- 0

FOR Count <- 1 TO 5
    OUTPUT "Current total is: ", {Total}
    Total <- Total + Count
NEXT Count

OUTPUT "Final Sum = ", Total
`,
  },
  {
    id: 'french',
    name: 'French Algorithme (Lire/Afficher)',
    description: 'European engineering notation: Variables, Debut, Lire, Afficher, Fin',
    badge: 'Algorithme FR',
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
    AFFICHER "Le prix TTC est de : {prixTTC} EUR"
FIN
`,
  },
  {
    id: 'ib_ap',
    name: 'IB / AP CSP',
    description: 'AP Computer Science Principles & International Baccalaureate Pseudocode',
    badge: 'AP CSP / IB',
    sampleCode: `// AP CSP / IB Pseudocode
DISPLAY("Enter score: ")
INPUT score
IF (score >= 50) THEN
    DISPLAY("Pass with score: {score}")
ELSE
    DISPLAY("Try again next time")
ENDIF
`,
  },
];

export interface PolyglotTemplate {
  id: string;
  name: string;
  langId: SupportedLanguageId;
  description: string;
  code: string;
}

export const SUPPORTED_LANGUAGES: LanguageDefinition[] = [
  // 1. Core Systems & Native
  {
    id: 'cpp',
    name: 'C++',
    runtime: 'GCC C++20 + Introspective VM',
    category: 'core',
    extensions: ['.cpp', '.cc', '.cxx', '.h', '.hpp'],
    defaultFileName: 'main.cpp',
    monacoLang: 'cpp',
  },
  {
    id: 'c',
    name: 'C',
    runtime: 'GCC C17 Multi-File',
    category: 'core',
    extensions: ['.c', '.h'],
    defaultFileName: 'main.c',
    monacoLang: 'c',
  },
  {
    id: 'rust',
    name: 'Rust',
    runtime: 'Rust 1.80+ (Cargo / rustc)',
    category: 'core',
    extensions: ['.rs'],
    defaultFileName: 'main.rs',
    monacoLang: 'rust',
  },
  {
    id: 'go',
    name: 'Go',
    runtime: 'Go 1.23+ runtime',
    category: 'core',
    extensions: ['.go'],
    defaultFileName: 'main.go',
    monacoLang: 'go',
  },

  // 2. Algorithms & Education
  {
    id: 'pseudocode',
    name: 'Pseudocode',
    runtime: 'Omni-Dialect Visualizer Engine',
    category: 'algorithms',
    extensions: ['.pseudo', '.algo', '.txt'],
    defaultFileName: 'algorithm.pseudo',
    monacoLang: 'pseudocode',
    dialect: 'universal',
  },

  // 3. Scripting & Data
  {
    id: 'python',
    name: 'Python 3',
    runtime: 'CPython 3.12 / PyPy3',
    category: 'scripting',
    extensions: ['.py'],
    defaultFileName: 'main.py',
    monacoLang: 'python',
  },
  {
    id: 'javascript',
    name: 'JavaScript',
    runtime: 'Node.js v20+ LTS',
    category: 'scripting',
    extensions: ['.js', '.mjs'],
    defaultFileName: 'index.js',
    monacoLang: 'javascript',
  },
  {
    id: 'typescript',
    name: 'TypeScript',
    runtime: 'Node.js + TSX v5',
    category: 'scripting',
    extensions: ['.ts'],
    defaultFileName: 'index.ts',
    monacoLang: 'typescript',
  },
  {
    id: 'sql',
    name: 'SQL (SQLite3)',
    runtime: 'SQLite 3.45 in-memory / disk',
    category: 'scripting',
    extensions: ['.sql'],
    defaultFileName: 'queries.sql',
    monacoLang: 'sql',
  },
  {
    id: 'r',
    name: 'R',
    runtime: 'R 4.4+ Statistical Engine',
    category: 'scripting',
    extensions: ['.r', '.R'],
    defaultFileName: 'analysis.r',
    monacoLang: 'r',
  },
  {
    id: 'bash',
    name: 'Bash',
    runtime: 'GNU Bash 5.2 shell',
    category: 'scripting',
    extensions: ['.sh', '.bash'],
    defaultFileName: 'script.sh',
    monacoLang: 'shell',
  },
  {
    id: 'php',
    name: 'PHP',
    runtime: 'PHP 8.3 CLI',
    category: 'scripting',
    extensions: ['.php'],
    defaultFileName: 'index.php',
    monacoLang: 'php',
  },
  {
    id: 'ruby',
    name: 'Ruby',
    runtime: 'Ruby 3.3 YJIT',
    category: 'scripting',
    extensions: ['.rb'],
    defaultFileName: 'main.rb',
    monacoLang: 'ruby',
  },

  // 4. Enterprise & Mobile
  {
    id: 'java',
    name: 'Java',
    runtime: 'OpenJDK 21 LTS',
    category: 'enterprise',
    extensions: ['.java'],
    defaultFileName: 'Main.java',
    monacoLang: 'java',
  },
  {
    id: 'csharp',
    name: 'C# (.NET)',
    runtime: '.NET 8.0 SDK / Roslyn',
    category: 'enterprise',
    extensions: ['.cs'],
    defaultFileName: 'Program.cs',
    monacoLang: 'csharp',
  },
  {
    id: 'kotlin',
    name: 'Kotlin',
    runtime: 'Kotlin 2.0 (JVM)',
    category: 'enterprise',
    extensions: ['.kt', '.kts'],
    defaultFileName: 'Main.kt',
    monacoLang: 'kotlin',
  },
  {
    id: 'swift',
    name: 'Swift',
    runtime: 'Swift 6.0 Toolchain',
    category: 'enterprise',
    extensions: ['.swift'],
    defaultFileName: 'main.swift',
    monacoLang: 'swift',
  },
];

export const POLYGLOT_STARTERS: Record<SupportedLanguageId, string> = {
  cpp: `#include <iostream>
#include <string>

// Universal helper: concise, pseudocode-like output (no verbose std::cout << chaining needed)
template<typename... Args>
void print(Args&&... args) {
    ((std::cout << std::forward<Args>(args) << " "), ...);
    std::cout << "\n";
}

int main() {
    print("🚀 Hello from C++ AI Studio!");

    int a = 10;
    int b = 25;
    print("Calculating:", a, "+", b, "=", a + b);

    for (int i = 1; i <= 3; i++) {
        print("  • Step", i, "completed");
    }

    print("Ready for high-performance C++ execution!");
    return 0;
}
`,

  c: `#include <stdio.h>

int main() {
    printf("Hello from C17 Multi-File Pipeline!\\n");
    int numbers[] = {10, 20, 30, 40, 50};
    int sum = 0;
    for (int i = 0; i < 5; i++) {
        sum += numbers[i];
    }
    printf("Sum of array elements: %d\\n", sum);
    return 0;
}
`,

  rust: `fn main() {
    println!("Hello from Rust!");
    let languages = ["C++", "Rust", "Go", "TypeScript", "Pseudocode"];
    println!("High performance languages in Studio:");
    for (idx, lang) in languages.iter().enumerate() {
        println!("{}. {}", idx + 1, lang);
    }
}
`,

  go: `package main

import (
    "fmt"
    "time"
)

func main() {
    fmt.Println("Hello from Go!")
    fmt.Printf("Current UTC time: %s\\n", time.Now().UTC().Format(time.RFC1123))
    
    items := []string{"Fast Compilation", "Garbage Collection", "Goroutines"}
    for _, item := range items {
        fmt.Println(" ->", item)
    }
}
`,

  pseudocode: `// Universal Omni-Dialect Pseudocode
BEGIN
    p = 4
    DISPLAY "Initial value: {P}"
    
    DISPLAY "Enter a number to add: "
    INPUT num
    
    total = p + num
    DISPLAY "Result calculation: {P} + {num} = {total}"
END
`,

  python: `# Python 3 Starter
import sys

def main():
    print(f"Hello from Python {sys.version.split()[0]}!")
    data = [x ** 2 for x in range(1, 8)]
    print(f"Computed squares: {data}")

if __name__ == "__main__":
    main()
`,

  javascript: `// JavaScript (Node.js) Starter
const os = require('os');

console.log("Hello from Node.js!");
console.log("Platform:", process.platform, "| Architecture:", process.arch);
const numbers = [1, 2, 3, 4, 5];
const doubled = numbers.map(n => n * 2);
console.log("Doubled numbers:", doubled);
`,

  typescript: `// TypeScript Starter
interface Developer {
    name: string;
    skills: string[];
    yearsExperience: number;
}

const dev: Developer = {
    name: "Alex",
    skills: ["TypeScript", "C++", "Pseudocode"],
    yearsExperience: 5
};

console.log(\`Developer \${dev.name} skills:\`, dev.skills.join(", "));
`,

  sql: `-- SQLite3 In-Memory Database Starter
CREATE TABLE students (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    grade REAL
);

INSERT INTO students (name, grade) VALUES ('Alice', 94.5);
INSERT INTO students (name, grade) VALUES ('Bob', 88.0);
INSERT INTO students (name, grade) VALUES ('Charlie', 91.2);

SELECT name, grade,
       CASE WHEN grade >= 90 THEN 'A' ELSE 'B' END as letter_grade
FROM students
ORDER BY grade DESC;
`,

  r: `# R Statistical Analysis Starter
data <- c(12, 15, 18, 22, 29, 35, 41, 49)
cat("Data vector:", data, "\\n")
cat("Mean:", mean(data), "\\n")
cat("Standard Deviation:", sd(data), "\\n")
cat("Median:", median(data), "\\n")
`,

  bash: `#!/usr/bin/env bash
echo "Hello from Bash shell!"
echo "Current directory: $(pwd)"
echo "Date: $(date)"
for i in {1..4}; do
    echo "Task step $i completed"
done
`,

  php: `<?php
echo "Hello from PHP " . phpversion() . "!\n";
$frameworks = ["Laravel", "Symfony", "WordPress"];
echo "Popular ecosystems:\n";
foreach ($frameworks as $idx => $fw) {
    echo ($idx + 1) . ". $fw\n";
}
`,

  ruby: `# Ruby Starter
puts "Hello from Ruby #{RUBY_VERSION}!"
scores = [85, 92, 78, 96, 88]
puts "Average score: #{scores.sum.to_f / scores.size}"
`,

  java: `public class Main {
    public static void main(String[] args) {
        System.out.println("Hello from Java OpenJDK!");
        int[] numbers = {5, 10, 15, 20, 25};
        int total = 0;
        for (int n : numbers) {
            total += n;
        }
        System.out.println("Computed sum: " + total);
    }
}
`,

  csharp: `using System;

class Program {
    static void Main() {
        Console.WriteLine("Hello from C# .NET!");
        var items = new[] { "LINQ", "Async/Await", "Pattern Matching" };
        foreach (var item in items) {
            Console.WriteLine($"Feature: {item}");
        }
    }
}
`,

  kotlin: `fun main() {
    println("Hello from Kotlin!")
    val numbers = listOf(1, 2, 3, 4, 5)
    val evens = numbers.filter { it % 2 == 0 }
    println("Even numbers: $evens")
}
`,

  swift: `import Foundation

print("Hello from Swift!")
let greetings = ["Hi", "Hello", "Welcome", "Bonjour"]
for greeting in greetings {
    print("Greeting: \\(greeting)")
}
`,
};

/**
 * Detects the language ID from a given file name or extension
 */
export function detectLanguageFromFilename(filename: string): SupportedLanguageId {
  if (!filename) return 'cpp';
  const lower = filename.toLowerCase().trim();

  // Pseudocode checks
  if (lower.endsWith('.pseudo') || lower.endsWith('.algo')) return 'pseudocode';

  // C++ checks
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.cxx') || lower.endsWith('.hpp')) {
    return 'cpp';
  }
  // .h check: inspect or default to cpp
  if (lower.endsWith('.h')) return 'cpp';
  if (lower.endsWith('.c')) return 'c';

  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.rs')) return 'rust';
  if (lower.endsWith('.go')) return 'go';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.cs')) return 'csharp';
  if (lower.endsWith('.kt') || lower.endsWith('.kts')) return 'kotlin';
  if (lower.endsWith('.swift')) return 'swift';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.r')) return 'r';
  if (lower.endsWith('.sh') || lower.endsWith('.bash')) return 'bash';
  if (lower.endsWith('.php')) return 'php';
  if (lower.endsWith('.rb')) return 'ruby';

  return 'cpp';
}

/**
 * Helper to get language definition by ID
 */
export function getLanguageDefinition(id: SupportedLanguageId): LanguageDefinition {
  return (
    SUPPORTED_LANGUAGES.find((lang) => lang.id === id) ||
    SUPPORTED_LANGUAGES[0]
  );
}

/**
 * Auto-detects code language with content-mismatch guard.
 * If the code clearly contains Python, Pseudocode, Java, etc. or the filename
 * has a specific extension, it locks to that language even if selectedLang is different.
 */
export function detectCodeLanguage(
  code: string,
  fileName?: string,
  selectedLang?: SupportedLanguageId | string
): SupportedLanguageId {
  const lowerFile = (fileName || '').toLowerCase().trim();
  const trimmed = (code || '').trim();
  const validSelected = (selectedLang && SUPPORTED_LANGUAGES.some((l) => l.id === selectedLang))
    ? (selectedLang as SupportedLanguageId)
    : undefined;

  // 1. Direct non-default file extension check (e.g. script.py, algo.pseudo, Main.java)
  if (lowerFile.endsWith('.py')) return 'python';
  if (lowerFile.endsWith('.pseudo') || lowerFile.endsWith('.algo')) return 'pseudocode';
  if (lowerFile.endsWith('.js') || lowerFile.endsWith('.mjs') || lowerFile.endsWith('.jsx')) return 'javascript';
  if (lowerFile.endsWith('.ts') || lowerFile.endsWith('.tsx')) return 'typescript';
  if (lowerFile.endsWith('.java')) return 'java';
  if (lowerFile.endsWith('.rs')) return 'rust';
  if (lowerFile.endsWith('.go')) return 'go';
  if (lowerFile.endsWith('.cs')) return 'csharp';
  if (lowerFile.endsWith('.kt') || lowerFile.endsWith('.kts')) return 'kotlin';
  if (lowerFile.endsWith('.swift')) return 'swift';
  if (lowerFile.endsWith('.sql')) return 'sql';
  if (lowerFile.endsWith('.r')) return 'r';
  if (lowerFile.endsWith('.sh') || lowerFile.endsWith('.bash')) return 'bash';
  if (lowerFile.endsWith('.php')) return 'php';
  if (lowerFile.endsWith('.rb')) return 'ruby';
  if (lowerFile.endsWith('.c') && !lowerFile.endsWith('.cpp')) return 'c';

  // If user explicitly selected a non-C/C++ language (e.g. Python, Pseudocode, Java),
  // NEVER let residual C++ cues or default 'main.cpp' filename override their explicit intent!
  if (validSelected && validSelected !== 'cpp' && validSelected !== 'c') {
    // Check if the user pasted complete code from another distinct language
    if (trimmed.length > 0) {
      if (validSelected !== 'python' && (/^\s*def\s+\w+\s*\(.*?\)\s*:/m.test(trimmed) || /^\s*import\s+\w+/m.test(trimmed))) {
        return 'python';
      }
      if (validSelected !== 'pseudocode' && (/\b(BEGIN|START|DEBUT|ALGORITHME)\b/i.test(trimmed) && /\b(END|STOP|FIN)\b/i.test(trimmed))) {
        return 'pseudocode';
      }
    }
    return validSelected;
  }

  // 2. Content-based detection guard (inspect code structure when selectedLang is cpp or unspecified)
  if (trimmed.length > 0) {
    // Strong Python cues: def ...:, elif ...:, from ... import, print(...) without semicolons, __name__ ==
    const hasPythonDefs = /^\s*def\s+\w+\s*\(.*?\)\s*:/m.test(trimmed);
    const hasPythonImports = /^\s*import\s+\w+/m.test(trimmed) || /^\s*from\s+\w+\s+import/m.test(trimmed);
    const hasPythonElif = /^\s*elif\s+.*?:/m.test(trimmed);
    const hasPythonPrint = /\bprint\s*\(.*?\)/.test(trimmed) && !trimmed.includes(';') && !trimmed.includes('#include');
    const hasPythonDunder = /__name__\s*==\s*['"]__main__['"]/.test(trimmed);
    if ((hasPythonDefs || hasPythonImports || hasPythonElif || hasPythonDunder || hasPythonPrint) && !trimmed.includes('#include')) {
      return 'python';
    }

    // Strong Pseudocode cues: BEGIN/END, ACCEPT, DISPLAY, INPUT, OUTPUT, DECLARE, <-, LIRE, AFFICHER
    const hasPseudoBlocks = /\b(BEGIN|START|DEBUT|ALGORITHME|ALGORITHM)\b/i.test(trimmed);
    const hasPseudoIO = /\b(ACCEPT|INPUT|DISPLAY|OUTPUT|READ|GET|LIRE|AFFICHER|ECRIRE)\b/i.test(trimmed) || /^(DISPLAY|OUTPUT|PRINT|WRITE|SHOW|PUT|AFFICHER|ECRIRE)\b/i.test(trimmed);
    const hasPseudoDeclare = /\bDECLARE\s+\w+\s*:\s*(INTEGER|REAL|STRING|BOOLEAN)/i.test(trimmed);
    const hasPseudoArrow = /<-/.test(trimmed);
    const hasPseudoAssign = /\bSET\s+\w+\s+TO\b/i.test(trimmed);
    if (hasPseudoBlocks || hasPseudoIO || hasPseudoDeclare || hasPseudoArrow || hasPseudoAssign) {
      return 'pseudocode';
    }

    // Java cues: public class, System.out.println, Scanner
    if (/\b(public\s+)?class\s+\w+/.test(trimmed) && (/\bSystem\.out\.(println|print)/.test(trimmed) || /\bpublic\s+static\s+void\s+main\b/.test(trimmed) || /\bScanner\b/.test(trimmed))) {
      return 'java';
    }

    // Rust cues: fn main(), println!, let mut
    if (/\bfn\s+main\s*\(/.test(trimmed) || /\bprintln!\s*\(/.test(trimmed) || /\blet\s+mut\s+/.test(trimmed)) {
      return 'rust';
    }

    // Go cues: package main, func main(), fmt.Println
    if (/\bpackage\s+main\b/.test(trimmed) || (/\bfunc\s+main\s*\(/.test(trimmed) && !trimmed.includes('#include'))) {
      return 'go';
    }

    // JavaScript / TypeScript cues: console.log, function keyword without C++ syntax
    if (/\bconsole\.log\s*\(/.test(trimmed) && !trimmed.includes('#include')) {
      return lowerFile.endsWith('.ts') ? 'typescript' : 'javascript';
    }

    // C++ cues: #include <iostream>, std::, cout <<, cin >>
    if (/#include\s*<|std::|cout\s*<<|cin\s*>>/.test(trimmed)) {
      return 'cpp';
    }
  }

  // 3. Fallback to user-selected language or 'cpp'
  return validSelected || 'cpp';
}

/**
 * Resolves the appropriate filename and file extension based on active file name, current code content, and selected language.
 */
export function resolveTargetFileInfo(
  fileName?: string,
  code?: string,
  selectedLanguage?: SupportedLanguageId | string
): { fileName: string; extension: string; languageId: SupportedLanguageId; languageName: string } {
  const langId = detectCodeLanguage(code || '', fileName, selectedLanguage);
  const langDef = getLanguageDefinition(langId);
  const primaryExt = langDef.extensions[0] || '.cpp';

  let resolvedName = (fileName || '').trim();

  if (!resolvedName) {
    resolvedName = langDef.defaultFileName || `main${primaryExt}`;
  } else {
    const dotIndex = resolvedName.lastIndexOf('.');
    if (dotIndex === -1) {
      resolvedName = `${resolvedName}${primaryExt}`;
    } else {
      if (
        (resolvedName === 'main.cpp' || resolvedName === 'untitled' || resolvedName === 'code.txt') &&
        langId !== 'cpp' &&
        langId !== 'c'
      ) {
        const baseName = langDef.defaultFileName.split('.')[0] || 'main';
        resolvedName = `${baseName}${primaryExt}`;
      }
    }
  }

  const dotIndex = resolvedName.lastIndexOf('.');
  const extension = dotIndex !== -1 ? resolvedName.slice(dotIndex) : primaryExt;

  return {
    fileName: resolvedName,
    extension,
    languageId: langId,
    languageName: langDef.name,
  };
}

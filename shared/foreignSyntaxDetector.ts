import { getLanguageDefinition } from './languages';
import type { ForeignSyntaxDiagnostic, SupportedLanguageId } from './types';

interface StripProfile {
  slashSlashComments: boolean;
  blockComments: boolean;
  hashComments: boolean;
  dashDashComments: boolean;
  htmlComments: boolean;
  doubleQuotes: boolean;
  singleQuotes: boolean;
  singleQuoteEscapeDoubled?: boolean;
  backtickStrings: boolean;
  cppRawStrings: boolean;
  tripleQuotes: boolean;
  maskHtmlEmbeddedBlocks?: boolean;
  maskMarkdownCodeBlocks?: boolean;
}

const C_LIKE_PROFILE: StripProfile = {
  slashSlashComments: true,
  blockComments: true,
  hashComments: false,
  dashDashComments: false,
  htmlComments: false,
  doubleQuotes: true,
  singleQuotes: true,
  backtickStrings: false,
  cppRawStrings: false,
  tripleQuotes: false,
};

function getStripProfile(lang: SupportedLanguageId): StripProfile {
  switch (lang) {
    case 'cpp':
      return { ...C_LIKE_PROFILE, cppRawStrings: true };
    case 'c':
    case 'objective-c':
    case 'java':
    case 'csharp':
    case 'go':
    case 'rust':
    case 'solidity':
    case 'wgsl':
    case 'systemverilog':
      return C_LIKE_PROFILE;
    case 'javascript':
    case 'typescript':
    case 'kotlin':
    case 'swift':
    case 'scala':
    case 'dart':
      return { ...C_LIKE_PROFILE, backtickStrings: true, tripleQuotes: lang === 'kotlin' || lang === 'swift' || lang === 'scala' || lang === 'dart' };
    case 'python':
      return {
        slashSlashComments: false,
        blockComments: false,
        hashComments: true,
        dashDashComments: false,
        htmlComments: false,
        doubleQuotes: true,
        singleQuotes: true,
        backtickStrings: false,
        cppRawStrings: false,
        tripleQuotes: true,
      };
    case 'sql':
      return {
        slashSlashComments: false,
        blockComments: true,
        hashComments: false,
        dashDashComments: true,
        htmlComments: false,
        doubleQuotes: true,
        singleQuotes: true,
        singleQuoteEscapeDoubled: true,
        backtickStrings: true,
        cppRawStrings: false,
        tripleQuotes: false,
      };
    case 'html':
    case 'xml':
      return {
        slashSlashComments: false,
        blockComments: false,
        hashComments: false,
        dashDashComments: false,
        htmlComments: true,
        doubleQuotes: true,
        singleQuotes: true,
        backtickStrings: false,
        cppRawStrings: false,
        tripleQuotes: false,
        maskHtmlEmbeddedBlocks: lang === 'html',
      };
    case 'pseudocode':
      return {
        slashSlashComments: true,
        blockComments: true,
        hashComments: true,
        dashDashComments: false,
        htmlComments: false,
        doubleQuotes: true,
        singleQuotes: true,
        backtickStrings: false,
        cppRawStrings: false,
        tripleQuotes: false,
      };
    case 'bash':
    case 'r':
    case 'perl':
    case 'yaml':
    case 'ini':
    case 'dockerfile':
    case 'graphql':
    case 'powershell':
    case 'tcl':
      return {
        slashSlashComments: false,
        blockComments: false,
        hashComments: true,
        dashDashComments: false,
        htmlComments: false,
        doubleQuotes: true,
        singleQuotes: true,
        backtickStrings: lang === 'bash' || lang === 'powershell',
        cppRawStrings: false,
        tripleQuotes: false,
      };
    case 'ruby':
    case 'elixir':
      return {
        slashSlashComments: false,
        blockComments: false,
        hashComments: true,
        dashDashComments: false,
        htmlComments: false,
        doubleQuotes: true,
        singleQuotes: true,
        backtickStrings: lang === 'ruby',
        cppRawStrings: false,
        tripleQuotes: false,
      };
    case 'php':
      return {
        ...C_LIKE_PROFILE,
        hashComments: true,
      };
    case 'lua':
      return {
        slashSlashComments: false,
        blockComments: false,
        hashComments: false,
        dashDashComments: true,
        htmlComments: false,
        doubleQuotes: true,
        singleQuotes: true,
        backtickStrings: false,
        cppRawStrings: false,
        tripleQuotes: false,
      };
    case 'css':
    case 'scss':
    case 'less':
      return {
        slashSlashComments: lang !== 'css',
        blockComments: true,
        hashComments: false,
        dashDashComments: false,
        htmlComments: false,
        doubleQuotes: true,
        singleQuotes: true,
        backtickStrings: false,
        cppRawStrings: false,
        tripleQuotes: false,
      };
    case 'markdown':
      return {
        slashSlashComments: false,
        blockComments: false,
        hashComments: false,
        dashDashComments: false,
        htmlComments: true,
        doubleQuotes: false,
        singleQuotes: false,
        backtickStrings: true,
        cppRawStrings: false,
        tripleQuotes: false,
        maskMarkdownCodeBlocks: true,
      };
    default:
      return C_LIKE_PROFILE;
  }
}

/**
 * Replaces comments and literals of the active language with spaces of identical length
 * (preserving `\n`) so line numbers and 1-based column offsets stay exact.
 */
function stripCommentsAndStringsPreservingLayout(
  code: string,
  lang: SupportedLanguageId
): string {
  const profile = getStripProfile(lang);
  const out: string[] = [];
  const len = code.length;
  let i = 0;

  const pushSpace = (count: number) => {
    for (let k = 0; k < count; k++) out.push(' ');
  };

  const maskChar = (ch: string) => {
    out.push(ch === '\n' ? '\n' : ' ');
  };

  while (i < len) {
    const ch = code[i];
    const next = code[i + 1] ?? '';

    // C++ raw string literal: R"delim(...)delim"
    if (
      profile.cppRawStrings &&
      ch === 'R' &&
      next === '"' &&
      (i === 0 || !/[A-Za-z0-9_]/.test(code[i - 1]))
    ) {
      const openParen = code.indexOf('(', i + 2);
      if (openParen !== -1 && openParen - (i + 2) <= 16) {
        const delim = code.slice(i + 2, openParen);
        if (!/[\s()\\]/.test(delim)) {
          const closing = `)${delim}"`;
          const closeIdx = code.indexOf(closing, openParen + 1);
          const endIdx = closeIdx === -1 ? len : closeIdx + closing.length;
          out.push('R');
          while (i + 1 < endIdx) {
            i++;
            maskChar(code[i]);
          }
          i++;
          continue;
        }
      }
    }

    // Markdown fenced code blocks ```...```
    if (profile.maskMarkdownCodeBlocks && ch === '`' && code.slice(i, i + 3) === '```') {
      const closeFence = code.indexOf('```', i + 3);
      const endIdx = closeFence === -1 ? len : closeFence + 3;
      while (i < endIdx) {
        maskChar(code[i]);
        i++;
      }
      continue;
    }

    // HTML <!-- ... --> comments and <script>/<style> inner bodies
    if (profile.htmlComments && ch === '<' && code.slice(i, i + 4) === '<!--') {
      const closeIdx = code.indexOf('-->', i + 4);
      const endIdx = closeIdx === -1 ? len : closeIdx + 3;
      while (i < endIdx) {
        maskChar(code[i]);
        i++;
      }
      continue;
    }

    if (profile.maskHtmlEmbeddedBlocks && ch === '<') {
      const tailLower = code.slice(i, i + 10).toLowerCase();
      if (tailLower.startsWith('<script') || tailLower.startsWith('<style')) {
        const tag = tailLower.startsWith('<script') ? 'script' : 'style';
        const openEnd = code.indexOf('>', i);
        if (openEnd !== -1) {
          // Copy the opening tag itself, mask its inner body up to </script> or </style>
          while (i <= openEnd) {
            out.push(code[i]);
            i++;
          }
          const lowerRest = code.slice(i).toLowerCase();
          const closeRel = lowerRest.indexOf(`</${tag}`);
          const bodyEnd = closeRel === -1 ? len : i + closeRel;
          while (i < bodyEnd) {
            maskChar(code[i]);
            i++;
          }
          continue;
        }
      }
    }

    // Line comments: //
    if (profile.slashSlashComments && ch === '/' && next === '/') {
      while (i < len && code[i] !== '\n') {
        out.push(' ');
        i++;
      }
      continue;
    }

    // Block comments: /* ... */
    if (profile.blockComments && ch === '/' && next === '*') {
      pushSpace(2);
      i += 2;
      while (i < len) {
        if (code[i] === '*' && code[i + 1] === '/') {
          pushSpace(2);
          i += 2;
          break;
        }
        maskChar(code[i]);
        i++;
      }
      continue;
    }

    // Hash comments: #
    if (profile.hashComments && ch === '#') {
      while (i < len && code[i] !== '\n') {
        out.push(' ');
        i++;
      }
      continue;
    }

    // SQL / Lua dash-dash comments: --
    if (profile.dashDashComments && ch === '-' && next === '-') {
      while (i < len && code[i] !== '\n') {
        out.push(' ');
        i++;
      }
      continue;
    }

    // Triple-quoted strings: """...""" or '''...'''
    if (
      profile.tripleQuotes &&
      ((ch === '"' && code.slice(i, i + 3) === '"""') ||
        (ch === "'" && code.slice(i, i + 3) === "'''"))
    ) {
      const quote = code.slice(i, i + 3);
      out.push(ch, ch, ch);
      i += 3;
      while (i < len) {
        if (code[i] === '\\' && i + 1 < len) {
          maskChar(code[i]);
          maskChar(code[i + 1]);
          i += 2;
          continue;
        }
        if (code.slice(i, i + 3) === quote) {
          out.push(ch, ch, ch);
          i += 3;
          break;
        }
        maskChar(code[i]);
        i++;
      }
      continue;
    }

    // Double-quoted strings
    if (profile.doubleQuotes && ch === '"') {
      out.push('"');
      i++;
      while (i < len) {
        if (code[i] === '\\' && i + 1 < len) {
          maskChar(code[i]);
          maskChar(code[i + 1]);
          i += 2;
          continue;
        }
        if (code[i] === '"') {
          out.push('"');
          i++;
          break;
        }
        if (code[i] === '\n') {
          out.push('\n');
          i++;
          break;
        }
        out.push(' ');
        i++;
      }
      continue;
    }

    // Single-quoted strings / char literals (skip French JUSQU'A apostrophe in pseudocode)
    if (profile.singleQuotes && ch === "'") {
      if (
        lang === 'pseudocode' &&
        i >= 5 &&
        code.slice(i - 5, i).toUpperCase() === 'JUSQU' &&
        (code[i + 1] === 'A' || code[i + 1] === 'a')
      ) {
        out.push(ch);
        i++;
        continue;
      }

      out.push("'");
      i++;
      while (i < len) {
        if (profile.singleQuoteEscapeDoubled && code[i] === "'" && code[i + 1] === "'") {
          pushSpace(2);
          i += 2;
          continue;
        }
        if (!profile.singleQuoteEscapeDoubled && code[i] === '\\' && i + 1 < len) {
          maskChar(code[i]);
          maskChar(code[i + 1]);
          i += 2;
          continue;
        }
        if (code[i] === "'") {
          out.push("'");
          i++;
          break;
        }
        if (code[i] === '\n') {
          out.push('\n');
          i++;
          break;
        }
        out.push(' ');
        i++;
      }
      continue;
    }

    // Backtick template strings
    if (profile.backtickStrings && ch === '`') {
      out.push('`');
      i++;
      while (i < len) {
        if (code[i] === '\\' && i + 1 < len) {
          maskChar(code[i]);
          maskChar(code[i + 1]);
          i += 2;
          continue;
        }
        if (code[i] === '`') {
          out.push('`');
          i++;
          break;
        }
        maskChar(code[i]);
        i++;
      }
      continue;
    }

    out.push(ch);
    i++;
  }

  return out.join('');
}

interface SyntaxRule {
  target: SupportedLanguageId;
  pattern: RegExp;
  describe: (matched: string) => string;
  appliesWhenSelected?: (selected: SupportedLanguageId, line: string, allStripped: string) => boolean;
}

const C_FAMILY: ReadonlySet<SupportedLanguageId> = new Set<SupportedLanguageId>([
  'cpp',
  'c',
  'objective-c',
]);
const JS_FAMILY: ReadonlySet<SupportedLanguageId> = new Set<SupportedLanguageId>([
  'javascript',
  'typescript',
]);
const MARKUP_FAMILY: ReadonlySet<SupportedLanguageId> = new Set<SupportedLanguageId>([
  'html',
  'xml',
  'php',
  'markdown',
]);

const SYNTAX_RULES: SyntaxRule[] = [
  // ---- C / C++ ----
  {
    target: 'cpp',
    pattern: /\bstd::(?:cout|cin|cerr|endl|vector|string|println|print)\b/,
    describe: (m) => `C++ standard library symbol '${m}'`,
    appliesWhenSelected: (sel) => sel !== 'cpp',
  },
  {
    target: 'cpp',
    pattern: /\b(?:cout\s*<<|cin\s*>>|cerr\s*<<)/,
    describe: (m) => `C++ stream operator '${m.replace(/\s+/g, ' ')}'`,
    appliesWhenSelected: (sel) => sel !== 'cpp',
  },
  {
    target: 'cpp',
    pattern: /\busing\s+namespace\s+std\b/,
    describe: () => `C++ directive 'using namespace std'`,
    appliesWhenSelected: (sel) => sel !== 'cpp',
  },
  {
    target: 'cpp',
    pattern: /^\s*#\s*include\s*(?:<[^>\s]+>|"[^"]*")/,
    describe: (m) => `C/C++ preprocessor '${m.trim()}'`,
    appliesWhenSelected: (sel) => !C_FAMILY.has(sel),
  },
  {
    target: 'cpp',
    pattern: /\bint\s+main\s*\(\s*(?:void|int\s+\w+)?/,
    describe: () => `C/C++ entry function 'int main(...)'`,
    appliesWhenSelected: (sel) => !C_FAMILY.has(sel),
  },

  // ---- Python ----
  {
    target: 'python',
    pattern: /\b(?:async\s+)?def\s+[A-Za-z_]\w*\s*\([^)]*\)\s*(?:->\s*[^:]+)?:/,
    describe: (m) => `Python function definition '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'python',
  },
  {
    target: 'python',
    pattern: /^\s*elif\b[^:]*:\s*$/,
    describe: () => `Python 'elif ...:' branch`,
    appliesWhenSelected: (sel) => sel !== 'python',
  },
  {
    target: 'python',
    pattern: /^\s*from\s+[A-Za-z_][\w.]*\s+import\s+(?:[A-Za-z_*])/,
    describe: (m) => `Python import '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'python',
  },
  {
    target: 'python',
    pattern: /\b__name__\s*==/,
    describe: () => `Python entry guard '__name__ == "__main__"'`,
    appliesWhenSelected: (sel) => sel !== 'python',
  },
  {
    target: 'python',
    pattern: /^\s*for\s+[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s+in\s+(?:range\s*\([^)]*\)|[^:;{]+):\s*$/,
    describe: (m) => `Python loop '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'python',
  },
  {
    target: 'python',
    pattern: /^\s*print\s*\([^;]*\)\s*$/,
    describe: () => `Python 'print(...)' statement`,
    appliesWhenSelected: (sel) =>
      sel !== 'python' && sel !== 'pseudocode' && sel !== 'r' && sel !== 'perl',
  },

  // ---- JavaScript / TypeScript ----
  {
    target: 'javascript',
    pattern: /\bconsole\.(?:log|warn|error|info|table)\s*\(/,
    describe: (m) => `JavaScript '${m.trim()}' call`,
    appliesWhenSelected: (sel) => !JS_FAMILY.has(sel),
  },
  {
    target: 'javascript',
    pattern: /\b(?:document|window)\.(?:getElementById|querySelector|addEventListener)\s*\(/,
    describe: (m) => `Browser DOM API '${m.trim()}'`,
    appliesWhenSelected: (sel) => !JS_FAMILY.has(sel),
  },
  {
    target: 'javascript',
    pattern: /\b(?:const|let)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
    describe: () => `JavaScript/TS arrow function binding`,
    appliesWhenSelected: (sel) => !JS_FAMILY.has(sel),
  },
  {
    target: 'javascript',
    pattern: /(?:===|!==)/,
    describe: (m) => `JavaScript strict equality '${m}'`,
    appliesWhenSelected: (sel) => !JS_FAMILY.has(sel) && sel !== 'php',
  },
  {
    target: 'typescript',
    pattern: /^\s*(?:export\s+)?interface\s+[A-Z][A-Za-z0-9_]*(?:<[^>]+>)?\s*(?:extends\s+[^{]+)?\{/,
    describe: (m) => `TypeScript interface '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel === 'javascript',
  },

  // ---- Java / Go / Rust ----
  {
    target: 'java',
    pattern: /\bpublic\s+static\s+void\s+main\s*\(/,
    describe: () => `Java 'public static void main(...)' entry point`,
    appliesWhenSelected: (sel) => sel !== 'java',
  },
  {
    target: 'java',
    pattern: /\bSystem\.out\.print(?:ln|f)?\s*\(/,
    describe: (m) => `Java '${m.trim()}' call`,
    appliesWhenSelected: (sel) => sel !== 'java',
  },
  {
    target: 'go',
    pattern: /^\s*package\s+main\s*$/,
    describe: () => `Go 'package main' declaration`,
    appliesWhenSelected: (sel) => sel !== 'go',
  },
  {
    target: 'go',
    pattern: /\bfunc\s+main\s*\(\s*\)/,
    describe: () => `Go 'func main()' entry point`,
    appliesWhenSelected: (sel) => sel !== 'go',
  },
  {
    target: 'go',
    pattern: /\bfmt\.(?:Print(?:ln|f)?|Scan(?:ln|f)?)\s*\(/,
    describe: (m) => `Go '${m.trim()}' call`,
    appliesWhenSelected: (sel) => sel !== 'go',
  },
  {
    target: 'rust',
    pattern: /\bfn\s+main\s*\(\s*\)/,
    describe: () => `Rust 'fn main()' entry point`,
    appliesWhenSelected: (sel) => sel !== 'rust',
  },
  {
    target: 'rust',
    pattern: /\be?println!\s*\(/,
    describe: (m) => `Rust macro '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'rust',
  },
  {
    target: 'rust',
    pattern: /\blet\s+mut\s+[A-Za-z_]\w*/,
    describe: (m) => `Rust mutable binding '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'rust',
  },

  // ---- SQL ----
  {
    target: 'sql',
    pattern: /\bSELECT\s+(?:\*|[A-Za-z_][\w.*,\s()]*)\s+FROM\s+[A-Za-z_]\w*/i,
    describe: () => `SQL 'SELECT ... FROM' query`,
    appliesWhenSelected: (sel) => sel !== 'sql',
  },
  {
    target: 'sql',
    pattern: /\b(?:CREATE|ALTER|DROP)\s+TABLE\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?[A-Za-z_]\w*/i,
    describe: (m) => `SQL DDL statement '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'sql',
  },
  {
    target: 'sql',
    pattern: /\bINSERT\s+INTO\s+[A-Za-z_]\w*/i,
    describe: (m) => `SQL '${m.trim()}' statement`,
    appliesWhenSelected: (sel) => sel !== 'sql',
  },

  // ---- HTML ----
  {
    target: 'html',
    pattern: /<!DOCTYPE\s+html\b/i,
    describe: () => `HTML5 '<!DOCTYPE html>' declaration`,
    appliesWhenSelected: (sel) => !MARKUP_FAMILY.has(sel),
  },
  {
    target: 'html',
    pattern: /(?:^|[\s(])<(?:html|head|body|div|span|section|article|header|footer|main|nav|form|button|table|h[1-6]|ul|ol|li|script|style)(?:\s[^>]*)?>/i,
    describe: (m) => `HTML tag '${m.trim()}'`,
    appliesWhenSelected: (sel) => !MARKUP_FAMILY.has(sel),
  },

  // ---- Pseudocode ----
  {
    target: 'pseudocode',
    pattern: /^\s*(?:ALGORITHME\s+[A-Za-z_]\w*|ENDIF|ENDWHILE|ENDFOR|END\s+IF|END\s+WHILE|END\s+FOR|FIN\s+SI|FIN\s+TANT\s+QUE|FIN\s+POUR)\b/i,
    describe: (m) => `Pseudocode keyword '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'pseudocode',
  },
  {
    target: 'pseudocode',
    pattern: /^\s*(?:DEBUT|BEGIN)\s*$/i,
    describe: (m) => `Pseudocode block delimiter '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'pseudocode' && sel !== 'sql' && sel !== 'pascal',
  },
  {
    target: 'pseudocode',
    pattern: /^\s*DECLARE\s+[A-Za-z_]\w*\s*:\s*(?:INTEGER|REAL|STRING|CHAR|BOOLEAN|ARRAY)\b/i,
    describe: (m) => `Pseudocode declaration '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'pseudocode',
  },
  {
    target: 'pseudocode',
    pattern: /^\s*(?:DISPLAY|OUTPUT|AFFICHER)\s+(?:"|'|\(|\w)/i,
    describe: (m) => `Pseudocode output statement '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'pseudocode',
  },
  {
    target: 'pseudocode',
    pattern: /^\s*(?:ACCEPT|LIRE)\s+[A-Za-z_]\w*\s*$/i,
    describe: (m) => `Pseudocode input statement '${m.trim()}'`,
    appliesWhenSelected: (sel) => sel !== 'pseudocode',
  },
  {
    target: 'pseudocode',
    pattern: /\b[A-Za-z_]\w*(?:\[[^\]]+\])?(?:\s+<-\s+|\s*←\s*)\S/,
    describe: () => `Pseudocode arrow assignment '<-'`,
    appliesWhenSelected: (sel) => sel !== 'pseudocode' && sel !== 'r' && sel !== 'go',
  },
];

const MAX_DIAGNOSTICS = 25;

/**
 * Deterministic 0ms analyzer that strips comments and literals of `selectedLanguage` first
 * before detecting unmistakable constructs belonging to another language.
 */
export function detectForeignLanguageSyntax(
  code: string,
  selectedLanguage: SupportedLanguageId
): ForeignSyntaxDiagnostic[] {
  if (!code || !code.trim()) {
    return [];
  }

  const stripped = stripCommentsAndStringsPreservingLayout(code, selectedLanguage);
  const lines = stripped.split('\n');
  const selectedName = getLanguageDefinition(selectedLanguage).name;
  const diagnostics: ForeignSyntaxDiagnostic[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (diagnostics.length >= MAX_DIAGNOSTICS) {
      break;
    }

    const line = lines[i];
    if (!line.trim()) {
      continue;
    }

    for (const rule of SYNTAX_RULES) {
      if (rule.target === selectedLanguage) {
        continue;
      }
      if (rule.appliesWhenSelected && !rule.appliesWhenSelected(selectedLanguage, line, stripped)) {
        continue;
      }

      const match = rule.pattern.exec(line);
      if (!match) {
        continue;
      }

      const rawMatched = match[0];
      const leadingWhitespaceLen = rawMatched.length - rawMatched.trimStart().length;
      const trimmedMatch = rawMatched.trim();
      if (!trimmedMatch) {
        continue;
      }

      const column = match.index + leadingWhitespaceLen + 1;
      const endColumn = column + trimmedMatch.length;
      const detectedName = getLanguageDefinition(rule.target).name;
      const constructDesc = rule.describe(trimmedMatch);

      diagnostics.push({
        category: 'foreign_syntax',
        line: i + 1,
        column,
        endColumn,
        selectedLanguage,
        detectedLanguage: rule.target,
        matchedConstruct: trimmedMatch,
        message: `${constructDesc} looks like ${detectedName}, while editor language is set to ${selectedName}.`,
        actions: [
          {
            type: 'switch_language',
            label: `Switch to ${detectedName}`,
            targetLanguage: rule.target,
          },
          {
            type: 'convert_with_ai',
            label: 'Convert with AI',
            sourceLanguage: rule.target,
            targetLanguage: selectedLanguage,
          },
        ],
      });
      break; // Emit at most one foreign diagnostic per line
    }
  }

  return diagnostics;
}

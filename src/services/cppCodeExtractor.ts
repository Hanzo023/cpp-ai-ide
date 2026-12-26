import { detectLanguageFromFilename } from '@shared/languages';
import type { SupportedLanguageId } from '@shared/types';

export interface ExtractedCodeBlock {
  code: string;
  language: SupportedLanguageId;
  confidence: 'exact' | 'heuristic';
}

export interface OcrFixResult {
  code: string;
  fixesApplied: string[];
}

const DIRECT_EXTENSION_LANGUAGE_MAP: Record<string, SupportedLanguageId> = {
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.h': 'cpp',
  '.c': 'c',
  '.py': 'python',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'typescript',
  '.sql': 'sql',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.md': 'markdown',
};

const FENCE_LANGUAGE_MAP: Record<string, SupportedLanguageId> = {
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  h: 'cpp',
  c: 'c',
  py: 'python',
  python: 'python',
  python3: 'python',
  js: 'javascript',
  javascript: 'javascript',
  node: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  sql: 'sql',
  sqlite: 'sql',
  html: 'html',
  htm: 'html',
  css: 'css',
};

export function inferLanguageFromFilename(filename: string): SupportedLanguageId {
  const base = (filename || '').trim().split(/[\\/]/).pop()?.toLowerCase() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = base.slice(dotIdx);
    const direct = DIRECT_EXTENSION_LANGUAGE_MAP[ext];
    if (direct) return direct;
  }
  return detectLanguageFromFilename(filename);
}

/**
 * Normalizes text extracted from Docs, PDFs, Markdown, or clipboard pastes:
 * - Converts smart quotes, Unicode dashes/minus, NBSP, fullwidth ASCII punctuation, and ligatures
 * - Normalizes line endings to LF and trims trailing whitespace while keeping indentation
 */
export function normalizeCppText(raw: string): string {
  if (!raw) return '';

  let text = raw.replace(/^\uFEFF/, '');
  text = text.replace(/\r\n?/g, '\n');

  // Remove zero-width characters & normalize Unicode spaces
  text = text.replace(/[\u200B-\u200D\uFEFF]/g, '');
  text = text.replace(/[\u00A0\u2007\u202F\u2009\u200A]/g, ' ');

  // Smart quotes -> straight ASCII quotes
  text = text.replace(/[\u201C\u201D\u201E\u201F]/g, '"');
  text = text.replace(/[\u2018\u2019\u201A\u201B]/g, "'");

  // Unicode dashes / minus -> ASCII hyphen-minus
  text = text.replace(/[\u2212\u2013\u2014\u2010\u2011]/g, '-');

  // Greek question mark (looks identical to semicolon)
  text = text.replace(/\u037E/g, ';');

  // Common PDF ligatures
  text = text
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl');

  // Fullwidth ASCII punctuation occasionally introduced by document processors
  const fullwidthMap: Record<string, string> = {
    '\uFF1C': '<',
    '\uFF1E': '>',
    '\uFF1B': ';',
    '\uFF1A': ':',
    '\uFF08': '(',
    '\uFF09': ')',
    '\uFF5B': '{',
    '\uFF5D': '}',
    '\uFF1D': '=',
    '\uFF0C': ',',
    '\uFF03': '#',
    '\uFF06': '&',
    '\uFF0B': '+',
    '\uFF0D': '-',
    '\uFF0A': '*',
    '\uFF0F': '/',
  };
  text = text.replace(/[\uFF03\uFF06\uFF08-\uFF0B\uFF0C-\uFF0F\uFF1A-\uFF1E\uFF5B\uFF5D]/g, (ch) => fullwidthMap[ch] ?? ch);

  // Trim trailing spaces per line (preserve leading indentation) and collapse excessive blank lines
  const lines = text.split('\n').map((line) => line.replace(/[ \t]+$/g, ''));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function looksLikeCppOrCode(snippet: string): boolean {
  const markers = [
    /#\s*include\s*[<"]/,
    /#\s*pragma\s+once/,
    /\busing\s+namespace\s+\w+/,
    /\bint\s+main\s*\(/,
    /\bvoid\s+main\s*\(/,
    /\bstd::(?:cout|cin|cerr|vector|string|map|unordered_map|endl)\b/,
    /\btemplate\s*</,
    /\b(?:class|struct)\s+[A-Za-z_]\w*\s*[:{]/,
    /\bprintf\s*\(/,
    /\breturn\s+[^;\n]+;/,
  ];
  let score = 0;
  for (const pattern of markers) {
    if (pattern.test(snippet)) score += 1;
  }
  return score >= 1;
}

function isCppStartLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  return (
    /^#\s*include\s*[<"]/.test(trimmed) ||
    /^#\s*pragma\s+once\b/.test(trimmed) ||
    /^#\s*define\s+[A-Za-z_]/.test(trimmed) ||
    /^using\s+namespace\s+[A-Za-z_]\w*\s*;/.test(trimmed) ||
    /^template\s*</.test(trimmed) ||
    /^(?:int|void|double|float|char|bool|long|short|auto|const|static|inline)\s+(?:[A-Za-z_]\w*::)*[A-Za-z_]\w*\s*\(/.test(trimmed) ||
    /^(?:class|struct|namespace)\s+[A-Za-z_]\w*/.test(trimmed)
  );
}

function isPreambleLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed === '' ||
    /^#\s*(?:include|define|pragma|ifdef|ifndef|endif)\b/.test(trimmed) ||
    /^using\s+(?:namespace\s+)?[A-Za-z_:]/.test(trimmed) ||
    /^typedef\b/.test(trimmed) ||
    /^\/\//.test(trimmed) ||
    /^\/\*/.test(trimmed) ||
    /^\*/.test(trimmed)
  );
}

/**
 * Counts net brace delta on a single line while ignoring string/char literals and // comments.
 */
function scanBraces(
  line: string,
  state: { inBlockComment: boolean; inString: '"' | "'" | null }
): { delta: number; sawOpen: boolean } {
  let delta = 0;
  let sawOpen = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];

    if (state.inBlockComment) {
      if (ch === '*' && next === '/') {
        state.inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (state.inString) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === state.inString) {
        state.inString = null;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      break;
    }
    if (ch === '/' && next === '*') {
      state.inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      state.inString = ch;
      continue;
    }
    if (ch === '{') {
      delta += 1;
      sawOpen = true;
    } else if (ch === '}') {
      delta -= 1;
    }
  }

  return { delta, sawOpen };
}

function extractBraceBalancedCppBlocks(normalized: string): string[] {
  const lines = normalized.split('\n');
  const results: string[] = [];
  let i = 0;

  while (i < lines.length) {
    if (!isCppStartLine(lines[i])) {
      i += 1;
      continue;
    }

    const blockStart = i;
    // Consume preamble lines (includes, defines, using, comments)
    let j = i;
    while (j < lines.length && isPreambleLine(lines[j])) {
      j += 1;
    }

    // Check if we hit a brace-delimited body (function/class/struct/namespace)
    const state = { inBlockComment: false, inString: null as '"' | "'" | null };
    let depth = 0;
    let opened = false;
    let lastCodeLine = j - 1;
    let blankRun = 0;

    while (j < lines.length) {
      const line = lines[j];
      const trimmed = line.trim();

      if (trimmed === '') {
        blankRun += 1;
        // Outside braces, two consecutive blank lines end the preamble/block
        if (!opened && blankRun >= 2) break;
        if (opened && depth === 0) break;
        j += 1;
        continue;
      }
      blankRun = 0;

      const { delta, sawOpen } = scanBraces(line, state);
      depth += delta;
      if (sawOpen) opened = true;

      if (opened) {
        lastCodeLine = j;
        if (depth <= 0) {
          // Peek ahead: if the very next non-empty line continues C++ code (e.g., another function), merge it
          let k = j + 1;
          while (k < lines.length && lines[k].trim() === '') k += 1;
          if (k < lines.length && isCppStartLine(lines[k])) {
            depth = 0;
            j = k;
            continue;
          }
          j += 1;
          break;
        }
      } else {
        if (
          isCppStartLine(line) ||
          isPreambleLine(line) ||
          trimmed.endsWith(';') ||
          trimmed.endsWith(')') ||
          trimmed.endsWith('{') ||
          /^[\w:*&<>\s]+$/.test(trimmed)
        ) {
          lastCodeLine = j;
        } else {
          // Likely prose interrupting before any brace opened
          break;
        }
      }

      j += 1;
    }

    const candidate = lines.slice(blockStart, Math.max(blockStart, lastCodeLine) + 1).join('\n').trim();
    if (candidate && looksLikeCppOrCode(candidate) && (opened || candidate.split('\n').length >= 2)) {
      results.push(candidate);
    }

    i = Math.max(i + 1, j);
  }

  return results;
}

/**
 * Extracts code blocks from Markdown/Docs/PDF/TXT text in priority order:
 * 1. Fenced markdown code blocks (exact)
 * 2. Brace-balanced C/C++ detection (heuristic)
 * 3. Normalized full-text fallback (heuristic)
 */
export function extractCppBlocks(raw: string): ExtractedCodeBlock[] {
  const normalized = normalizeCppText(raw);
  if (!normalized) return [];

  // 1. Fenced Markdown code blocks
  const fencedBlocks: ExtractedCodeBlock[] = [];
  const fenceRegex = /```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g;
  for (let match = fenceRegex.exec(normalized); match !== null; match = fenceRegex.exec(normalized)) {
    const tag = (match[1] || '').trim().toLowerCase();
    const body = match[2].trim();
    if (!body) continue;

    if (tag && FENCE_LANGUAGE_MAP[tag]) {
      fencedBlocks.push({
        code: body,
        language: FENCE_LANGUAGE_MAP[tag],
        confidence: 'exact',
      });
    } else if (!tag && looksLikeCppOrCode(body)) {
      fencedBlocks.push({
        code: body,
        language: 'cpp',
        confidence: 'exact',
      });
    }
  }

  if (fencedBlocks.length > 0) {
    return fencedBlocks;
  }

  // 2. Brace-balanced C/C++ detection
  const heuristicBlocks = extractBraceBalancedCppBlocks(normalized);
  if (heuristicBlocks.length > 0) {
    return heuristicBlocks.map((code) => ({
      code,
      language: 'cpp',
      confidence: 'heuristic',
    }));
  }

  // 3. Normalized fallback
  return [
    {
      code: normalized,
      language: 'cpp',
      confidence: 'heuristic',
    },
  ];
}

function fixCodeSegment(segment: string, appliedSet: Set<string>): string {
  let out = segment;

  const replaceWithLog = (pattern: RegExp, replacement: string, label: string) => {
    const next = out.replace(pattern, replacement);
    if (next !== out) {
      out = next;
      appliedSet.add(label);
    }
  };

  replaceWithLog(/#\s*[1lI]nclude\b/g, '#include', '#include');
  replaceWithLog(/#\s*inc[1lI]ude\b/g, '#include', '#include');
  replaceWithLog(/<\s*[1lI]0stream\s*>/gi, '<iostream>', '<iostream>');
  replaceWithLog(/<\s*i0stream\s*>/gi, '<iostream>', '<iostream>');
  replaceWithLog(/<\s*iostrearn\s*>/gi, '<iostream>', '<iostream>');
  replaceWithLog(/<\s*vect0r\s*>/gi, '<vector>', '<vector>');
  replaceWithLog(/<\s*str[1lI]ng\s*>/gi, '<string>', '<string>');
  replaceWithLog(/<\s*cstd[1lI]0\s*>/gi, '<cstdio>', '<cstdio>');
  replaceWithLog(/<\s*std[1lI]o\.h\s*>/gi, '<stdio.h>', '<stdio.h>');

  replaceWithLog(/\bstd\s*[:;]\s*[:;]/g, 'std::', 'std::');
  replaceWithLog(/\bc0ut\b/g, 'cout', 'cout');
  replaceWithLog(/\bc[1lI]n\b/g, 'cin', 'cin');
  replaceWithLog(/\bend[1I|]\b/g, 'endl', 'endl');
  replaceWithLog(/\bretum\b/g, 'return', 'return');
  replaceWithLog(/\bv0id\b/g, 'void', 'void');
  replaceWithLog(/\bf0r\b/g, 'for', 'for');
  replaceWithLog(/\bwhi[1I]e\b/g, 'while', 'while');
  replaceWithLog(/\bma[1I]n\s*\(/g, 'main(', 'main(');
  replaceWithLog(/\bmaln\s*\(/g, 'main(', 'main(');
  replaceWithLog(/\b[1lI]nt\s+(?=[A-Za-z_])/g, 'int ', 'int');
  replaceWithLog(/\bpr[1lI]ntf\s*\(/g, 'printf(', 'printf(');

  // Split stream insertion operator "< <" -> "<<"
  replaceWithLog(/(?<![<])<\s+<(?![<])/g, '<<', '<<');

  // Trailing colon mistyped for semicolon on unambiguous statements
  replaceWithLog(
    /^([ \t]*(?:return\b[^;\n:{}]*|break|continue|(?:std::)?cout\b[^;\n:{}]*|(?:std::)?cin\b[^;\n:{}]*)):[ \t]*$/gm,
    '$1;',
    'trailing ;'
  );

  return out;
}

/**
 * Applies conservative OCR punctuation & keyword repairs to C/C++ code
 * while strictly preserving string literals, char literals, and comments.
 *
 * Uses temporary sentinel placeholders so line-level regexes (e.g. trailing
 * colon -> semicolon on `cout << "..." << endl:`) retain full line context
 * without ever mutating literal or comment contents.
 */
export function applyOcrCppFixes(raw: string): OcrFixResult {
  const normalized = normalizeCppText(raw);
  const applied = new Set<string>();
  if (normalized !== raw.trim().replace(/\r\n?/g, '\n')) {
    applied.add('normalized punctuation/spacing');
  }

  let openSentinel = '\uE000';
  while (normalized.includes(openSentinel)) {
    openSentinel += '\uE000';
  }
  const closeSentinel = '\uE001';

  const preserved: string[] = [];
  const stash = (token: string): string => {
    const idx = preserved.push(token) - 1;
    return `${openSentinel}${idx}${closeSentinel}`;
  };

  let masked = '';
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    // Single-line comment // ...
    if (ch === '/' && next === '/') {
      const end = normalized.indexOf('\n', i);
      if (end === -1) {
        masked += stash(normalized.slice(i));
        break;
      }
      masked += stash(normalized.slice(i, end));
      i = end;
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      const end = normalized.indexOf('*/', i + 2);
      if (end === -1) {
        masked += stash(normalized.slice(i));
        break;
      }
      masked += stash(normalized.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    // Raw string literal R"delim(...)delim"
    if (ch === 'R' && next === '"') {
      const parenIdx = normalized.indexOf('(', i + 2);
      if (parenIdx !== -1 && parenIdx - (i + 2) <= 16) {
        const delim = normalized.slice(i + 2, parenIdx);
        const closing = `)${delim}"`;
        const closeIdx = normalized.indexOf(closing, parenIdx + 1);
        if (closeIdx !== -1) {
          masked += stash(normalized.slice(i, closeIdx + closing.length));
          i = closeIdx + closing.length;
          continue;
        }
      }
    }

    // String or char literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < normalized.length) {
        if (normalized[j] === '\\') {
          j += 2;
          continue;
        }
        if (normalized[j] === quote) {
          j += 1;
          break;
        }
        if (normalized[j] === '\n') {
          break;
        }
        j += 1;
      }
      masked += stash(normalized.slice(i, j));
      i = j;
      continue;
    }

    masked += ch;
    i += 1;
  }

  const fixed = fixCodeSegment(masked, applied);
  const restorePattern = new RegExp(`${openSentinel}(\\d+)${closeSentinel}`, 'g');
  const result = fixed.replace(restorePattern, (_, idx: string) => preserved[Number(idx)] ?? '');

  return {
    code: result,
    fixesApplied: Array.from(applied),
  };
}

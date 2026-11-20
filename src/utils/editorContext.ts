/**
 * Live Monaco Editor Context Utilities
 * Reads the live Monaco buffer, active file info, line counts, and formats L001-based numbered lines
 * to guarantee that AI Check and Copilot inspect current code with accurate, bounded line numbers.
 */

export interface LiveEditorContext {
  code: string;
  fileName: string;
  lineCount: number;
  numberedCode: string;
  selection?: {
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
    selectedText: string;
  } | null;
}

export type AssistantContextMode = 'general' | 'code' | 'doctor';

/**
 * Resolves whether the current prompt / state belongs to General Assistant Mode,
 * Active Code Mode, or Diagnostic/Doctor Mode.
 */
export function resolveContextMode(
  prompt: string,
  hasSelection: boolean,
  hasDiagnostics: boolean,
  forceMode?: AssistantContextMode
): AssistantContextMode {
  if (forceMode) return forceMode;
  if (hasDiagnostics) return 'code';
  if (hasSelection) return 'code';

  const codeKeywords = /\b(code|function|compile|compiler|error|bug|fix|segfault|syntax|refactor|class|struct|pointer|include|main|line|diagnostics|run|output|cpp|c\+\+|algorithm|loop|variable|header|memory|leak)\b/i;
  if (codeKeywords.test(prompt)) {
    return 'code';
  }

  return 'general';
}

/**
 * Formats code with explicit 1-based line numbers (e.g. "1 | #include <iostream>")
 */
export function formatCodeWithLineNumbers(
  code: string,
  startLine: number = 1,
  prefix: string = ''
): { numberedCode: string; lineCount: number } {
  if (code === undefined || code === null) {
    return { numberedCode: '', lineCount: 0 };
  }
  const lines = code.split('\n');
  const lineCount = lines.length;
  const numberedCode = lines
    .map((line, idx) => {
      const lineNum = startLine + idx;
      if (prefix === 'L') {
        const padded = String(lineNum).padStart(3, '0');
        return `L${padded} | ${line}`;
      }
      return prefix ? `${prefix}${lineNum} | ${line}` : `${lineNum} | ${line}`;
    })
    .join('\n');
  return { numberedCode, lineCount };
}

/**
 * Extracts a windowed region around the cursor/selection if the file exceeds maxLines,
 * otherwise returns the full file with proper line offset.
 */
export function getWindowedCodeSnippet(
  code: string,
  selection?: LiveEditorContext['selection'],
  maxLines: number = 300
): { snippet: string; startLine: number; endLine: number; isWindowed: boolean } {
  const lines = (code || '').split('\n');
  const total = lines.length;
  if (total <= maxLines) {
    return { snippet: code, startLine: 1, endLine: total, isWindowed: false };
  }

  const focusLine = selection?.startLine || 1;
  const halfWindow = Math.floor(maxLines / 2);
  let start = Math.max(1, focusLine - halfWindow);
  let end = Math.min(total, start + maxLines - 1);
  if (end - start + 1 < maxLines && start > 1) {
    start = Math.max(1, end - maxLines + 1);
  }

  const snippet = lines.slice(start - 1, end).join('\n');
  return { snippet, startLine: start, endLine: end, isWindowed: true };
}

/**
 * Extracts live code directly from the active Monaco editor model or instance.
 * Falls back to React state only when editor instance / models are not yet initialized.
 */
export function getLiveEditorContext(
  editorInstance?: any,
  fallbackCode: string = '',
  fallbackFileName: string = 'main.cpp'
): LiveEditorContext {
  let code = fallbackCode;
  let lineCount = (fallbackCode || '').split('\n').length;
  let selection: LiveEditorContext['selection'] = null;

  try {
    const monaco = typeof window !== 'undefined' ? (window as any).monaco : null;
    const editor = editorInstance || monaco?.editor?.getEditors?.()[0];

    if (editor && typeof editor.getValue === 'function') {
      code = editor.getValue();
      const model = editor.getModel?.();
      if (model && typeof model.getLineCount === 'function') {
        lineCount = model.getLineCount();
      } else {
        lineCount = (code || '').split('\n').length;
      }

      const sel = editor.getSelection?.();
      if (sel && (sel.startLineNumber !== sel.endLineNumber || sel.startColumn !== sel.endColumn)) {
        const selectedText = model && typeof model.getValueInRange === 'function' ? model.getValueInRange(sel) : '';
        if (selectedText) {
          selection = {
            startLine: sel.startLineNumber,
            startColumn: sel.startColumn,
            endLine: sel.endLineNumber,
            endColumn: sel.endColumn,
            selectedText,
          };
        }
      }
    } else if (monaco?.editor?.getModels?.()?.length > 0) {
      const model = monaco.editor.getModels()[0];
      if (model && typeof model.getValue === 'function') {
        code = model.getValue();
        lineCount = typeof model.getLineCount === 'function' ? model.getLineCount() : (code || '').split('\n').length;
      }
    }
  } catch (err) {
    console.warn('[EditorContext] Error reading live Monaco buffer:', err);
  }

  const { numberedCode } = formatCodeWithLineNumbers(code);

  return {
    code,
    fileName: fallbackFileName || 'main.cpp',
    lineCount: Math.max(1, lineCount),
    numberedCode,
    selection,
  };
}

export interface LineAnchorMatch {
  raw: string;
  startLine: number;
  endLine?: number;
}

/**
 * Parses markdown text to detect references to code lines like:
 * [Line 14], Line 14, Lines 14-22, L014, [L014], L014-L020
 */
export function parseLineAnchors(text: string): Array<string | LineAnchorMatch> {
  if (!text) return [];
  const anchorRegex = /\b(?:\[?(?:Line|Lines|L)\s*(\d+)(?:\s*(?:-|to)\s*(?:L)?(\d+))?\]?)\b/gi;
  const tokens: Array<string | LineAnchorMatch> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    tokens.push({
      raw: match[0],
      startLine: parseInt(match[1], 10),
      endLine: match[2] ? parseInt(match[2], 10) : undefined,
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

/**
 * Live Monaco Editor Context Utilities
 * Reads the live Monaco buffer, active file info, line counts, and formats 1-based numbered lines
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

/**
 * Formats code with explicit 1-based line numbers (e.g., "1 | #include <iostream>")
 */
export function formatCodeWithLineNumbers(code: string): { numberedCode: string; lineCount: number } {
  if (code === undefined || code === null) {
    return { numberedCode: '', lineCount: 0 };
  }
  const lines = code.split('\n');
  const lineCount = lines.length;
  const numberedCode = lines.map((line, idx) => `${idx + 1} | ${line}`).join('\n');
  return { numberedCode, lineCount };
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

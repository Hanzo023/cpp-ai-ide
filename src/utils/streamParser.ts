/**
 * Progressive Stream Parser and Raw Data Sanitizer for AI Agent Chat
 * Handles:
 *  1. <thinking>...</thinking> (Gemini-style progressive thinking accordion)
 *  2. <explanation>...</explanation> (Clean markdown text)
 *  3. <code_patch>...</code_patch> (Silently intercepted and hidden from visible UI)
 *  4. Fallback sanitization for leaked raw JSON blobs
 */

export interface ParsedStreamMessage {
  thinking?: string;
  isThinkingDone: boolean;
  explanation: string;
  codePatch?: {
    type?: string;
    fileName?: string;
    startLine?: number;
    endLine?: number;
    replacementCode?: string;
    explanation?: string;
  };
}

export function parseStreamPayload(raw: string, role: string = 'assistant'): ParsedStreamMessage {
  if (role !== 'assistant') {
    return {
      thinking: undefined,
      isThinkingDone: true,
      explanation: raw || '',
    };
  }

  let text = raw || '';
  let thinking: string | undefined;
  let isThinkingDone = true;
  let codePatch: ParsedStreamMessage['codePatch'] | undefined;

  // 1. Process <thinking>...</thinking>
  const thinkingOpenIdx = text.indexOf('<thinking>');
  if (thinkingOpenIdx !== -1) {
    const afterOpen = text.slice(thinkingOpenIdx + '<thinking>'.length);
    const thinkingCloseIdx = afterOpen.indexOf('</thinking>');
    if (thinkingCloseIdx !== -1) {
      thinking = afterOpen.slice(0, thinkingCloseIdx).trim();
      isThinkingDone = true;
      text = text.slice(0, thinkingOpenIdx) + afterOpen.slice(thinkingCloseIdx + '</thinking>'.length);
    } else {
      // Currently streaming inside <thinking>
      thinking = afterOpen.trim();
      isThinkingDone = false;
      text = text.slice(0, thinkingOpenIdx);
    }
  }

  // 2. Intercept and hide <code_patch>...</code_patch>
  const patchOpenIdx = text.search(/<code_patch>/i);
  if (patchOpenIdx !== -1) {
    const patchTagLength = 12; // '<code_patch>'.length
    const afterPatch = text.slice(patchOpenIdx + patchTagLength);
    const patchCloseIdx = afterPatch.search(/<\/code_patch>/i);
    const rawPatchContent = patchCloseIdx !== -1 ? afterPatch.slice(0, patchCloseIdx) : afterPatch;

    // Parse patch content into background action state
    try {
      let jsonStr = rawPatchContent.trim();
      if (jsonStr.startsWith('```json')) jsonStr = jsonStr.slice(7);
      if (jsonStr.startsWith('```')) jsonStr = jsonStr.slice(3);
      if (jsonStr.endsWith('```')) jsonStr = jsonStr.slice(0, -3);
      const parsed = JSON.parse(jsonStr.trim());
      if (parsed && typeof parsed === 'object') {
        codePatch = {
          type: parsed.type || 'edit',
          fileName: parsed.fileName || 'main.cpp',
          startLine: parsed.startLine ?? 1,
          endLine: parsed.endLine ?? 1,
          replacementCode: parsed.replacementCode || parsed.code || '',
          explanation: parsed.explanation || '',
        };
      }
    } catch {
      // Code block inside patch
      const codeBlockMatch = rawPatchContent.match(/```(?:[a-zA-Z0-9_-]+)?\n?([\s\S]*?)```/);
      const cleanCode = codeBlockMatch ? codeBlockMatch[1].trim() : rawPatchContent.trim();
      if (cleanCode) {
        codePatch = {
          type: 'edit',
          fileName: 'main.cpp',
          startLine: 1,
          endLine: 1,
          replacementCode: cleanCode,
          explanation: 'Suggested code patch',
        };
      }
    }

    // STRICTLY REMOVE <code_patch> from visible text (Never leak raw patch into chat bubble)
    if (patchCloseIdx !== -1) {
      text = text.slice(0, patchOpenIdx) + afterPatch.slice(patchCloseIdx + '</code_patch>'.length);
    } else {
      text = text.slice(0, patchOpenIdx);
    }
  }

  // 3. Remove legacy ```json:action blocks
  const actionMatch = text.match(/```json:action\s*([\s\S]*?)\s*```/);
  if (actionMatch) {
    try {
      const parsed = JSON.parse(actionMatch[1].trim());
      if (!codePatch) {
        codePatch = {
          type: parsed.type || 'edit',
          fileName: parsed.fileName || 'main.cpp',
          startLine: parsed.startLine ?? 1,
          endLine: parsed.endLine ?? 1,
          replacementCode: parsed.replacementCode || parsed.code || '',
          explanation: parsed.explanation || '',
        };
      }
    } catch {}
    text = text.replace(/```json:action\s*[\s\S]*?\s*```/, '');
  }

  // 4. Process <explanation>...</explanation> if present
  const explMatch = text.match(/<explanation>([\s\S]*?)(?:<\/explanation>|$)/i);
  if (explMatch) {
    text = explMatch[1].trim();
  } else {
    // Strip any lingering XML-like tags
    text = text
      .replace(/<\/?explanation>/gi, '')
      .replace(/<\/?thinking>/gi, '')
      .replace(/<\/?code_patch>/gi, '')
      .trim();
  }

  // 5. Fallback Raw JSON Sanitizer (If model forgot tags and dumped raw JSON)
  const trimmed = text.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('```json') && trimmed.endsWith('```'))
  ) {
    try {
      let jsonStr = trimmed;
      if (jsonStr.startsWith('```json')) jsonStr = jsonStr.slice(7);
      if (jsonStr.startsWith('```')) jsonStr = jsonStr.slice(3);
      if (jsonStr.endsWith('```')) jsonStr = jsonStr.slice(0, -3);
      const parsed = JSON.parse(jsonStr.trim());
      if (parsed && typeof parsed === 'object') {
        const humanMsg = parsed.explanation || parsed.message || parsed.reply || parsed.title || '';
        if (humanMsg) {
          text = humanMsg;
        }
        if (!codePatch && (parsed.replacementCode || parsed.code || parsed.patch)) {
          codePatch = {
            type: 'edit',
            fileName: parsed.fileName || 'main.cpp',
            startLine: parsed.startLine ?? 1,
            endLine: parsed.endLine ?? 1,
            replacementCode: parsed.replacementCode || parsed.code || parsed.patch || '',
            explanation: humanMsg,
          };
        }
      }
    } catch {}
  }

  // Double sanitize any stray raw JSON keys that might leak
  text = text
    .replace(/"replacementCode"\s*:\s*"[\s\S]*?"/g, '')
    .replace(/"originalCode"\s*:\s*"[\s\S]*?"/g, '')
    .trim();

  return {
    thinking,
    isThinkingDone,
    explanation: text,
    codePatch,
  };
}

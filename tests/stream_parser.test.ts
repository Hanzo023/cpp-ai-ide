import { describe, it, expect } from 'vitest';
import { parseStreamPayload } from '../src/utils/streamParser';

describe('AI Agent Stream Parser & Sanitizer', () => {
  it('correctly extracts thinking and explanation while completely hiding code_patch from UI', () => {
    const raw = `<thinking>
Analysis of loop bounds in binary search.
Mid calculation can overflow.
</thinking>
<explanation>
Your binary search calculates \`mid = (low + high) / 2\` which can overflow for large integer arrays.
Use \`low + (high - low) / 2\` instead.
</explanation>
<code_patch>
{
  "type": "edit",
  "fileName": "main.cpp",
  "startLine": 14,
  "endLine": 14,
  "replacementCode": "int mid = low + (high - low) / 2;",
  "explanation": "Safe midpoint calculation"
}
</code_patch>`;

    const parsed = parseStreamPayload(raw, 'assistant');

    expect(parsed.thinking).toContain('Analysis of loop bounds');
    expect(parsed.isThinkingDone).toBe(true);
    expect(parsed.explanation).toContain('Your binary search calculates');
    expect(parsed.explanation).not.toContain('<code_patch>');
    expect(parsed.explanation).not.toContain('replacementCode');
    expect(parsed.codePatch).toBeDefined();
    expect(parsed.codePatch?.replacementCode).toBe('int mid = low + (high - low) / 2;');
    expect(parsed.codePatch?.startLine).toBe(14);
  });

  it('detects live streaming thinking before closing tag arrives', () => {
    const streamChunk = `<thinking>
Analyzing potential null pointer dereference...`;

    const parsed = parseStreamPayload(streamChunk, 'assistant');
    expect(parsed.thinking).toBe('Analyzing potential null pointer dereference...');
    expect(parsed.isThinkingDone).toBe(false);
    expect(parsed.explanation).toBe('');
  });

  it('sanitizes raw JSON leaks when model forgets delimiters', () => {
    const rawJson = `{
      "explanation": "Fixed missing semicolon on line 5",
      "replacementCode": "int a = 10;"
    }`;

    const parsed = parseStreamPayload(rawJson, 'assistant');
    expect(parsed.explanation).toBe('Fixed missing semicolon on line 5');
    expect(parsed.codePatch?.replacementCode).toBe('int a = 10;');
    expect(parsed.explanation).not.toContain('replacementCode');
  });

  it('handles regular markdown text without tags cleanly', () => {
    const text = 'Here is how `std::vector` manages memory dynamically on the heap.';
    const parsed = parseStreamPayload(text, 'assistant');
    expect(parsed.thinking).toBeUndefined();
    expect(parsed.isThinkingDone).toBe(true);
    expect(parsed.explanation).toBe(text);
  });
});

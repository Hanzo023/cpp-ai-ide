import { describe, it, expect } from 'vitest';

// Pure logic mirrors the AIAgentPanel markdown parsing engine
export function parseMarkdownToTokens(content: string) {
  const codeBlockRegex = /```(?:([a-zA-Z0-9_-]+)\n)?([\s\S]*?)```/g;
  const parts: Array<{ type: 'text' | 'code'; value?: string; code?: string; lang?: string }> = [];
  let lastIndex = 0;
  let match;

  while ((match = codeBlockRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', value: content.slice(lastIndex, match.index) });
    }
    parts.push({ type: 'code', lang: match[1] || 'cpp', code: match[2].trim() });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length) {
    parts.push({ type: 'text', value: content.slice(lastIndex) });
  }
  return parts;
}

export type LineParsed =
  | { type: 'empty' }
  | { type: 'hr' }
  | { type: 'h1'; text: string }
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'h4'; text: string }
  | { type: 'ordered-list'; num: string; text: string }
  | { type: 'bullet-list'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'paragraph'; text: string };

export function parseLineType(line: string): LineParsed {
  const trimmed = line.trim();
  if (!trimmed) return { type: 'empty' };
  if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return { type: 'hr' };
  if (/^#\s+/.test(trimmed)) return { type: 'h1', text: trimmed.replace(/^#\s+/, '') };
  if (/^##\s+/.test(trimmed)) return { type: 'h2', text: trimmed.replace(/^##\s+/, '') };
  if (/^###\s+/.test(trimmed)) return { type: 'h3', text: trimmed.replace(/^###\s+/, '') };
  if (/^####+\s+/.test(trimmed)) return { type: 'h4', text: trimmed.replace(/^####+\s+/, '') };
  const orderedMatch = /^(\d+)\.\s+(.*)$/.exec(trimmed);
  if (orderedMatch) return { type: 'ordered-list', num: orderedMatch[1], text: orderedMatch[2] };
  const bulletMatch = /^[-*•]\s+(.*)$/.exec(trimmed);
  if (bulletMatch) return { type: 'bullet-list', text: bulletMatch[1] };
  if (/^>\s*/.test(trimmed)) return { type: 'quote', text: trimmed.replace(/^>\s*/, '') };
  return { type: 'paragraph', text: line };
}

export function parseInlineTokens(text: string) {
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\[[^\]]+\]\([^)]+\)|\*[^*]+\*)/g;
  return text.split(regex).filter(Boolean).map((part) => {
    if (part.startsWith('`') && part.endsWith('`')) return { type: 'code', content: part.slice(1, -1) };
    if (part.startsWith('**') && part.endsWith('**')) return { type: 'bold', content: part.slice(2, -2) };
    if (part.startsWith('__') && part.endsWith('__')) return { type: 'bold', content: part.slice(2, -2) };
    if (part.startsWith('*') && part.endsWith('*')) return { type: 'italic', content: part.slice(1, -1) };
    return { type: 'text', content: part };
  });
}

describe('AI Chat Markdown Parser & Formatter', () => {
  it('correctly splits code blocks from markdown text', () => {
    const raw = 'Below is a template:\n```cpp\n#include <iostream>\nint main() {}\n```\nDone!';
    const tokens = parseMarkdownToTokens(raw);
    expect(tokens).toHaveLength(3);
    expect(tokens[0].type).toBe('text');
    expect(tokens[1].type).toBe('code');
    expect(tokens[1].code).toContain('int main()');
    expect(tokens[2].type).toBe('text');
  });

  it('eliminates raw ### headers and extracts clean heading text', () => {
    const parsed = parseLineType("### Key Rules for 'main':");
    expect(parsed.type).toBe('h3');
    if (parsed.type === 'h3') {
      expect(parsed.text).toBe("Key Rules for 'main':");
      expect(parsed.text).not.toContain('###');
    }
  });

  it('eliminates raw --- dividers and recognizes horizontal rule', () => {
    const parsed = parseLineType('---');
    expect(parsed.type).toBe('hr');
  });

  it('parses ordered list items and strips raw numbers and asterisks', () => {
    const parsed = parseLineType('1. **Name:** It must be named `main`');
    expect(parsed.type).toBe('ordered-list');
    if (parsed.type === 'ordered-list') {
      expect(parsed.num).toBe('1');
      const inlineTokens = parseInlineTokens(parsed.text);
      expect(inlineTokens[0]).toEqual({ type: 'bold', content: 'Name:' });
      expect(inlineTokens.some((t) => t.type === 'code' && t.content === 'main')).toBe(true);
    }
  });

  it('parses unordered bullet items properly', () => {
    const parsed = parseLineType('- Compile with `-std=c++20`');
    expect(parsed.type).toBe('bullet-list');
    if (parsed.type === 'bullet-list') {
      expect(parsed.text).toBe('Compile with `-std=c++20`');
    }
  });
});

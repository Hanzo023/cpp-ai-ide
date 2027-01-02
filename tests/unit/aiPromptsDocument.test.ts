import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_MAX_PRIOR_CHARS,
  HISTORY_MAX_TURNS,
  SERVER_DOCUMENT_MAX_CHARS,
  SERVER_DOCUMENT_MAX_TOKENS,
  buildConversationPayload,
  buildSocraticSystemPrompt,
  buildSystemPrompt,
  buildUserContextMessage,
  clampDocumentSources,
  extractDocumentCitations,
  parseDocumentCitationToken,
  resolveAiTaskIntent,
  sanitizeConversationHistory,
} from '@shared/aiPrompts';
import type {
  AIConversationTurn,
  AIContextEnvelope,
  AIStreamEvent,
  AIStreamRequest,
  ChatThread,
  DocumentContextExcerpt,
} from '@shared/types';
import {
  buildConversationPayload as serverBuildConversationPayload,
  buildSystemPrompt as serverBuildSystemPrompt,
  buildUserContextMessage as serverBuildUserContextMessage,
} from '../../server/ai/prompts';
import {
  AI_SLASH_COMMANDS,
  expandSlashCommand,
  parseSlashCommand,
  sanitizeThreadForPersistence,
} from '@/hooks/useAiAssistant';
import { streamDirectProviderAi } from '@/services/directAiClient';

function makeDocExcerpt(
  overrides: Partial<DocumentContextExcerpt> = {}
): DocumentContextExcerpt {
  return {
    docId: 'doc-algo',
    title: 'graph_lab.pdf',
    totalPages: 18,
    outline: [
      { title: '1. Input Specification', page: 2 },
      { title: '2. Dijkstra Shortest Path', page: 7 },
    ],
    chunks: [
      {
        pageStart: 7,
        pageEnd: 8,
        text: 'Use a min-heap priority queue to achieve O((V + E) log V) time complexity.',
      },
    ],
    truncated: false,
    coveredPageLabel: 'pp. 7–8',
    estTokens: 120,
    ...overrides,
  };
}

function makeCodeContext(
  overrides: Partial<AIContextEnvelope> = {}
): AIContextEnvelope {
  return {
    fileName: 'dijkstra.cpp',
    baseHash: 'abc123sha256',
    totalLines: 14,
    cursorLine: 8,
    activeLanguage: 'cpp',
    diagnostics: [],
    foreignDiagnostics: [],
    numberedCodeWindow: '1 | #include <iostream>\n2 | using namespace std;\n3 | int main() { return 0; }',
    includeActiveCode: true,
    ...overrides,
  };
}

describe('Unified AI Task Intent & Prompt Isolation (shared/aiPrompts.ts)', () => {
  it('auto-infers code_chat, doc_qa, and code_vs_doc and honors explicit taskIntent', () => {
    const codeOnly = makeCodeContext();
    expect(resolveAiTaskIntent({ context: codeOnly })).toBe('code_chat');

    const docOnly = makeCodeContext({
      includeActiveCode: false,
      documentSources: [makeDocExcerpt()],
    });
    expect(resolveAiTaskIntent({ context: docOnly })).toBe('doc_qa');

    const both = makeCodeContext({
      includeActiveCode: true,
      documentSources: [makeDocExcerpt()],
    });
    expect(resolveAiTaskIntent({ context: both })).toBe('code_vs_doc');

    // Explicit override wins
    expect(resolveAiTaskIntent({ context: both, taskIntent: 'doc_qa' })).toBe('doc_qa');
    expect(resolveAiTaskIntent({ context: docOnly, taskIntent: 'code_chat' })).toBe('code_chat');
  });

  it('code_chat preserves exact C++ system prompt, using namespace std;, and SEARCH/REPLACE rules', () => {
    const ctx = makeCodeContext();
    const prompt = buildSystemPrompt(ctx);
    const serverPrompt = serverBuildSystemPrompt(ctx);

    expect(prompt).toBe(serverPrompt);
    expect(prompt).toContain('Principal Systems & Polyglot Code Engineer');
    expect(prompt).toContain('SEARCH/REPLACE');
    expect(prompt).toContain('<<<<<<< SEARCH');
    expect(prompt).toContain('using namespace std;');
    expect(prompt).toContain('NEVER prefix standard library names with `std::`');

    const userMsg = buildUserContextMessage(ctx);
    expect(userMsg).toBe(serverBuildUserContextMessage(ctx));
    expect(userMsg).toContain('[NUMBERED CODE WINDOW]');
    expect(userMsg).not.toContain('[DOCUMENT SOURCES]');
  });

  it('doc_qa uses Document Analyst prompt and OMITS using namespace std; and SEARCH/REPLACE rules', () => {
    const ctx = makeCodeContext({
      includeActiveCode: false,
      documentSources: [makeDocExcerpt()],
    });

    const prompt = buildSystemPrompt(ctx);
    expect(prompt).toContain('Technical Document Analyst');
    expect(prompt).toContain('[p.12]');
    expect(prompt).toContain('INTELLECTUAL HONESTY');
    expect(prompt).toContain('outside the retrieved pages');

    // Strict isolation: no C++ style directives or SEARCH/REPLACE diff syntax on pure PDF Q&A
    expect(prompt).not.toContain('using namespace std;');
    expect(prompt).not.toContain('std::');
    expect(prompt).not.toContain('SEARCH/REPLACE');
    expect(prompt).not.toContain('<<<<<<< SEARCH');

    const userMsg = buildUserContextMessage(ctx);
    expect(userMsg).toContain('[DOCUMENT CONTEXT ENVELOPE]');
    expect(userMsg).toContain('[DOCUMENT SOURCES]');
    expect(userMsg).toContain('=== Document: graph_lab.pdf');
    expect(userMsg).toContain('--- [pp.7-8] ---');
    expect(userMsg).not.toContain('[NUMBERED CODE WINDOW]');
    expect(userMsg).not.toContain('BaseSHA256:');
  });

  it('code_vs_doc combines Spec-to-Code SEARCH/REPLACE + [p.X] and [Line Y] grounding rules', () => {
    const ctx = makeCodeContext({
      includeActiveCode: true,
      documentSources: [makeDocExcerpt()],
    });

    const prompt = buildSystemPrompt(ctx);
    expect(prompt).toContain('Spec-to-Code Systems Engineer');
    expect(prompt).toContain('SEARCH/REPLACE');
    expect(prompt).toContain('<<<<<<< SEARCH');
    expect(prompt).toContain('using namespace std;');
    expect(prompt).toContain('[p.X]');
    expect(prompt).toContain('[Line Y]');
    expect(prompt).toContain('graph_lab.pdf');

    const userMsg = buildUserContextMessage(ctx);
    expect(userMsg).toContain('[NUMBERED CODE WINDOW]');
    expect(userMsg).toContain('BaseSHA256: abc123sha256');
    expect(userMsg).toContain('[DOCUMENT SOURCES]');
    expect(userMsg).toContain('graph_lab.pdf');
  });

  it('isolates Socratic Tutor prompt cleanly on doc_qa vs code_vs_doc', () => {
    const docCtx = makeCodeContext({
      includeActiveCode: false,
      documentSources: [makeDocExcerpt()],
    });
    const socraticDoc = buildSocraticSystemPrompt(docCtx, 'en');
    expect(socraticDoc).toContain('Socratic Computer Science Document Tutor');
    expect(socraticDoc).toContain('[p.12]');
    expect(socraticDoc).not.toContain('using namespace std;');
    expect(socraticDoc).not.toContain('SEARCH/REPLACE');

    const hybridCtx = makeCodeContext({
      includeActiveCode: true,
      documentSources: [makeDocExcerpt()],
    });
    const socraticHybrid = buildSocraticSystemPrompt(hybridCtx, 'km');
    expect(socraticHybrid).toContain('Socratic C/C++ Computer Science Tutor');
    expect(socraticHybrid).toContain('[p.X]');
    expect(socraticHybrid).toContain('KHMER');
  });
});

describe('Server-side 24,000-token (96,000-char) Document Clamp', () => {
  it('hard-clamps oversized multi-document sources to <= 96,000 chars and marks truncated', () => {
    expect(SERVER_DOCUMENT_MAX_TOKENS).toBe(24_000);
    expect(SERVER_DOCUMENT_MAX_CHARS).toBe(96_000);

    const bigChunkA = 'A'.repeat(60_000);
    const bigChunkB = 'B'.repeat(60_000);
    const bigChunkC = 'C'.repeat(40_000);

    const sources: DocumentContextExcerpt[] = [
      makeDocExcerpt({
        docId: 'doc-1',
        title: 'textbook_part1.pdf',
        selection: { page: 1, text: 'S'.repeat(5_000) },
        chunks: [
          { pageStart: 1, pageEnd: 10, text: bigChunkA },
          { pageStart: 11, pageEnd: 20, text: bigChunkB },
        ],
        truncated: false,
      }),
      makeDocExcerpt({
        docId: 'doc-2',
        title: 'textbook_part2.pdf',
        chunks: [{ pageStart: 1, pageEnd: 5, text: bigChunkC }],
        truncated: false,
      }),
    ];

    const clamped = clampDocumentSources(sources);
    let totalChars = 0;
    for (const doc of clamped) {
      if (doc.selection?.text) totalChars += doc.selection.text.length;
      if (doc.outline) {
        for (const item of doc.outline) {
          totalChars += item.title.length + 12;
        }
      }
      for (const ch of doc.chunks) {
        totalChars += ch.text.length;
      }
    }

    expect(totalChars).toBeLessThanOrEqual(SERVER_DOCUMENT_MAX_CHARS);
    expect(clamped.some((d) => d.truncated)).toBe(true);
    // Second doc should be dropped completely once the 96k ceiling is exhausted
    expect(clamped.find((d) => d.docId === 'doc-2')).toBeUndefined();
  });

  it('enforces the 96k clamp inside buildUserContextMessage and server delegate', () => {
    const oversizedCtx = makeCodeContext({
      includeActiveCode: false,
      documentSources: [
        makeDocExcerpt({
          docId: 'huge',
          title: 'huge.pdf',
          chunks: [
            { pageStart: 1, pageEnd: 20, text: 'X'.repeat(130_000) },
          ],
        }),
      ],
    });

    const msg = buildUserContextMessage(oversizedCtx);
    const serverMsg = serverBuildUserContextMessage(oversizedCtx);
    expect(msg).toBe(serverMsg);
    // Overhead for envelope headers is a few hundred chars; body must never approach 130k
    expect(msg.length).toBeLessThan(SERVER_DOCUMENT_MAX_CHARS + 1_500);
    expect(msg).toContain('partial/truncated');
  });
});

describe('History Attachment Stripping & 12-Turn / 16k-Char Cap', () => {
  it('strips attachments from historical turns older than the latest user message', () => {
    const oldPdfAttachment = {
      name: 'old_spec.pdf',
      mimeType: 'application/pdf',
      dataBase64: `JVBERi0xLjQK${'A'.repeat(20_000)}`,
    };
    const latestImgAttachment = {
      name: 'diagram.png',
      mimeType: 'image/png',
      dataBase64: 'iVBORw0KGgo=',
    };

    const messages: AIConversationTurn[] = [
      { role: 'user', content: 'Read this PDF', attachments: [oldPdfAttachment] },
      { role: 'assistant', content: 'Done reading.' },
      { role: 'user', content: 'Check another file', attachments: [oldPdfAttachment] },
      { role: 'assistant', content: 'Checked.' },
      { role: 'user', content: 'Explain this diagram', attachments: [latestImgAttachment] },
    ];

    const sanitized = sanitizeConversationHistory(messages);
    expect(sanitized).toHaveLength(5);
    expect(sanitized[0].attachments).toBeUndefined();
    expect(sanitized[2].attachments).toBeUndefined();
    expect(sanitized[4].attachments).toEqual([latestImgAttachment]);
  });

  it('caps forwarded conversation history to last 12 turns and ~16,000 prior chars', () => {
    expect(HISTORY_MAX_TURNS).toBe(12);
    expect(HISTORY_MAX_PRIOR_CHARS).toBe(16_000);

    const manyTurns: AIConversationTurn[] = [];
    for (let i = 0; i < 20; i += 1) {
      manyTurns.push({
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: `Turn ${i}: ${'z'.repeat(2_500)}`,
      });
    }
    // Latest user turn must remain intact
    manyTurns.push({
      role: 'user',
      content: 'Final latest user question must stay untouched.',
    });

    const sanitized = sanitizeConversationHistory(manyTurns);
    expect(sanitized.length).toBeLessThanOrEqual(HISTORY_MAX_TURNS);
    expect(sanitized[sanitized.length - 1].content).toBe(
      'Final latest user question must stay untouched.'
    );

    const priorChars = sanitized
      .slice(0, -1)
      .reduce((sum, turn) => sum + turn.content.length, 0);
    expect(priorChars).toBeLessThanOrEqual(HISTORY_MAX_PRIOR_CHARS);
  });

  it('produces identical payload from shared and server buildConversationPayload', () => {
    const req: AIStreamRequest = {
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      messages: [
        {
          role: 'user',
          content: 'Old turn',
          attachments: [{ name: 'old.pdf', mimeType: 'application/pdf', dataBase64: 'AAAA' }],
        },
        { role: 'assistant', content: 'Old answer' },
        { role: 'user', content: 'Summarize page 7' },
      ],
      context: makeCodeContext({
        includeActiveCode: false,
        documentSources: [makeDocExcerpt()],
      }),
    };

    const sharedPayload = buildConversationPayload(req);
    const serverPayload = serverBuildConversationPayload(req);
    expect(sharedPayload).toEqual(serverPayload);
    expect(sharedPayload.taskIntent).toBe('doc_qa');
    expect(sharedPayload.turns[0].attachments).toBeUndefined();
    expect(sharedPayload.turns[2].content).toContain('[USER REQUEST]\nSummarize page 7');
  });

  it('sanitizeThreadForPersistence strips raw base64 PDFs before IndexedDB writes', () => {
    const thread: ChatThread = {
      id: 't-1',
      title: 'PDF Session',
      createdAt: 1,
      updatedAt: 2,
      pinnedDocIds: ['doc-1'],
      messages: [
        {
          id: 'm-1',
          role: 'user',
          content: 'Inspect spec',
          timestamp: 10,
          attachments: [
            {
              name: 'lecture.pdf',
              mimeType: 'application/pdf',
              dataBase64: `JVBERi0xLjQ=${'B'.repeat(10_000)}`,
            },
            {
              name: 'tiny.txt',
              mimeType: 'text/plain',
              dataBase64: 'aGVsbG8=',
            },
          ],
        },
      ],
    };

    const persisted = sanitizeThreadForPersistence(thread);
    expect(persisted.messages[0].attachments?.[0].dataBase64).toBe('');
    expect(persisted.messages[0].attachments?.[0].name).toBe('lecture.pdf');
    expect(persisted.messages[0].attachments?.[1].dataBase64).toBe('aGVsbG8=');
    // Original thread remains unmutated
    expect(thread.messages[0].attachments?.[0].dataBase64.length).toBeGreaterThan(1000);
  });
});

describe('Direct Provider Streaming (doc_qa patch suppression & shared prompts)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function mockGeminiSseResponse(textPayload: string): Response {
    const encoder = new TextEncoder();
    const sse = `data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ text: textPayload }] } }],
    })}\n\n`;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(sse));
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  }

  it('suppresses patch SSE events in doc_qa mode while preserving SHA-256 patches in code_vs_doc', async () => {
    const fakeModelOutput = [
      'Per [graph_lab.pdf p.7], update main:',
      'File: dijkstra.cpp',
      '<<<<<<< SEARCH',
      'int main() { return 0; }',
      '=======',
      'int main() { cout << 1; return 0; }',
      '>>>>>>> REPLACE',
    ].join('\n');

    const capturedBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = vi.fn().mockImplementation(async (_url, init) => {
      if (init?.body && typeof init.body === 'string') {
        capturedBodies.push(JSON.parse(init.body) as Record<string, unknown>);
      }
      return mockGeminiSseResponse(fakeModelOutput);
    }) as unknown as typeof fetch;

    // 1. doc_qa must NOT emit patch events and must use Document Analyst prompt
    const docQaEvents: AIStreamEvent[] = [];
    for await (const ev of streamDirectProviderAi(
      {
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        messages: [
          {
            role: 'user',
            content: 'Prior turn',
            attachments: [{ name: 'old.pdf', mimeType: 'application/pdf', dataBase64: 'OLD' }],
          },
          { role: 'assistant', content: 'Ack' },
          { role: 'user', content: 'What does page 7 say?' },
        ],
        context: makeCodeContext({
          includeActiveCode: false,
          documentSources: [makeDocExcerpt()],
        }),
      },
      'test-key'
    )) {
      docQaEvents.push(ev);
    }

    expect(docQaEvents.some((e) => e.type === 'patch')).toBe(false);
    expect(docQaEvents.some((e) => e.type === 'done')).toBe(true);
    const firstSys = (capturedBodies[0].systemInstruction as { parts: Array<{ text: string }> })
      .parts[0].text;
    expect(firstSys).toContain('Technical Document Analyst');
    expect(firstSys).not.toContain('using namespace std;');
    const firstContents = capturedBodies[0].contents as Array<{ parts: unknown[] }>;
    // Historical PDF attachment stripped
    expect(firstContents[0].parts).toHaveLength(1);

    // 2. code_vs_doc MUST emit patch with SHA-256 baseHash
    const hybridEvents: AIStreamEvent[] = [];
    for await (const ev of streamDirectProviderAi(
      {
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        messages: [{ role: 'user', content: 'Implement page 7' }],
        context: makeCodeContext({
          includeActiveCode: true,
          documentSources: [makeDocExcerpt()],
        }),
      },
      'test-key'
    )) {
      hybridEvents.push(ev);
    }

    const patchEvent = hybridEvents.find((e) => e.type === 'patch');
    expect(patchEvent).toBeDefined();
    if (patchEvent && patchEvent.type === 'patch') {
      expect(patchEvent.patch.baseHash).toBe('abc123sha256');
      expect(patchEvent.patch.fileName).toBe('dijkstra.cpp');
    }
  });
});

describe('Document Page Citation Parsing ([p.N] and [doc.pdf p.N])', () => {
  it('parses single-page, range, and titled citations accurately', () => {
    expect(parseDocumentCitationToken('[p.12]')).toEqual({
      raw: '[p.12]',
      docTitle: null,
      page: 12,
    });
    expect(parseDocumentCitationToken('[p. 4]')).toEqual({
      raw: '[p. 4]',
      docTitle: null,
      page: 4,
    });
    expect(parseDocumentCitationToken('[pp. 5-8]')).toEqual({
      raw: '[pp. 5-8]',
      docTitle: null,
      page: 5,
      endPage: 8,
    });
    expect(parseDocumentCitationToken('[lab3.pdf p.12]')).toEqual({
      raw: '[lab3.pdf p.12]',
      docTitle: 'lab3.pdf',
      page: 12,
    });
    expect(parseDocumentCitationToken('[Graph Spec.pdf, p. 9]')).toEqual({
      raw: '[Graph Spec.pdf, p. 9]',
      docTitle: 'Graph Spec.pdf',
      page: 9,
    });
  });

  it('ignores non-page tokens such as [Line 12], L12, array indexes, and URLs', () => {
    expect(parseDocumentCitationToken('[Line 12]')).toBeNull();
    expect(parseDocumentCitationToken('L12')).toBeNull();
    expect(parseDocumentCitationToken('[0]')).toBeNull();
    expect(parseDocumentCitationToken('[https://example.com p.2]')).toBeNull();

    const extracted = extractDocumentCitations(
      'Check [Line 14] against [p.3] and [lab3.pdf p.12] plus [Spec Notes.pdf pp.7–9].'
    );
    expect(extracted).toHaveLength(3);
    expect(extracted.map((c) => ({ doc: c.docTitle, page: c.page, end: c.endPage }))).toEqual([
      { doc: null, page: 3, end: undefined },
      { doc: 'lab3.pdf', page: 12, end: undefined },
      { doc: 'Spec Notes.pdf', page: 7, end: 9 },
    ]);
  });
});

describe('Document-Aware Slash Commands (/summarize, /check-spec, /implement)', () => {
  it('registers /summarize, /check-spec, and /implement in AI_SLASH_COMMANDS', () => {
    const names = AI_SLASH_COMMANDS.map((c) => c.command);
    expect(names).toContain('/summarize');
    expect(names).toContain('/check-spec');
    expect(names).toContain('/implement');
  });

  it('parses and expands document slash commands with appropriate taskIntent and grounding flags', () => {
    expect(parseSlashCommand('/summarize')).toEqual({ command: '/summarize', args: '' });
    expect(parseSlashCommand('/check-spec constraints')).toEqual({
      command: '/check-spec',
      args: 'constraints',
    });
    expect(parseSlashCommand('/implement dijkstra heap')).toEqual({
      command: '/implement',
      args: 'dijkstra heap',
    });

    const sumAction = expandSlashCommand('/summarize', {
      fileName: 'main.cpp',
      language: 'cpp',
      activeDocTitle: 'graph_lab.pdf',
    });
    expect(sumAction?.kind).toBe('prompt');
    if (sumAction?.kind === 'prompt') {
      expect(sumAction.taskIntent).toBe('doc_qa');
      expect(sumAction.includeFile).toBe(false);
      expect(sumAction.includeDocument).toBe(true);
      expect(sumAction.cacheSummary).toBe(true);
      expect(sumAction.expandedPrompt).toContain('graph_lab.pdf');
    }

    const specAction = expandSlashCommand('/check-spec', {
      fileName: 'main.cpp',
      language: 'cpp',
      activeDocTitle: 'graph_lab.pdf',
    });
    expect(specAction?.kind).toBe('prompt');
    if (specAction?.kind === 'prompt') {
      expect(specAction.taskIntent).toBe('code_vs_doc');
      expect(specAction.includeFile).toBe(true);
      expect(specAction.includeDocument).toBe(true);
      expect(specAction.expandedPrompt).toContain('[p.X]');
      expect(specAction.expandedPrompt).toContain('[Line Y]');
    }

    const implAction = expandSlashCommand('/implement min-heap priority queue', {
      fileName: 'main.cpp',
      language: 'cpp',
      activeDocTitle: 'graph_lab.pdf',
    });
    expect(implAction?.kind).toBe('prompt');
    if (implAction?.kind === 'prompt') {
      expect(implAction.taskIntent).toBe('code_vs_doc');
      expect(implAction.includeFile).toBe(true);
      expect(implAction.includeDocument).toBe(true);
      expect(implAction.expandedPrompt).toContain('SEARCH/REPLACE');
      expect(implAction.expandedPrompt).toContain('min-heap priority queue');
    }
  });
});

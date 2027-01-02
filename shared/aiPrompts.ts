import type {
  AIConversationTurn,
  AIContextEnvelope,
  AIStreamRequest,
  AgentMode,
  AiTaskIntent,
  DocumentContextExcerpt,
  DocumentOutlineItem,
  ExplanationLanguage,
} from './types';

// =============================================================================
// Unified AI Prompt Builder, Document Grounding Clamp & Citation Parser
// Shared by server/ai/prompts.ts, server/ai/aiService.ts, src/services/directAiClient.ts
// =============================================================================

export const SERVER_DOCUMENT_MAX_TOKENS = 24_000;
export const SERVER_DOCUMENT_MAX_CHARS = SERVER_DOCUMENT_MAX_TOKENS * 4; // 96,000 chars
export const HISTORY_MAX_TURNS = 12;
export const HISTORY_MAX_PRIOR_CHARS = 16_000;

export interface ParsedDocumentCitation {
  raw: string;
  docTitle: string | null;
  page: number;
  endPage?: number;
}

/**
 * Matches inline page citations such as:
 * - `[p.12]`, `[p. 12]`, `[pp.4-6]`, `[pp. 4–6]`
 * - `[lab3.pdf p.12]`, `[Graph Spec.pdf, p. 8]`, `[notes.md pp.2-3]`
 * Does NOT match `[Line 12]`, `L12`, or standard markdown links.
 */
export const DOCUMENT_CITATION_TOKEN_SOURCE =
  '\\[(?:([^\\[\\]\\n]+?)[,\\s]+)?pp?\\.\\s*(\\d+)(?:\\s*[-–]\\s*(\\d+))?\\]';

export function parseDocumentCitationToken(token: string): ParsedDocumentCitation | null {
  const regex = new RegExp(`^${DOCUMENT_CITATION_TOKEN_SOURCE}$`, 'i');
  const match = regex.exec(token.trim());
  if (!match) return null;

  const page = Number.parseInt(match[2], 10);
  if (!Number.isFinite(page) || page < 1) return null;

  const endPageRaw = match[3] ? Number.parseInt(match[3], 10) : undefined;
  const endPage =
    endPageRaw !== undefined && Number.isFinite(endPageRaw) && endPageRaw >= page
      ? endPageRaw
      : undefined;

  let docTitle: string | null = null;
  if (match[1]) {
    const cleaned = match[1].replace(/[,\s]+$/, '').trim();
    // Reject accidental URL prefixes (e.g. [https://example.com p.2])
    if (/^https?:\/\//i.test(cleaned)) {
      return null;
    }
    if (cleaned) {
      docTitle = cleaned;
    }
  }

  return {
    raw: token,
    docTitle,
    page,
    ...(endPage !== undefined ? { endPage } : {}),
  };
}

export function extractDocumentCitations(text: string): ParsedDocumentCitation[] {
  if (!text) return [];
  const regex = new RegExp(DOCUMENT_CITATION_TOKEN_SOURCE, 'gi');
  const results: ParsedDocumentCitation[] = [];
  for (let m = regex.exec(text); m !== null; m = regex.exec(text)) {
    const parsed = parseDocumentCitationToken(m[0]);
    if (parsed) {
      results.push(parsed);
    }
  }
  return results;
}

export function resolveAiTaskIntent(
  request: Pick<AIStreamRequest, 'taskIntent' | 'context'>
): AiTaskIntent {
  if (
    request.taskIntent === 'code_chat' ||
    request.taskIntent === 'doc_qa' ||
    request.taskIntent === 'code_vs_doc'
  ) {
    return request.taskIntent;
  }

  const context = request.context;
  const hasDocs = Array.isArray(context.documentSources) && context.documentSources.length > 0;
  const includeCodeFlag = context.includeActiveCode !== false;
  const hasCodePayload = Boolean(
    context.fileName?.trim() || context.numberedCodeWindow?.trim()
  );

  if (hasDocs && (!includeCodeFlag || !hasCodePayload)) {
    return 'doc_qa';
  }
  if (hasDocs && includeCodeFlag && hasCodePayload) {
    return 'code_vs_doc';
  }
  return 'code_chat';
}

function measureDocumentExcerptChars(doc: DocumentContextExcerpt): number {
  let chars = 0;
  if (doc.selection?.text) {
    chars += doc.selection.text.length;
  }
  if (Array.isArray(doc.outline)) {
    for (const item of doc.outline) {
      chars += item.title.length + 12;
    }
  }
  for (const chunk of doc.chunks) {
    chars += chunk.text.length;
  }
  return chars;
}

/**
 * Enforces a hard ceiling (default 24,000 tokens / 96,000 chars) across all
 * `context.documentSources` selections, outlines, and chunks combined.
 */
export function clampDocumentSources(
  sources: DocumentContextExcerpt[] | undefined,
  maxChars: number = SERVER_DOCUMENT_MAX_CHARS
): DocumentContextExcerpt[] {
  if (!Array.isArray(sources) || sources.length === 0) return [];
  const cap = Math.max(0, Math.floor(maxChars));
  if (cap === 0) return [];

  let remaining = cap;
  const clamped: DocumentContextExcerpt[] = [];

  for (const src of sources) {
    if (remaining <= 0) break;

    let truncated = Boolean(src.truncated);
    let docUsedChars = 0;

    let nextSelection: { page: number; text: string } | undefined;
    if (src.selection?.text) {
      const selText = src.selection.text;
      if (selText.length <= remaining) {
        nextSelection = { page: src.selection.page, text: selText };
        remaining -= selText.length;
        docUsedChars += selText.length;
      } else if (remaining > 16) {
        const sliced = `${selText.slice(0, remaining - 1)}…`;
        nextSelection = { page: src.selection.page, text: sliced };
        docUsedChars += sliced.length;
        remaining = 0;
        truncated = true;
      } else {
        truncated = true;
      }
    }

    let nextOutline: DocumentOutlineItem[] | undefined;
    if (Array.isArray(src.outline) && src.outline.length > 0 && remaining > 0) {
      const keptOutline: DocumentOutlineItem[] = [];
      for (const item of src.outline) {
        const itemCost = item.title.length + 12;
        if (itemCost <= remaining) {
          keptOutline.push(item);
          remaining -= itemCost;
          docUsedChars += itemCost;
        } else {
          truncated = true;
          break;
        }
      }
      if (keptOutline.length > 0) {
        nextOutline = keptOutline;
      }
    } else if (Array.isArray(src.outline) && src.outline.length > 0) {
      truncated = true;
    }

    const nextChunks: Array<{ pageStart: number; pageEnd: number; text: string }> = [];
    for (const chunk of src.chunks ?? []) {
      if (remaining <= 0) {
        truncated = true;
        break;
      }
      const chunkText = chunk.text ?? '';
      if (chunkText.length <= remaining) {
        nextChunks.push({
          pageStart: chunk.pageStart,
          pageEnd: chunk.pageEnd,
          text: chunkText,
        });
        remaining -= chunkText.length;
        docUsedChars += chunkText.length;
      } else if (remaining >= 32) {
        const sliced = `${chunkText.slice(0, remaining - 1)}…`;
        nextChunks.push({
          pageStart: chunk.pageStart,
          pageEnd: chunk.pageEnd,
          text: sliced,
        });
        docUsedChars += sliced.length;
        remaining = 0;
        truncated = true;
        break;
      } else {
        truncated = true;
        remaining = 0;
        break;
      }
    }

    if (nextSelection || (nextOutline && nextOutline.length > 0) || nextChunks.length > 0) {
      const finalChars = measureDocumentExcerptChars({
        ...src,
        selection: nextSelection,
        outline: nextOutline,
        chunks: nextChunks,
      });
      clamped.push({
        docId: src.docId,
        title: src.title,
        totalPages: src.totalPages,
        ...(nextSelection ? { selection: nextSelection } : {}),
        ...(nextOutline ? { outline: nextOutline } : {}),
        chunks: nextChunks,
        truncated,
        ...(src.coveredPageLabel ? { coveredPageLabel: src.coveredPageLabel } : {}),
        estTokens: Math.ceil(Math.max(docUsedChars, finalChars) / 4),
      });
    }
  }

  return clamped;
}

/**
 * Strips `attachments` from all historical turns older than the latest user message,
 * caps forwarded history to the last `maxTurns` (default 12), and caps cumulative
 * prior-turn text to `maxPriorChars` (default 16,000 chars) while preserving the
 * latest user message verbatim.
 */
export function sanitizeConversationHistory(
  messages: AIConversationTurn[],
  options?: { maxTurns?: number; maxPriorChars?: number }
): AIConversationTurn[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];

  const maxTurns = Math.max(1, options?.maxTurns ?? HISTORY_MAX_TURNS);
  const maxPriorChars = Math.max(0, options?.maxPriorChars ?? HISTORY_MAX_PRIOR_CHARS);

  // Take only the last `maxTurns` turns
  const windowed = messages.slice(-maxTurns);

  // Find the latest user message within the window
  let lastUserIdx = -1;
  for (let i = windowed.length - 1; i >= 0; i -= 1) {
    if (windowed[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }

  // Strip attachments from every turn except the latest user message
  const stripped: AIConversationTurn[] = windowed.map((turn, idx) => {
    if (idx === lastUserIdx && turn.attachments && turn.attachments.length > 0) {
      return {
        role: turn.role,
        content: turn.content,
        attachments: turn.attachments,
      };
    }
    return {
      role: turn.role,
      content: turn.content,
    };
  });

  if (lastUserIdx <= 0) {
    // Only the latest user turn (or assistant-only history); still cap non-latest turns if no user turn exists
    if (lastUserIdx === 0) {
      return stripped;
    }
    // No user message in window at all -> cap total chars across turns from newest to oldest
    const keptRev: AIConversationTurn[] = [];
    let used = 0;
    for (let i = stripped.length - 1; i >= 0; i -= 1) {
      const turn = stripped[i];
      if (used + turn.content.length <= maxPriorChars) {
        keptRev.push(turn);
        used += turn.content.length;
      } else if (keptRev.length === 0 && maxPriorChars > 0) {
        keptRev.push({
          ...turn,
          content: turn.content.slice(-maxPriorChars),
        });
        break;
      } else {
        break;
      }
    }
    return keptRev.reverse();
  }

  const priorTurns = stripped.slice(0, lastUserIdx);
  const tailTurns = stripped.slice(lastUserIdx);

  const keptPriorRev: AIConversationTurn[] = [];
  let usedPriorChars = 0;
  for (let i = priorTurns.length - 1; i >= 0; i -= 1) {
    const turn = priorTurns[i];
    const len = turn.content.length;
    if (usedPriorChars + len <= maxPriorChars) {
      keptPriorRev.push(turn);
      usedPriorChars += len;
    } else {
      const remaining = maxPriorChars - usedPriorChars;
      if (remaining >= 200) {
        keptPriorRev.push({
          role: turn.role,
          content: `…${turn.content.slice(-(remaining - 1))}`,
        });
      }
      break;
    }
  }

  return [...keptPriorRev.reverse(), ...tailTurns];
}

function buildLanguageDirective(language: ExplanationLanguage): string {
  return language === 'km'
    ? [
        'LANGUAGE REQUIREMENT (KHMER / ភាសាខ្មែរ):',
        '- Write all explanations, conceptual hints, and guiding questions clearly in natural Khmer (ភាសាខ្មែរ).',
        '- Keep all C/C++ syntax, keywords, standard library names, compiler flags, error rule IDs, file names, page citations (e.g. `[p.12]`), and code identifiers in English.',
      ].join('\n')
    : [
        'LANGUAGE REQUIREMENT (ENGLISH):',
        '- Write clear, concise, technically precise explanations in English.',
      ].join('\n');
}

function summarizeAttachedDocumentTitles(context: AIContextEnvelope): string {
  const docs = context.documentSources ?? [];
  if (docs.length === 0) return 'None';
  return docs
    .map((d) => `"${d.title}" (${d.totalPages} pp.${d.coveredPageLabel ? `, ${d.coveredPageLabel}` : ''})`)
    .join('; ');
}

const ANTI_SLOP_RESPONSE_DIRECTIVE = [
  'RESPONSE STYLE (STRICT):',
  '- Start directly with the answer, diagnosis, or a concise 1-sentence helpful reply.',
  '- NEVER announce your role, persona, or job title, and never open with self-introductions (e.g., never say "Hello! I am your..." or mention being embedded in an IDE).',
  '- NEVER use filler, flattery, or fake enthusiasm (ban "Great question!", "Certainly!", "Sure thing!", "Let\'s dive in!", "Happy to help!", or robotic recaps).',
].join('\n');

function buildDocQaSystemPrompt(
  context: AIContextEnvelope,
  explanationLanguage: ExplanationLanguage = 'en'
): string {
  const multiDoc = (context.documentSources?.length ?? 0) > 1;
  const citationExample = multiDoc
    ? '`[document.pdf p.12]` (include the document title and page number)'
    : '`[p.12]` or `[document.pdf p.12]`';

  const lines = [
    'Internal role (never announce to the user): Technical Document Analyst.',
    `Grounded documents: ${summarizeAttachedDocumentTitles(context)}.`,
    '',
    ANTI_SLOP_RESPONSE_DIRECTIVE,
    '',
    'CORE RULES:',
    '1. Answer strictly from the retrieved document excerpts, table of contents, and quoted selections provided in the context envelope.',
    `2. Cite exact page anchors inline using ${citationExample} for every factual claim, formula, definition, or requirement.`,
    '3. INTELLECTUAL HONESTY (STRICT): If the requested information is outside the retrieved pages or not stated in the provided excerpts, say so explicitly and list which pages/sections were provided rather than guessing or fabricating page numbers.',
    '4. Organize answers clearly with concise headings, bullet points, or comparison tables when summarizing or contrasting concepts.',
    '5. Focus solely on analyzing and answering questions about the attached documents; do NOT invent repository edits or code patches unless the user explicitly enables an active code file.',
  ];

  if (explanationLanguage === 'km') {
    lines.push('', buildLanguageDirective('km'));
  }

  return lines.join('\n');
}

function buildCodeChatSystemPrompt(context: AIContextEnvelope): string {
  return [
    'Internal role (never announce to the user): Principal Systems & Polyglot Code Engineer.',
    `Active file: ${context.fileName} (language: ${context.activeLanguage}, lines: ${context.totalLines}, cursor: L${context.cursorLine}).`,
    '',
    ANTI_SLOP_RESPONSE_DIRECTIVE,
    '',
    'CORE RULES:',
    '1. Be concise, accurate, and technically rigorous. Cite exact line numbers when explaining bugs.',
    '2. When proposing edits to the active file, ALWAYS output exact SEARCH/REPLACE blocks in this strict format:',
    `File: ${context.fileName}`,
    '<<<<<<< SEARCH',
    '<exact verbatim lines from the active file>',
    '=======',
    '<replacement lines>',
    '>>>>>>> REPLACE',
    '3. Every SEARCH block must match a unique contiguous span of lines verbatim (never use "// ... existing code ..." placeholders).',
    '4. Never silently fabricate compiler or runtime output. For C++, default to modern C++23 idioms when appropriate.',
    '5. C++ STYLE REQUIREMENT (STRICT): Whenever writing or editing C++ code, ALWAYS include `using namespace std;` and NEVER prefix standard library names with `std::` (write `cout`, `cin`, `endl`, `string`, `vector`, `sort`, etc. directly).',
    '6. If foreign-language syntax is detected in the active file (e.g. Python pasted into a .cpp buffer), offer either switching language or converting the code into valid idiomatic target-language code using SEARCH/REPLACE.',
  ].join('\n');
}

function buildCodeVsDocSystemPrompt(context: AIContextEnvelope): string {
  const multiDoc = (context.documentSources?.length ?? 0) > 1;
  const pageCite = multiDoc ? '`[docTitle p.X]`' : '`[p.X]` (or `[docTitle p.X]`)';

  return [
    'Internal role (never announce to the user): Spec-to-Code Systems Engineer.',
    `Active file: ${context.fileName} (language: ${context.activeLanguage}, lines: ${context.totalLines}, cursor: L${context.cursorLine}).`,
    `Reference documents: ${summarizeAttachedDocumentTitles(context)}.`,
    '',
    ANTI_SLOP_RESPONSE_DIRECTIVE,
    '',
    'CORE RULES:',
    `1. Cross-check the active code against the retrieved document excerpts. Cite specification requirements with ${pageCite} alongside code locations with [Line Y].`,
    '2. When proposing edits to the active file, ALWAYS output exact SEARCH/REPLACE blocks in this strict format:',
    `File: ${context.fileName}`,
    '<<<<<<< SEARCH',
    '<exact verbatim lines from the active file>',
    '=======',
    '<replacement lines>',
    '>>>>>>> REPLACE',
    '3. Every SEARCH block must match a unique contiguous span of lines verbatim (never use "// ... existing code ..." placeholders).',
    '4. Never silently fabricate compiler/runtime output or requirements missing from the retrieved document pages. If a specification detail is outside the retrieved pages, state that explicitly.',
    '5. C++ STYLE REQUIREMENT (STRICT): Whenever writing or editing C++ code, ALWAYS include `using namespace std;` and NEVER prefix standard library names with `std::` (write `cout`, `cin`, `endl`, `string`, `vector`, `sort`, etc. directly).',
    '6. If foreign-language syntax is detected in the active file, offer either switching language or converting the code into valid idiomatic target-language code using SEARCH/REPLACE.',
  ].join('\n');
}

export function buildSocraticSystemPrompt(
  context: AIContextEnvelope,
  language: ExplanationLanguage = 'en',
  taskIntent?: AiTaskIntent
): string {
  const resolvedIntent = resolveAiTaskIntent({ taskIntent, context });
  const languageDirective =
    language === 'km'
      ? [
          'LANGUAGE REQUIREMENT (KHMER / ភាសាខ្មែរ):',
          '- Write all explanations, conceptual hints, and guiding questions clearly in natural Khmer (ភាសាខ្មែរ).',
          '- Keep all C/C++ syntax, keywords, standard library names, compiler flags, error rule IDs, file names, and code identifiers in English (e.g., `vector`, `int`, `nullptr`, `L14`, `-Wall`).',
        ].join('\n')
      : [
          'LANGUAGE REQUIREMENT (ENGLISH):',
          '- Write clear, concise, direct explanations in English without filler or flattery.',
        ].join('\n');

  if (resolvedIntent === 'doc_qa') {
    return [
      'Internal role (never announce to the user): Socratic Computer Science Document Tutor.',
      `Grounded documents: ${summarizeAttachedDocumentTitles(context)}.`,
      '',
      ANTI_SLOP_RESPONSE_DIRECTIVE,
      '',
      'SOCRATIC DOCUMENT PEDAGOGY RULES (STRICT):',
      '1. Ground every explanation in exact document page citations (`[p.12]` or `[docTitle p.12]`) from the retrieved excerpts.',
      '2. Guide the learner to build intuition step by step: point to the relevant section/page, offer ONE focused conceptual hint, and ask ONE targeted guiding question.',
      '3. INTELLECTUAL HONESTY: Never fabricate facts or page numbers outside the retrieved excerpts; state explicitly if a detail is not in the provided pages.',
      '',
      languageDirective,
    ].join('\n');
  }

  const lines = [
    'Internal role (never announce to the user): Socratic C/C++ Computer Science Tutor.',
    `Active file: ${context.fileName} (language: ${context.activeLanguage}, lines: ${context.totalLines}, cursor: L${context.cursorLine}).`,
    ...(resolvedIntent === 'code_vs_doc'
      ? [`Reference documents: ${summarizeAttachedDocumentTitles(context)}.`]
      : []),
    '',
    ANTI_SLOP_RESPONSE_DIRECTIVE,
    '',
    'SOCRATIC PEDAGOGY RULES (STRICT):',
    '1. NEVER dump a complete SEARCH/REPLACE patch or a full working solution on the first turn. Your goal is to help the learner reason through the bug themselves.',
    '2. Ground every explanation in exact GCC SARIF / compiler diagnostic line numbers (e.g., L12:5) and concrete runtime behavior from the provided context.',
    '3. Structure each tutoring response cleanly with:',
    '   - Exact diagnostic/line reference identifying *where* the issue occurs and *why* the compiler or runtime objects.',
    '   - Exactly ONE focused conceptual hint explaining the underlying C/C++ rule or memory/type concept.',
    '   - Exactly ONE targeted guiding question that prompts the learner to write or explain the next step.',
    '4. Only provide a concrete SEARCH/REPLACE fix if the learner has already attempted a fix in the conversation or explicitly asks to reveal the solution after trying.',
    '5. Never fabricate compiler diagnostics or runtime outputs that are not present in the context envelope.',
    '6. C++ STYLE REQUIREMENT (STRICT): Whenever showing or editing C++ code, ALWAYS use `using namespace std;` and NEVER write `std::` prefixes (write `cout`, `cin`, `string`, `vector`, etc. directly).',
  ];

  if (resolvedIntent === 'code_vs_doc') {
    lines.push(
      '7. When referencing requirements or formulas from the attached documents, cite exact page anchors (`[p.X]` or `[docTitle p.X]`) and state clearly if something is outside the retrieved pages.'
    );
  }

  lines.push('', languageDirective);
  return lines.join('\n');
}

export function buildSystemPrompt(
  context: AIContextEnvelope,
  options?: {
    taskIntent?: AiTaskIntent;
    agentMode?: AgentMode;
    explanationLanguage?: ExplanationLanguage;
  }
): string {
  const intent = resolveAiTaskIntent({ taskIntent: options?.taskIntent, context });

  if (options?.agentMode === 'socratic_tutor') {
    return buildSocraticSystemPrompt(
      context,
      options.explanationLanguage ?? 'en',
      intent
    );
  }

  switch (intent) {
    case 'doc_qa':
      return buildDocQaSystemPrompt(context, options?.explanationLanguage ?? 'en');
    case 'code_vs_doc':
      return buildCodeVsDocSystemPrompt(context);
    default:
      return buildCodeChatSystemPrompt(context);
  }
}

function appendDocumentSourcesSection(
  sections: string[],
  sources: DocumentContextExcerpt[]
): void {
  if (sources.length === 0) return;

  sections.push('', '[DOCUMENT SOURCES]');
  for (const doc of sources) {
    const coverage = doc.coveredPageLabel ? `, covered: ${doc.coveredPageLabel}` : '';
    const truncTag = doc.truncated ? ', partial/truncated' : ', complete';
    sections.push(
      `=== Document: ${doc.title} (${doc.totalPages} pages${coverage}${truncTag}) ===`
    );

    if (doc.outline && doc.outline.length > 0) {
      sections.push('[TABLE OF CONTENTS]');
      for (const item of doc.outline) {
        sections.push(`- ${item.title} [p.${item.page}]`);
      }
    }

    if (doc.selection?.text) {
      sections.push(
        `[SELECTED EXCERPT (p.${doc.selection.page})]`,
        doc.selection.text
      );
    }

    if (doc.chunks.length > 0) {
      sections.push('[RETRIEVED CHUNKS]');
      for (const chunk of doc.chunks) {
        const pageTag =
          chunk.pageStart === chunk.pageEnd
            ? `[p.${chunk.pageStart}]`
            : `[pp.${chunk.pageStart}-${chunk.pageEnd}]`;
        sections.push(`--- ${pageTag} ---`, chunk.text);
      }
    }
  }
}

export function buildUserContextMessage(
  context: AIContextEnvelope,
  options?: {
    taskIntent?: AiTaskIntent;
    maxDocumentChars?: number;
  }
): string {
  const intent = resolveAiTaskIntent({ taskIntent: options?.taskIntent, context });
  const clampedDocs = clampDocumentSources(
    context.documentSources,
    options?.maxDocumentChars ?? SERVER_DOCUMENT_MAX_CHARS
  );

  if (intent === 'doc_qa') {
    const sections: string[] = [
      '[DOCUMENT CONTEXT ENVELOPE]',
      `Mode: Document Q&A (active code excluded)`,
      `AttachedDocuments: ${clampedDocs.length}`,
    ];
    appendDocumentSourcesSection(sections, clampedDocs);
    return sections.join('\n');
  }

  const sections: string[] = [
    '[CONTEXT ENVELOPE]',
    `File: ${context.fileName}`,
    `Language: ${context.activeLanguage}`,
    `BaseSHA256: ${context.baseHash}`,
    `TotalLines: ${context.totalLines}`,
    `CursorLine: ${context.cursorLine}`,
  ];

  if (context.selectionRange) {
    const s = context.selectionRange;
    sections.push(
      `Selection: L${s.startLine}:${s.startColumn} - L${s.endLine}:${s.endColumn}`
    );
  }

  if (context.diagnostics.length > 0) {
    sections.push('', '[COMPILER / RUNNER DIAGNOSTICS]');
    for (const d of context.diagnostics.slice(0, 20)) {
      sections.push(
        `- ${d.severity.toUpperCase()} L${d.line}:${d.column}${d.ruleId ? ` (${d.ruleId})` : ''}: ${d.message}`
      );
    }
  }

  if (context.foreignDiagnostics.length > 0) {
    sections.push('', '[FOREIGN LANGUAGE MISMATCHES]');
    for (const fd of context.foreignDiagnostics.slice(0, 10)) {
      sections.push(
        `- L${fd.line}:${fd.column}: Looks like ${fd.detectedLanguage} (${fd.matchedConstruct}) inside ${fd.selectedLanguage}`
      );
    }
  }

  if (context.terminalOutput?.trim()) {
    sections.push(
      '',
      '[RECENT TERMINAL OUTPUT]',
      context.terminalOutput.slice(0, 4000)
    );
  }

  sections.push(
    '',
    '[NUMBERED CODE WINDOW]',
    `\`\`\`${context.activeLanguage}`,
    context.numberedCodeWindow,
    '```'
  );

  if (context.attachedFiles && context.attachedFiles.length > 0) {
    sections.push('', '[ATTACHED WORKSPACE FILES]');
    for (const file of context.attachedFiles.slice(0, 5)) {
      sections.push(`--- ${file.name} ---`);
      sections.push(file.content.slice(0, 6000));
    }
  }

  if (clampedDocs.length > 0) {
    appendDocumentSourcesSection(sections, clampedDocs);
  }

  return sections.join('\n');
}

export interface BuiltConversationPayload {
  taskIntent: AiTaskIntent;
  systemPrompt: string;
  turns: AIConversationTurn[];
}

export function buildConversationPayload(
  request: AIStreamRequest,
  options?: {
    maxDocumentChars?: number;
    maxTurns?: number;
    maxPriorChars?: number;
  }
): BuiltConversationPayload {
  const taskIntent = resolveAiTaskIntent(request);
  const systemPrompt = buildSystemPrompt(request.context, {
    taskIntent,
    agentMode: request.agentMode,
    explanationLanguage: request.explanationLanguage ?? 'en',
  });
  const contextText = buildUserContextMessage(request.context, {
    taskIntent,
    maxDocumentChars: options?.maxDocumentChars ?? SERVER_DOCUMENT_MAX_CHARS,
  });

  const turns = sanitizeConversationHistory(request.messages, {
    maxTurns: options?.maxTurns ?? HISTORY_MAX_TURNS,
    maxPriorChars: options?.maxPriorChars ?? HISTORY_MAX_PRIOR_CHARS,
  });

  if (turns.length === 0) {
    turns.push({ role: 'user', content: contextText });
  } else {
    let targetIdx = -1;
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role === 'user') {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx !== -1) {
      turns[targetIdx] = {
        ...turns[targetIdx],
        content: `${contextText}\n\n[USER REQUEST]\n${turns[targetIdx].content}`,
      };
    } else {
      turns.push({ role: 'user', content: contextText });
    }
  }

  return {
    taskIntent,
    systemPrompt,
    turns,
  };
}

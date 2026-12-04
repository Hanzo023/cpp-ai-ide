import type {
  AIContextEnvelope,
  InlinePredictRequest,
  WatchdogRequest,
} from '../../shared/types';

export function buildSystemPrompt(context: AIContextEnvelope): string {
  return [
    'You are the Principal Systems & Polyglot Code Engineer embedded inside C++ AI Studio.',
    `Active file: ${context.fileName} (language: ${context.activeLanguage}, lines: ${context.totalLines}, cursor: L${context.cursorLine}).`,
    '',
    'CORE RULES:',
    '1. Be concise, accurate, and technically rigorous. Cite exact line numbers when explaining bugs.',
    '2. When proposing edits to the active file, ALWAYS output exact SEARCH/REPLACE blocks in this strict format:',
    'File: ' + context.fileName,
    '<<<<<<< SEARCH',
    '<exact verbatim lines from the active file>',
    '=======',
    '<replacement lines>',
    '>>>>>>> REPLACE',
    '3. Every SEARCH block must match a unique contiguous span of lines verbatim (never use "// ... existing code ..." placeholders).',
    '4. Never silently fabricate compiler or runtime output. For C++, default to modern C++23 idioms when appropriate.',
    '5. If foreign-language syntax is detected in the active file (e.g. Python pasted into a .cpp buffer), offer either switching language or converting the code into valid idiomatic target-language code using SEARCH/REPLACE.',
  ].join('\n');
}

export function buildUserContextMessage(context: AIContextEnvelope): string {
  const sections: string[] = [
    `[CONTEXT ENVELOPE]`,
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

  if (context.terminalOutput && context.terminalOutput.trim()) {
    sections.push(
      '',
      '[RECENT TERMINAL OUTPUT]',
      context.terminalOutput.slice(0, 4000)
    );
  }

  sections.push(
    '',
    '[NUMBERED CODE WINDOW]',
    '```' + context.activeLanguage,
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

  return sections.join('\n');
}

export function buildWatchdogPrompt(request: WatchdogRequest): {
  system: string;
  user: string;
} {
  const numbered = request.code
    .split(/\r?\n/)
    .slice(0, 300)
    .map((line, idx) => `${idx + 1} | ${line}`)
    .join('\n');

  const diagSummary =
    request.diagnostics.length > 0
      ? request.diagnostics
          .slice(0, 10)
          .map((d) => `L${d.line}:${d.column} [${d.severity}] ${d.message}`)
          .join('\n')
      : 'None';

  const system = [
    'You are an ultra-fast background code quality watchdog for an IDE.',
    'Identify ONLY high-signal runtime/logic/safety bugs (undefined behavior, memory leaks, out-of-bounds, uninitialized reads, infinite loops, SQL mistakes, off-by-one errors).',
    `CRITICAL: The developer cursor is currently on line ${request.cursorLine}. Do NOT flag unfinished syntax or incomplete typing on line ${request.cursorLine} itself.`,
    'Respond with ONLY raw JSON matching:',
    '{"status":"clean"}',
    'OR',
    '{"status":"alert","alert":{"line":number,"severity":"warning"|"info"|"error","title":string,"explanation":string,"search":string,"replace":string}}',
    'Omit "search" and "replace" unless you provide an exact verbatim single-location fix from the code.',
  ].join('\n');

  const user = [
    `File: ${request.fileName} (${request.language}), cursorLine: ${request.cursorLine}`,
    `Diagnostics:\n${diagSummary}`,
    `Code:\n${numbered}`,
  ].join('\n\n');

  return { system, user };
}

const INLINE_PREFIX_MAX_CHARS = 3500;
const INLINE_SUFFIX_MAX_CHARS = 1500;

export function buildInlinePredictPrompt(request: InlinePredictRequest): {
  system: string;
  user: string;
} {
  const boundedPrefix =
    request.prefix.length > INLINE_PREFIX_MAX_CHARS
      ? request.prefix.slice(-INLINE_PREFIX_MAX_CHARS)
      : request.prefix;
  const boundedSuffix =
    request.suffix.length > INLINE_SUFFIX_MAX_CHARS
      ? request.suffix.slice(0, INLINE_SUFFIX_MAX_CHARS)
      : request.suffix;

  const includes = (request.includes ?? []).filter(Boolean).slice(0, 30);
  const localSymbols = (request.localSymbols ?? []).filter(Boolean).slice(0, 60);
  const diagnostics = (request.diagnostics ?? []).slice(0, 10);

  const system = [
    `You are an ultra-low-latency inline code completion engine (Fill-In-the-Middle) for ${request.language}.`,
    'Return ONLY the exact raw code text to insert at <CURSOR>.',
    'STRICT RULES:',
    '1. Output ONLY raw code — NO markdown code fences (```), NO explanations, NO prose, NO XML/FIM tags.',
    '2. Do NOT repeat the trailing characters of <PREFIX> or the leading characters of <SUFFIX>.',
    '3. Support both single-line continuations and idiomatic multi-line block completions matching the surrounding indentation.',
    '4. Comment-to-code: if <PREFIX> ends with or immediately follows a comment describing an algorithm or task (e.g., "// binary search"), emit the clean, idiomatic implementation aligned with the active includes and local symbols.',
    '5. Respect active #include headers, declared local symbols/types, and compiler diagnostics so the generated code compiles cleanly.',
    '6. If no meaningful completion is appropriate, output an empty string.',
  ].join('\n');

  const metadataLines = [
    `File: ${request.fileName}`,
    `Language: ${request.language}`,
    `Cursor: L${request.cursorLine}:C${request.cursorColumn}`,
  ];

  if (includes.length > 0) {
    metadataLines.push(`Active Includes: ${includes.join(', ')}`);
  }
  if (localSymbols.length > 0) {
    metadataLines.push(`Local Symbols: ${localSymbols.join(', ')}`);
  }
  if (diagnostics.length > 0) {
    const diagText = diagnostics
      .map((d) => `L${d.line}:${d.column} [${d.severity}] ${d.message}`)
      .join(' | ');
    metadataLines.push(`Diagnostics: ${diagText}`);
  }

  const user = [
    metadataLines.join('\n'),
    `<PREFIX>\n${boundedPrefix}</PREFIX>`,
    '<CURSOR>',
    `<SUFFIX>\n${boundedSuffix}</SUFFIX>`,
  ].join('\n\n');

  return { system, user };
}

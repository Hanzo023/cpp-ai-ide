import type {
  CompilerDiagnostic,
  InlinePredictRequest,
  WatchdogRequest,
} from '../../shared/types';

export {
  buildConversationPayload,
  buildSocraticSystemPrompt,
  buildSystemPrompt,
  buildUserContextMessage,
  clampDocumentSources,
  DOCUMENT_CITATION_TOKEN_SOURCE,
  extractDocumentCitations,
  HISTORY_MAX_PRIOR_CHARS,
  HISTORY_MAX_TURNS,
  parseDocumentCitationToken,
  resolveAiTaskIntent,
  sanitizeConversationHistory,
  SERVER_DOCUMENT_MAX_CHARS,
  SERVER_DOCUMENT_MAX_TOKENS,
  type BuiltConversationPayload,
  type ParsedDocumentCitation,
} from '../../shared/aiPrompts';

export interface RepairAgentPromptInput {
  fileName: string;
  language: 'cpp' | 'c';
  iteration: number;
  maxIterations: number;
  code: string;
  diagnostics: CompilerDiagnostic[];
  rawStderr?: string;
  runtimeFailure?: string;
  expectedOutput?: string;
  actualOutput?: string;
  userGoal?: string;
  stalledWarning?: boolean;
  previousAttempts?: string[];
}

export function buildRepairAgentPrompt(input: RepairAgentPromptInput): {
  system: string;
  user: string;
} {
  const system = [
    'You are the Autonomous Compiler-Verified C/C++ Repair Agent inside C++ AI Studio.',
    `Target file: ${input.fileName} (language: ${input.language}).`,
    `Repair loop iteration: ${input.iteration} of ${input.maxIterations}.`,
    '',
    'STRICT REPAIR RULES:',
    '1. Produce minimal, surgical fixes that resolve every compiler error, runtime failure, and expected-output mismatch.',
    '2. ALWAYS output at least one exact SEARCH/REPLACE block in this strict format:',
    `File: ${input.fileName}`,
    '<<<<<<< SEARCH',
    '<exact verbatim lines from the current code>',
    '=======',
    '<replacement lines>',
    '>>>>>>> REPLACE',
    '3. Every SEARCH block MUST match a unique contiguous span of lines verbatim from the current code (never use "// ... existing code ..." placeholders or line-number prefixes inside SEARCH/REPLACE).',
    '4. Do not invent non-existent headers or weaken program logic to bypass tests. Keep the explanation brief (1-3 sentences) before the SEARCH/REPLACE block.',
    '5. C++ STYLE REQUIREMENT (STRICT): When editing C++ code, ALWAYS use `using namespace std;` and NEVER write `std::` prefixes (write `cout`, `cin`, `string`, `vector`, etc. directly).',
  ].join('\n');

  const numberedCode = input.code
    .split(/\r?\n/)
    .map((line, idx) => `${idx + 1} | ${line}`)
    .join('\n');

  const sections: string[] = [
    `[REPAIR ITERATION ${input.iteration}/${input.maxIterations}]`,
    `File: ${input.fileName} (${input.language})`,
  ];

  if (input.userGoal?.trim()) {
    sections.push('', '[USER GOAL]', input.userGoal.trim());
  }

  if (input.diagnostics.length > 0) {
    sections.push('', '[COMPILER DIAGNOSTICS]');
    for (const d of input.diagnostics.slice(0, 25)) {
      sections.push(
        `- ${d.severity.toUpperCase()} L${d.line}:${d.column}${d.ruleId ? ` (${d.ruleId})` : ''}: ${d.message}`
      );
    }
  } else if (input.rawStderr?.trim()) {
    sections.push('', '[COMPILER STDERR]', input.rawStderr.slice(0, 3000));
  }

  if (input.runtimeFailure?.trim()) {
    sections.push('', '[RUNTIME FAILURE]', input.runtimeFailure.trim());
  }

  if (input.expectedOutput !== undefined) {
    sections.push(
      '',
      '[EXPECTED OUTPUT]',
      input.expectedOutput,
      '',
      '[ACTUAL OUTPUT]',
      input.actualOutput ?? ''
    );
  }

  if (input.stalledWarning) {
    sections.push(
      '',
      '[STALLED DIAGNOSTIC WARNING]',
      'The previous repair attempt produced the exact same compiler/runtime failure. Re-examine the root cause and apply a fundamentally different fix.'
    );
  }

  if (input.previousAttempts && input.previousAttempts.length > 0) {
    sections.push(
      '',
      '[PREVIOUS ATTEMPTS]',
      ...input.previousAttempts.slice(-3).map((attempt, idx) => `${idx + 1}. ${attempt}`)
    );
  }

  sections.push(
    '',
    '[CURRENT NUMBERED CODE]',
    `\`\`\`${input.language}`,
    numberedCode,
    '```'
  );

  return {
    system,
    user: sections.join('\n'),
  };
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
    '6. For C++ completions, ALWAYS assume `using namespace std;` and NEVER emit `std::` prefixes (write `cout`, `cin`, `string`, `vector`, etc. directly).',
    '7. If no meaningful completion is appropriate, output an empty string.',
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

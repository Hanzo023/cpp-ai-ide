import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { PSEUDOCODE_DIALECTS, STARTER_TEMPLATES } from '@shared/languages';
import type { AIStreamEvent, SupportedLanguageId } from '@shared/types';
import { SseParser, encodeSseEvent, parseSseResponse } from '@shared/sseParser';
import {
  applySearchReplacePatch,
  computeSha256,
  extractSearchReplaceBlocks,
} from '@shared/searchReplace';
import { detectForeignLanguageSyntax } from '@shared/foreignSyntaxDetector';
import { checkPseudocodeSyntax, runPseudocode } from '@shared/pseudocode/index';

// =============================================================================
// 1. SSE Parser (shared/sseParser.ts)
// =============================================================================

describe('SseParser & parseSseResponse', () => {
  it('handles LF and CRLF framing, split chunks, multi-line data, and comments', () => {
    const parser = new SseParser();

    // Split right across \r and \n boundary and across JSON lines
    expect(parser.feed(': keepalive ping\r\nevent: text\r')).toEqual([]);
    expect(parser.feed('\ndata: {"type":"text",')).toEqual([]);

    // \r\n\r completes the blank-line frame delimiter immediately; trailing \n on next chunk is consumed as part of CRLF
    expect(parser.feed('"delta":"hi"}\r\n\r')).toEqual([
      { event: 'text', data: '{"type":"text","delta":"hi"}' },
    ]);

    // Split single CRLF between multi-line data lines must NOT prematurely dispatch
    expect(parser.feed('\ndata: line1\r')).toEqual([]);
    const secondBatch = parser.feed('\ndata: line2\r\n\r\n');
    expect(secondBatch).toEqual([{ data: 'line1\nline2' }]);

    // Unterminated trailing event flushed on EOF
    expect(parser.feed('event: done\ndata: {"type":"done","model":"gemini-3.8-flash"}')).toEqual(
      []
    );
    expect(parser.flush()).toEqual([
      { event: 'done', data: '{"type":"done","model":"gemini-3.8-flash"}' },
    ]);
    expect(parser.flush()).toEqual([]);
  });

  it('round-trips encodeSseEvent through SseParser', () => {
    const events: AIStreamEvent[] = [
      { type: 'thought', delta: 'Checking includes...' },
      { type: 'text', delta: 'Line 1\nLine 2' },
      {
        type: 'done',
        model: 'gemini-3.8-flash',
        usage: { inputTokens: 10, outputTokens: 20 },
      },
    ];
    const wire = events.map(encodeSseEvent).join('');
    const parser = new SseParser();
    const frames = [...parser.feed(wire), ...parser.flush()];
    expect(frames).toHaveLength(3);
    expect(frames.map((f) => JSON.parse(f.data))).toEqual(events);
  });

  it('parseSseResponse streams valid events and surfaces malformed JSON as error events', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder();
        controller.enqueue(enc.encode(': keepalive\r\n\r\n'));
        controller.enqueue(enc.encode(encodeSseEvent({ type: 'text', delta: 'ok' })));
        controller.enqueue(enc.encode('data: {not-valid-json\r\n\r\n'));
        controller.enqueue(
          enc.encode(encodeSseEvent({ type: 'done', model: 'gemini-3.8-flash' }))
        );
        controller.close();
      },
    });

    const res = new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });

    const received: AIStreamEvent[] = [];
    for await (const ev of parseSseResponse(res)) {
      received.push(ev);
    }

    expect(received).toHaveLength(3);
    expect(received[0]).toEqual({ type: 'text', delta: 'ok' });
    expect(received[1].type).toBe('error');
    if (received[1].type === 'error') {
      expect(received[1].code).toBe('SSE_PARSE_ERROR');
      expect(received[1].message).toContain('Malformed SSE JSON');
    }
    expect(received[2]).toEqual({ type: 'done', model: 'gemini-3.8-flash' });
  });

  it('parseSseResponse emits error on non-2xx HTTP status and respects AbortSignal', async () => {
    const errRes = new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
      status: 429,
    });
    const errEvents: AIStreamEvent[] = [];
    for await (const ev of parseSseResponse(errRes)) {
      errEvents.push(ev);
    }
    expect(errEvents).toEqual([{ type: 'error', message: 'Rate limit exceeded', code: 'HTTP_429' }]);

    const controller = new AbortController();
    controller.abort();
    const okRes = new Response(encodeSseEvent({ type: 'text', delta: 'never' }), { status: 200 });
    const abortedEvents: AIStreamEvent[] = [];
    for await (const ev of parseSseResponse(okRes, controller.signal)) {
      abortedEvents.push(ev);
    }
    expect(abortedEvents).toEqual([]);
  });
});

// =============================================================================
// 2. Hash-Verified SEARCH/REPLACE (shared/searchReplace.ts)
// =============================================================================

describe('searchReplace & computeSha256', () => {
  it('computes RFC SHA-256 matching Node crypto for ASCII and UTF-8 (Web Crypto & pure-JS fallback)', async () => {
    for (const sample of ['', 'int main() {}\n', 'Café 🚀 — αβγ']) {
      const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
      expect(await computeSha256(sample)).toBe(expected);
    }

    vi.stubGlobal('crypto', undefined);
    try {
      for (const sample of ['', 'int main() {}\n', 'Café 🚀 — αβγ']) {
        const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
        expect(await computeSha256(sample)).toBe(expected);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('extracts SEARCH/REPLACE blocks with optional file headers and explanations', () => {
    const markdown = `
File: \`main.cpp\`
Fix missing semicolon on variable declaration:
\`\`\`cpp
<<<<<<< SEARCH
int x = 10
std::cout << x;
=======
int x = 10;
std::cout << x << std::endl;
>>>>>>> REPLACE
\`\`\`

### helper.h
Remove deprecated macro:
\`\`\`cpp
<<<<<<< SEARCH
#define OLD_FLAG 1
=======
>>>>>>> REPLACE
\`\`\`
`;
    const blocks = extractSearchReplaceBlocks(markdown);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({
      fileName: 'main.cpp',
      explanation: 'Fix missing semicolon on variable declaration:',
      search: 'int x = 10\nstd::cout << x;',
      replace: 'int x = 10;\nstd::cout << x << std::endl;',
    });
    expect(blocks[1]).toEqual({
      fileName: 'helper.h',
      explanation: 'Remove deprecated macro:',
      search: '#define OLD_FLAG 1',
      replace: '',
    });
  });

  it('applies unique match cleanly and reports accurate 1-based line numbers', async () => {
    const content = [
      '#include <iostream>',
      '',
      'int main() {',
      '    int x = 1',
      '    return 0;',
      '}',
      '',
    ].join('\n');
    const baseHash = await computeSha256(content);

    const res = await applySearchReplacePatch(content, {
      baseHash,
      searchBlock: '    int x = 1\n    return 0;',
      replaceBlock: '    int x = 1;\n    return x;',
    });

    expect(res.success).toBe(true);
    expect(res.startLine).toBe(4);
    expect(res.endLine).toBe(5);
    expect(res.updatedContent).toContain('    int x = 1;\n    return x;');
  });

  it('handles CRLF target content cleanly when searchBlock uses LF', async () => {
    const crlfContent = 'line1\r\nint x = 1\r\nreturn 0;\r\n';
    const baseHash = await computeSha256(crlfContent);

    const res = await applySearchReplacePatch(crlfContent, {
      baseHash,
      searchBlock: 'int x = 1\nreturn 0;',
      replaceBlock: 'int x = 1;\nreturn x;',
    });

    expect(res.success).toBe(true);
    expect(res.startLine).toBe(2);
    expect(res.endLine).toBe(3);
    expect(res.updatedContent).toBe('line1\r\nint x = 1;\r\nreturn x;\r\n');
  });

  it('rejects hash_mismatch, empty_search, not_found, and ambiguous_match', async () => {
    const content = 'int a = 1;\nint a = 1;\nreturn 0;\n';
    const hash = await computeSha256(content);

    const mismatch = await applySearchReplacePatch(content, {
      baseHash: '0'.repeat(64),
      searchBlock: 'return 0;',
      replaceBlock: 'return 1;',
    });
    expect(mismatch).toMatchObject({ success: false, reason: 'hash_mismatch' });

    const emptySearch = await applySearchReplacePatch(content, {
      baseHash: hash,
      searchBlock: '   ',
      replaceBlock: 'x',
    });
    expect(emptySearch).toMatchObject({ success: false, reason: 'empty_search' });

    const notFound = await applySearchReplacePatch(content, {
      baseHash: hash,
      searchBlock: 'int missing = 42;',
      replaceBlock: 'int missing = 0;',
    });
    expect(notFound).toMatchObject({ success: false, reason: 'not_found' });

    const ambiguous = await applySearchReplacePatch(content, {
      baseHash: hash,
      searchBlock: 'int a = 1;',
      replaceBlock: 'int a = 2;',
    });
    expect(ambiguous).toMatchObject({ success: false, reason: 'ambiguous_match' });
  });
});

// =============================================================================
// 3. Cross-Language Mismatch Detector (shared/foreignSyntaxDetector.ts)
// =============================================================================

describe('detectForeignLanguageSyntax', () => {
  it('never produces false positives on starter templates of active languages', () => {
    const langs: SupportedLanguageId[] = [
      'cpp',
      'c',
      'python',
      'javascript',
      'typescript',
      'sql',
      'html',
      'pseudocode',
      'java',
      'go',
      'rust',
    ];
    for (const lang of langs) {
      const code = STARTER_TEMPLATES[lang] ?? '';
      expect(detectForeignLanguageSyntax(code, lang)).toEqual([]);
    }
  });

  it('strips comments and literals of the active language before matching', () => {
    const cppWithStringsAndComments = `
#include <iostream>
#include <vector>
int main() {
    // def foo(): console.log("hi");
    /* SELECT * FROM users; <!DOCTYPE html> */
    std::cout << "def foo():\\nprint(1)" << std::endl;
    std::string raw = R"(from math import sqrt\nconsole.log(1))";
    std::vector<int> nums = {1, 2, 3};
    int x = 5;
    if (x < -1) {
        return 1;
    }
    return 0;
}
`;
    expect(detectForeignLanguageSyntax(cppWithStringsAndComments, 'cpp')).toEqual([]);

    const pythonWithStringsAndComments = `
# cout << "hello"; #include <iostream>
def greet():
    s = "std::cout << 1; console.log(2)"
    t = """SELECT * FROM students"""
    print(s, t)
`;
    expect(detectForeignLanguageSyntax(pythonWithStringsAndComments, 'python')).toEqual([]);
  });

  it('detects Python pasted into C++ with exact coordinates and Switch/Convert actions', () => {
    const pastedPython = `#include <iostream>
def calculate_sum(n):
    return n * 2
`;
    const diags = detectForeignLanguageSyntax(pastedPython, 'cpp');
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      category: 'foreign_syntax',
      line: 2,
      column: 1,
      selectedLanguage: 'cpp',
      detectedLanguage: 'python',
    });
    expect(diags[0].actions[0]).toEqual({
      type: 'switch_language',
      label: 'Switch to Python 3',
      targetLanguage: 'python',
    });
    expect(diags[0].actions[1]).toEqual({
      type: 'convert_with_ai',
      label: 'Convert with AI',
      sourceLanguage: 'python',
      targetLanguage: 'cpp',
    });
  });

  it('detects C++, JS, SQL, HTML, Pseudocode, Java, Go, and Rust mismatches accurately', () => {
    expect(detectForeignLanguageSyntax('#include <iostream>\nstd::cout << 1;', 'python')[0]?.detectedLanguage).toBe('cpp');
    expect(detectForeignLanguageSyntax('console.log(1);', 'cpp')[0]?.detectedLanguage).toBe('javascript');
    expect(detectForeignLanguageSyntax('SELECT id, name FROM users;', 'javascript')[0]?.detectedLanguage).toBe('sql');
    expect(detectForeignLanguageSyntax('<!DOCTYPE html>\n<html></html>', 'cpp')[0]?.detectedLanguage).toBe('html');
    expect(detectForeignLanguageSyntax('BEGIN\nDISPLAY "Hi"\nEND', 'cpp')[0]?.detectedLanguage).toBe('pseudocode');
    expect(detectForeignLanguageSyntax('public static void main(String[] args) {}', 'cpp')[0]?.detectedLanguage).toBe('java');
    expect(detectForeignLanguageSyntax('package main\nfunc main() {}', 'cpp')[0]?.detectedLanguage).toBe('go');
    expect(detectForeignLanguageSyntax('fn main() {\n    println!("hi");\n}', 'cpp')[0]?.detectedLanguage).toBe('rust');
  });
});

// =============================================================================
// 4. Omni-Dialect Pseudocode Engine (shared/pseudocode/)
// =============================================================================

describe('Omni-Dialect Pseudocode Engine', () => {
  it('validates and runs all 5 official dialect templates without syntax errors', () => {
    const stdins: Record<string, string> = {
      universal: 'Ada\n20\n',
      textbook: '12\n30\n',
      cambridge: '',
      french: '100\n',
      ib_ap: '75\n',
    };

    for (const d of PSEUDOCODE_DIALECTS) {
      const diags = checkPseudocodeSyntax(d.sampleCode, d.id);
      expect(diags, `Expected 0 diagnostics for dialect ${d.id}`).toEqual([]);

      const res = runPseudocode(d.sampleCode, { dialect: d.id, stdin: stdins[d.id] });
      expect(res.success, `Expected success for dialect ${d.id}: ${res.stderr}`).toBe(true);
      expect(res.exitCode).toBe(0);
      expect(res.steps?.length).toBeGreaterThan(0);
    }
  });

  it('handles zero-space quotes, case-insensitive {var} interpolation, and SET..TO / := / <- / =', () => {
    const code = `
START
    SET a TO 4
    b <- 6
    c := a + b
    d = c * 2
    Display"Hello"
    DISPLAY {A}
    DISPLAY "Sum={c}, Double={D}"
STOP
`;
    expect(checkPseudocodeSyntax(code)).toEqual([]);
    const res = runPseudocode(code);
    expect(res.success).toBe(true);
    expect(res.stdout.trim().split('\n')).toEqual(['Hello', '4', 'Sum=10, Double=20']);
  });

  it('executes IF/ELSE IF/ELSE, FOR..STEP, WHILE, REPEAT..UNTIL, 1D arrays, and MOD/DIV/AND/OR/NOT', () => {
    const code = `
DECLARE arr : ARRAY[1:4] OF INTEGER
DECLARE total : INTEGER
total <- 0

FOR i <- 1 TO 4 STEP 1
    arr[i] <- i * 10
NEXT i

FOR j <- 4 TO 1 STEP -1
    IF arr[j] MOD 20 = 0 AND NOT (j = 0) THEN
        total <- total + (arr[j] DIV 2)
    ELSE IF j = 3 THEN
        total <- total + 3
    ELSE
        total <- total + 1
    ENDIF
NEXT j

k <- 0
WHILE k < 2 DO
    k <- k + 1
ENDWHILE

REPEAT
    k <- k + 1
UNTIL k >= 4

OUTPUT "total=", total, " k=", k
`;
    expect(checkPseudocodeSyntax(code, 'cambridge')).toEqual([]);
    const res = runPseudocode(code, { dialect: 'cambridge' });
    expect(res.success).toBe(true);
    // j=4: arr[4]=40 -> 20; j=3: +3; j=2: arr[2]=20 -> 10; j=1: +1 => total=34, k=4
    expect(res.stdout.trim()).toBe('total=34 k=4');
  });

  it('supports French keywords (ALGORITHME, VARIABLES, DEBUT, POUR..PAS, TANT QUE, REPETER..JUSQU\'A)', () => {
    const code = `
ALGORITHME SommePairs
VARIABLES
    i, somme : Entier
DEBUT
    somme <- 0
    POUR i <- 2 A 6 PAS 2 FAIRE
        somme <- somme + i
    FIN POUR
    TANT QUE somme < 15 FAIRE
        somme <- somme + 1
    FIN TANT QUE
    REPETER
        somme <- somme + 5
    JUSQU'A somme >= 20
    AFFICHER "somme={somme}"
FIN
`;
    expect(checkPseudocodeSyntax(code, 'french')).toEqual([]);
    const res = runPseudocode(code, { dialect: 'french' });
    expect(res.success).toBe(true);
    expect(res.stdout.trim()).toBe('somme=20');
  });

  it('supports recursive FUNCTION, PROCEDURE, CALL, and emits callStack + changedVariables snapshots', () => {
    const code = `
FUNCTION Fact(n : INTEGER) RETURNS INTEGER
    IF n <= 1 THEN
        RETURN 1
    ENDIF
    RETURN n * Fact(n - 1)
ENDFUNCTION

PROCEDURE LogResult(label : STRING, val : INTEGER)
    DISPLAY "{label}: {val}"
ENDPROCEDURE

ans <- Fact(4)
CALL LogResult("4!", ans)
`;
    expect(checkPseudocodeSyntax(code)).toEqual([]);
    const res = runPseudocode(code);
    expect(res.success).toBe(true);
    expect(res.stdout.trim()).toBe('4!: 24');

    const steps = res.steps ?? [];
    expect(steps.length).toBeGreaterThan(5);
    // Confirm multi-frame callStack during recursion
    const maxCallDepth = Math.max(...steps.map((s) => s.callStack.length));
    expect(maxCallDepth).toBeGreaterThanOrEqual(4);
    expect(steps.some((s) => s.changedVariables.includes('ans'))).toBe(true);
    expect(steps[steps.length - 1].stdoutSoFar).toContain('4!: 24');
  });

  it('enforces maxSteps limit on infinite loops and reports syntax errors accurately', () => {
    const infinite = `
x <- 1
WHILE x > 0 DO
    x <- x + 1
ENDWHILE
`;
    const loopRes = runPseudocode(infinite, { maxSteps: 50 });
    expect(loopRes.success).toBe(false);
    expect(loopRes.timedOut).toBe(true);
    expect(loopRes.stderr).toContain('50');
    expect(loopRes.steps?.length).toBeGreaterThan(0);

    const unclosedQuote = checkPseudocodeSyntax('DISPLAY "Hello\nEND');
    expect(unclosedQuote.some((d) => d.ruleId === 'pseudocode/unclosed-string')).toBe(true);

    const unclosedIf = checkPseudocodeSyntax('IF x > 0 THEN\nDISPLAY "Positive"');
    expect(unclosedIf.some((d) => d.ruleId === 'pseudocode/unclosed-block')).toBe(true);

    const mismatched = checkPseudocodeSyntax('ENDIF');
    expect(mismatched.some((d) => d.ruleId === 'pseudocode/mismatched-block')).toBe(true);
  });
});

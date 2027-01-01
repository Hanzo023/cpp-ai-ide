import type { CompilerDiagnostic } from '../../shared/types';
import { sanitizeDiagnosticPath, sanitizeDiagnosticText } from './sarifParser';

// Strip ANSI escape codes in case sanitizer color output was enabled by the host.
const ANSI_ESCAPE_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;

// UBSan runtime error line:
//   main.cpp:12:15: runtime error: signed integer overflow: ...
//   /tmp/cpp-studio-run-xyz/src/util.cpp:8: runtime error: division by zero
//   C:\Users\...\main.cpp:14:9: runtime error: index 10 out of bounds ...
const UBSAN_LINE_RE =
  /^(.+?):(\d+):(?:(\d+):)?\s*runtime error:\s*(.+)$/i;

// UBSan summary fallback:
//   SUMMARY: UndefinedBehaviorSanitizer: undefined-behavior main.cpp:12:15 in
const UBSAN_SUMMARY_RE =
  /^SUMMARY:\s*UndefinedBehaviorSanitizer:\s*([^\s]+)\s+(.+?):(\d+)(?::(\d+))?(?:\s|$)/i;

// ASan error header:
//   ==12345==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x... at pc ...
//   ERROR: AddressSanitizer: SEGV on unknown address 0x000000000000 (...)
const ASAN_ERROR_RE =
  /^(?:==\d+==\s*)?ERROR:\s*AddressSanitizer:\s*(.+)$/i;

// ASan access detail line:
//   WRITE of size 4 at 0x602000000024 thread T0
const ASAN_ACCESS_RE =
  /^(READ|WRITE)\s+of\s+size\s+(\d+)\b/i;

// ASan stack frame line:
//   #0 0x55a1b2c3d4e4 in main /tmp/cpp-studio-run-xyz/main.cpp:9:12
//   #1 0x401233 in Foo::bar(int) C:\Users\dev\Temp\main.cpp:14:3
const ASAN_FRAME_PREFIX_RE = /^\s*#(\d+)\s+0x[0-9a-fA-F]+\b(.*)$/;

// Matches source file:line[:col] at the end of an ASan frame without falsely matching C++ `::`.
const SOURCE_LOC_RE =
  /(?:^|\s)((?:[a-zA-Z]:[\\/]|\/|\.\.?[\\/])?[^\s()]+?\.(?:cpp|cc|cxx|c|hpp|hh|hxx|h|inl|tpp)):(\d+)(?::(\d+))?(?:\s|$)/i;

// ASan summary fallback:
//   SUMMARY: AddressSanitizer: heap-buffer-overflow /tmp/.../main.cpp:9:12 in main
const ASAN_SUMMARY_RE =
  /^SUMMARY:\s*AddressSanitizer:\s*([^\s]+)\s+(.+?):(\d+)(?::(\d+))?(?:\s|$)/i;

interface ParsedFrameLoc {
  rawFile: string;
  fileName: string | undefined;
  line: number;
  column: number;
  isSystemPath: boolean;
}

function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, '');
}

function isSystemHeaderOrRuntimePath(rawPath: string): boolean {
  const norm = rawPath.replace(/\\/g, '/').toLowerCase();
  if (
    norm.startsWith('/usr/include/') ||
    norm.startsWith('/usr/lib/') ||
    norm.startsWith('/lib/') ||
    norm.includes('/include/c++/') ||
    norm.includes('libsanitizer') ||
    norm.includes('libasan') ||
    norm.includes('libubsan') ||
    /(?:^|\/)_studio_unbuffered_io\.(?:cpp|c)$/.test(norm)
  ) {
    return true;
  }
  return false;
}

function extractFrameLocation(frameTail: string, workDir?: string): ParsedFrameLoc | null {
  const match = SOURCE_LOC_RE.exec(frameTail);
  if (!match) return null;
  const [, rawFile, lineStr, colStr] = match;
  const line = Math.max(1, Number.parseInt(lineStr, 10) || 1);
  const column = Math.max(1, Number.parseInt(colStr ?? '1', 10) || 1);
  const fileName = sanitizeDiagnosticPath(rawFile, workDir) ?? rawFile;
  return {
    rawFile,
    fileName,
    line,
    column,
    isSystemPath: isSystemHeaderOrRuntimePath(rawFile),
  };
}

function deriveUbsanRuleId(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('signed integer overflow')) return 'ubsan/signed-integer-overflow';
  if (lower.includes('division by zero')) return 'ubsan/division-by-zero';
  if (lower.includes('out of bounds')) return 'ubsan/out-of-bounds';
  if (lower.includes('null pointer')) return 'ubsan/null-pointer';
  if (lower.includes('shift exponent') || lower.includes('left shift')) return 'ubsan/shift';
  if (lower.includes('misaligned')) return 'ubsan/alignment';
  if (lower.includes('load of value') && lower.includes('not a valid value')) return 'ubsan/bool-enum';
  if (lower.includes('execution reached the end of a value-returning function')) {
    return 'ubsan/missing-return';
  }
  return 'ubsan/runtime-error';
}

function extractAsanKindAndHeadline(rawDetail: string): { ruleId: string; headline: string } {
  const trimmed = rawDetail.trim();
  // Strip verbose register/address tails like "on address 0x... at pc ... bp ... sp ..."
  const cleaned = trimmed
    .replace(/\s+on address 0x[0-9a-fA-F]+\s+at pc\b.*$/i, '')
    .replace(/\s+on 0x[0-9a-fA-F]+\s+in thread\b.*$/i, '')
    .replace(/\s+\(pc\s+0x[0-9a-fA-F]+.*$/i, '')
    .replace(/:$/, '')
    .trim();

  const slugSource = cleaned
    .toLowerCase()
    .replace(/^attempting\s+/, '')
    .replace(/^segv\b.*$/, 'segv')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const ruleId = slugSource ? `asan/${slugSource.slice(0, 48)}` : 'asan/error';
  return {
    ruleId,
    headline: cleaned || trimmed,
  };
}

/**
 * Parses AddressSanitizer and UndefinedBehaviorSanitizer stderr output into structured
 * `CompilerDiagnostic` entries with exact file, line, column, severity, ruleId, and source
 * (`'asan'` | `'ubsan'`), stripping host temp paths.
 */
export function parseSanitizerDiagnostics(
  rawStderr: string,
  options: { workDir?: string; fallbackFile?: string } = {}
): CompilerDiagnostic[] {
  if (!rawStderr || !rawStderr.trim()) return [];

  const { workDir, fallbackFile } = options;
  const lines = stripAnsi(rawStderr).split(/\r?\n/);
  const diagnostics: CompilerDiagnostic[] = [];
  const ubsanLocations = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    // 1. UndefinedBehaviorSanitizer runtime error line
    const ubsanMatch = UBSAN_LINE_RE.exec(trimmed);
    if (ubsanMatch) {
      const [, rawFile, lineStr, colStr, rawMsg] = ubsanMatch;
      const fileName = sanitizeDiagnosticPath(rawFile, workDir) ?? fallbackFile;
      const line = Math.max(1, Number.parseInt(lineStr, 10) || 1);
      const column = Math.max(1, Number.parseInt(colStr ?? '1', 10) || 1);
      const cleanMsg = sanitizeDiagnosticText(rawMsg.trim(), workDir);
      ubsanLocations.add(`${fileName ?? ''}:${line}:${column}`);
      diagnostics.push({
        fileName,
        severity: 'error',
        message: `Undefined behavior: ${cleanMsg}`,
        line,
        column,
        ruleId: deriveUbsanRuleId(cleanMsg),
        source: 'ubsan',
      });
      continue;
    }

    // 2. AddressSanitizer ERROR block + stack trace frames
    const asanMatch = ASAN_ERROR_RE.exec(trimmed);
    if (asanMatch) {
      const { ruleId, headline } = extractAsanKindAndHeadline(
        sanitizeDiagnosticText(asanMatch[1], workDir)
      );
      let accessDetail: string | null = null;
      let firstUserFrame: ParsedFrameLoc | null = null;
      let firstAnyFrame: ParsedFrameLoc | null = null;
      let summaryLoc: ParsedFrameLoc | null = null;
      let inPrimaryStack = true;

      // Scan forward through the ASan report until the next ERROR block or SUMMARY line.
      let j = i + 1;
      for (; j < lines.length; j++) {
        const nextTrimmed = lines[j].trim();
        if (ASAN_ERROR_RE.test(nextTrimmed) || UBSAN_LINE_RE.test(nextTrimmed)) {
          j -= 1;
          break;
        }

        if (
          /^(?:freed|previously allocated|allocated)\s+by\s+thread\b/i.test(nextTrimmed) ||
          /^Thread\s+T\d+\s+created\s+by\b/i.test(nextTrimmed)
        ) {
          inPrimaryStack = false;
          continue;
        }

        if (!accessDetail && inPrimaryStack) {
          const accessMatch = ASAN_ACCESS_RE.exec(nextTrimmed);
          if (accessMatch) {
            accessDetail = `${accessMatch[1].toUpperCase()} of size ${accessMatch[2]}`;
            continue;
          }
        }

        const framePrefix = ASAN_FRAME_PREFIX_RE.exec(lines[j]);
        if (framePrefix) {
          const frameIdx = Number.parseInt(framePrefix[1], 10);
          if (frameIdx === 0 && firstAnyFrame) {
            inPrimaryStack = false;
          }
          if (inPrimaryStack) {
            const loc = extractFrameLocation(framePrefix[2], workDir);
            if (loc) {
              if (!firstAnyFrame) firstAnyFrame = loc;
              if (!loc.isSystemPath && !firstUserFrame) {
                firstUserFrame = loc;
              }
            }
          }
          continue;
        }

        const summaryMatch = ASAN_SUMMARY_RE.exec(nextTrimmed);
        if (summaryMatch) {
          const [, , rawFile, lineStr, colStr] = summaryMatch;
          summaryLoc = {
            rawFile,
            fileName: sanitizeDiagnosticPath(rawFile, workDir) ?? rawFile,
            line: Math.max(1, Number.parseInt(lineStr, 10) || 1),
            column: Math.max(1, Number.parseInt(colStr ?? '1', 10) || 1),
            isSystemPath: isSystemHeaderOrRuntimePath(rawFile),
          };
          break;
        }
      }

      i = j;
      const chosen = firstUserFrame ?? (summaryLoc && !summaryLoc.isSystemPath ? summaryLoc : null) ?? firstAnyFrame ?? summaryLoc;
      const message = accessDetail
        ? `AddressSanitizer: ${headline} (${accessDetail})`
        : `AddressSanitizer: ${headline}`;

      diagnostics.push({
        fileName: chosen?.fileName ?? fallbackFile,
        severity: 'error',
        message,
        line: chosen?.line ?? 1,
        column: chosen?.column ?? 1,
        ruleId,
        source: 'asan',
      });
      continue;
    }

    // 3. UBSan SUMMARY fallback when no explicit `runtime error:` line was emitted
    const ubsanSummary = UBSAN_SUMMARY_RE.exec(trimmed);
    if (ubsanSummary) {
      const [, kind, rawFile, lineStr, colStr] = ubsanSummary;
      const fileName = sanitizeDiagnosticPath(rawFile, workDir) ?? fallbackFile;
      const line = Math.max(1, Number.parseInt(lineStr, 10) || 1);
      const column = Math.max(1, Number.parseInt(colStr ?? '1', 10) || 1);
      const locKey = `${fileName ?? ''}:${line}:${column}`;
      if (!ubsanLocations.has(locKey)) {
        ubsanLocations.add(locKey);
        diagnostics.push({
          fileName,
          severity: 'error',
          message: `UndefinedBehaviorSanitizer: ${sanitizeDiagnosticText(kind, workDir)}`,
          line,
          column,
          ruleId: 'ubsan/summary',
          source: 'ubsan',
        });
      }
    }
  }

  // Deduplicate identical diagnostics preserving emission order
  const seen = new Set<string>();
  const deduped: CompilerDiagnostic[] = [];
  for (const diag of diagnostics) {
    const key = `${diag.fileName ?? ''}:${diag.line}:${diag.column}:${diag.source ?? ''}:${diag.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(diag);
    }
  }
  return deduped;
}

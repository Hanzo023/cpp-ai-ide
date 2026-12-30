import type {
  CompilerDiagnostic,
  DiagnosticFix,
  DiagnosticSeverity,
} from '../../shared/types';

interface SarifRegion {
  startLine?: number;
  startColumn?: number;
  endLine?: number;
  endColumn?: number;
  snippet?: { text?: string };
}

interface SarifArtifactLocation {
  uri?: string;
  uriBaseId?: string;
}

interface SarifLocation {
  physicalLocation?: {
    artifactLocation?: SarifArtifactLocation;
    region?: SarifRegion;
    contextRegion?: SarifRegion;
  };
}

interface SarifReplacement {
  deletedRegion?: SarifRegion;
  insertedContent?: { text?: string };
}

interface SarifFix {
  description?: { text?: string };
  artifactChanges?: Array<{
    artifactLocation?: SarifArtifactLocation;
    replacements?: SarifReplacement[];
  }>;
}

interface SarifResult {
  ruleId?: string;
  level?: string;
  kind?: string;
  message?: { text?: string };
  locations?: SarifLocation[];
  fixes?: SarifFix[];
}

interface SarifRun {
  tool?: unknown;
  invocations?: Array<Record<string, unknown>>;
  originalUriBaseIds?: Record<string, unknown>;
  artifacts?: Array<{
    location?: SarifArtifactLocation;
    [key: string]: unknown;
  }>;
  results?: SarifResult[];
  [key: string]: unknown;
}

interface SarifLog {
  $schema?: string;
  version?: string;
  runs?: SarifRun[];
  [key: string]: unknown;
}

interface SarifJsonSpan {
  start: number;
  end: number;
  parsed: SarifLog;
}

interface TextSpan {
  start: number;
  end: number;
}

interface SarifScanResult {
  validSpans: SarifJsonSpan[];
  malformedSpans: TextSpan[];
}

const SYNTHETIC_UNBUFFERED_HELPER_RE = /(?:^|\/)_studio_unbuffered_io\.(?:cpp|c)$/i;

const NON_SARIF_DIAG_LINE_RE =
  /^(?:ld(?:\.exe)?:\s*|(?:g\+\+|gcc)(?:\.exe)?:\s*(?:fatal error|error|warning):\s*|collect2(?:\.exe)?:\s*|.+?:\d+:(?:\d+:)?\s*(?:fatal error|error|warning|note):\s*)/i;

function isSyntheticUnbufferedHelperUri(uri?: string): boolean {
  if (!uri) return false;
  return SYNTHETIC_UNBUFFERED_HELPER_RE.test(normalizeSlashes(uri.trim()));
}

function isEmptySyntheticSarifLog(sarif: SarifLog): boolean {
  const runs = sarif.runs;
  if (!Array.isArray(runs) || runs.length === 0) return false;
  return runs.every((run) => {
    const hasResults = Array.isArray(run.results) && run.results.length > 0;
    if (hasResults) return false;
    const artifacts = Array.isArray(run.artifacts) ? run.artifacts : [];
    return (
      artifacts.length > 0 &&
      artifacts.every((artifact) => isSyntheticUnbufferedHelperUri(artifact.location?.uri))
    );
  });
}

function looksLikeSarifBlob(text: string): boolean {
  return (
    /"\$schema"\s*:\s*"[^"]*sarif/i.test(text) ||
    (/"version"\s*:\s*"2\.1\.0"/.test(text) && /"runs"\s*:/.test(text))
  );
}

function findNextNonSarifDiagnosticOffset(rawOutput: string, fromOffset: number): number {
  let lineStart = rawOutput.indexOf('\n', fromOffset);
  while (lineStart !== -1 && lineStart + 1 < rawOutput.length) {
    const nextStart = lineStart + 1;
    const lineEnd = rawOutput.indexOf('\n', nextStart);
    const line = (lineEnd === -1 ? rawOutput.slice(nextStart) : rawOutput.slice(nextStart, lineEnd)).trim();
    if (line && !line.startsWith('{') && !line.startsWith('"') && NON_SARIF_DIAG_LINE_RE.test(line)) {
      return nextStart;
    }
    lineStart = lineEnd;
  }
  return rawOutput.length;
}

function looksLikeRawSarifLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/"\$schema"\s*:\s*"[^"]*sarif/i.test(trimmed)) return true;
  if (/^\{.*"runs"\s*:\s*\[/.test(trimmed)) return true;
  if (/^"(?:\$schema|version|runs|tool|invocations|originalUriBaseIds|artifacts|results)"\s*:/.test(trimmed)) {
    return true;
  }
  return false;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, '/');
}

function stripUriPrefix(rawUri: string): string {
  let decoded = rawUri.trim();
  if (/^file:\/\//i.test(decoded)) {
    decoded = decoded.replace(/^file:\/{2,3}/i, '');
    // Handle Linux absolute paths converted from file:///tmp/... -> /tmp/...
    if (!/^[a-zA-Z]:/.test(decoded) && !decoded.startsWith('/')) {
      decoded = '/' + decoded;
    }
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // Keep raw string if URI decoding fails
    }
  }
  return normalizeSlashes(decoded);
}

/**
 * Strips host temp directory prefixes and file:// schemes from a diagnostic URI or file path.
 */
export function sanitizeDiagnosticPath(rawPath?: string, workDir?: string): string | undefined {
  if (!rawPath) return undefined;
  let normalized = stripUriPrefix(rawPath);
  if (!normalized) return undefined;

  if (workDir) {
    const cleanWorkDir = normalizeSlashes(workDir).replace(/\/+$/, '');
    if (cleanWorkDir) {
      const lowerNorm = normalized.toLowerCase();
      const lowerWork = cleanWorkDir.toLowerCase();
      if (lowerNorm.startsWith(lowerWork + '/')) {
        normalized = normalized.slice(cleanWorkDir.length + 1);
      } else if (lowerNorm === lowerWork) {
        normalized = '';
      }
    }
  }

  // Strip common ephemeral temp directory paths even when workDir is not explicitly provided.
  normalized = normalized
    .replace(/^[a-zA-Z]:\/Users\/[^/]+\/AppData\/Local\/Temp\/(?:cpp-studio-[^/]+\/)?/i, '')
    .replace(/^\/tmp\/(?:cpp-studio-[^/]+\/)?/i, '')
    .replace(/^\/var\/folders\/[^/]+\/[^/]+\/T\/(?:cpp-studio-[^/]+\/)?/i, '');

  // Shorten host MinGW / GCC system header paths so host usernames never leak.
  const mingwIncludeMatch = normalized.match(/\/include\/(c\+\+\/[^/]+\/.+|[^/]+\.h.*)$/i);
  if (mingwIncludeMatch && (/mingw/i.test(normalized) || /^[a-zA-Z]:\/Users\//i.test(normalized))) {
    return mingwIncludeMatch[1];
  }

  // Strip any remaining drive-rooted Windows user path prefix.
  if (/^[a-zA-Z]:\/Users\/[^/]+\//i.test(normalized)) {
    const parts = normalized.split('/');
    return parts[parts.length - 1] || normalized;
  }

  return normalized.replace(/^\/+/, '') || undefined;
}

/**
 * Strips workDir and host temp/toolchain paths from arbitrary stderr or diagnostic text.
 */
export function sanitizeDiagnosticText(text: string, workDir?: string): string {
  if (!text) return '';
  let out = text;

  if (workDir) {
    const norm = normalizeSlashes(workDir).replace(/\/+$/, '');
    const win = norm.replace(/\//g, '\\');
    const jsonEscapedWin = win.replace(/\\/g, '\\\\');
    const variants = [
      `file:///${norm}/`,
      `file://${norm}/`,
      `file://${win}\\`,
      `${norm}/`,
      `${win}\\`,
      `${jsonEscapedWin}\\\\`,
      norm,
      win,
      jsonEscapedWin,
    ].filter(Boolean);

    for (const variant of variants) {
      const re = new RegExp(escapeRegExp(variant), 'gi');
      out = out.replace(re, '');
    }
  }

  // Redact host temp dir paths, compiler binary prefixes, and temporary object file names.
  out = out
    .replace(
      /[a-zA-Z]:(?:\\|\/)Users(?:\\|\/)[^\\/\s"']+(?:\\|\/)AppData(?:\\|\/)Local(?:\\|\/)Temp(?:\\|\/)(?:cpp-studio-[^\\/\s"']+(?:\\|\/))?/gi,
      ''
    )
    .replace(/\/tmp\/(?:cpp-studio-[^/\s"']+\/)?/gi, '')
    .replace(/[a-zA-Z]:(?:\\|\/)[^\s:]*mingw[^:\s]*(?:\\|\/)bin(?:\\|\/)ld\.exe:\s*/gi, 'ld: ')
    .replace(/[a-zA-Z]:(?:\\|\/)[^\s:]*mingw[^:\s]*(?:\\|\/)bin(?:\\|\/)([^\s:]+):/gi, '$1:')
    .replace(/cc[a-zA-Z0-9]{6}\.o:/g, '');

  return out;
}

const NESTED_SARIF_START_RE = /\{\s*"(?:\$schema|version|runs)"/;

function findFirstNonWhitespaceChar(text: string, fromOffset: number): string | undefined {
  for (let i = fromOffset; i < text.length; i++) {
    const ch = text[i];
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
      return ch;
    }
  }
  return undefined;
}

function scanSarifJsonSpans(rawOutput: string): SarifScanResult {
  const validSpans: SarifJsonSpan[] = [];
  const malformedSpans: TextSpan[] = [];
  let searchFrom = 0;

  while (searchFrom < rawOutput.length) {
    const start = rawOutput.indexOf('{', searchFrom);
    if (start === -1) break;

    // Valid SARIF JSON objects always open with a quoted key; skip non-JSON braces in O(1).
    if (findFirstNonWhitespaceChar(rawOutput, start + 1) !== '"') {
      searchFrom = start + 1;
      continue;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let i = start; i < rawOutput.length; i++) {
      const ch = rawOutput[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }

    if (end === -1) {
      // Handle truncated/unclosed SARIF JSON blobs without swallowing trailing linker lines.
      const remainder = rawOutput.slice(start);
      if (looksLikeSarifBlob(remainder)) {
        const stopAt = findNextNonSarifDiagnosticOffset(rawOutput, start);
        malformedSpans.push({ start, end: stopAt });
        searchFrom = stopAt;
        continue;
      }
      break;
    }

    const candidate = rawOutput.slice(start, end);
    let parsedValidJson = false;
    try {
      const parsed = JSON.parse(candidate) as SarifLog;
      parsedValidJson = true;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.runs)) {
        validSpans.push({ start, end, parsed });
        searchFrom = end;
        continue;
      }
    } catch {
      if (looksLikeSarifBlob(candidate)) {
        malformedSpans.push({ start, end });
        searchFrom = end;
        continue;
      }
    }

    // Avoid O(n^2) rescanning: skip the entire balanced block unless a malformed non-JSON span
    // actually embeds a top-level SARIF key starter further inside.
    if (!parsedValidJson && (candidate.includes('"runs"') || /sarif/i.test(candidate))) {
      const nestedMatch = NESTED_SARIF_START_RE.exec(candidate.slice(1));
      if (nestedMatch) {
        searchFrom = start + 1 + nestedMatch.index;
        continue;
      }
    }
    searchFrom = end;
  }

  return { validSpans, malformedSpans };
}

function collectNonSarifText(rawOutput: string, scan: SarifScanResult): string {
  const excluded: TextSpan[] = [
    ...scan.validSpans.map((s) => ({ start: s.start, end: s.end })),
    ...scan.malformedSpans,
  ].sort((a, b) => a.start - b.start);

  if (excluded.length === 0) return rawOutput;

  const chunks: string[] = [];
  let cursor = 0;
  for (const span of excluded) {
    if (span.start > cursor) {
      chunks.push(rawOutput.slice(cursor, span.start));
    }
    cursor = Math.max(cursor, span.end);
  }
  if (cursor < rawOutput.length) {
    chunks.push(rawOutput.slice(cursor));
  }
  return chunks.join('\n');
}

/**
 * Strips valid and malformed SARIF JSON documents from raw stderr text so raw
 * `{"$schema": ...}` blobs can never leak into plain-text diagnostic fallbacks.
 */
export function stripSarifBlobs(rawOutput: string): string {
  if (!rawOutput) return '';
  const scan = scanSarifJsonSpans(rawOutput);
  return collectNonSarifText(rawOutput, scan)
    .split(/\r?\n/)
    .filter((line) => !looksLikeRawSarifLine(line))
    .join('\n')
    .trim();
}

/**
 * Strips `invocations[].arguments`, `originalUriBaseIds`, and host temp directory prefixes
 * from a parsed SARIF 2.1.0 log object before serialization or inspection.
 */
export function sanitizeSarifObject(sarif: SarifLog, workDir?: string): SarifLog {
  const cloned = JSON.parse(JSON.stringify(sarif)) as SarifLog;
  if (!Array.isArray(cloned.runs)) return cloned;

  for (const run of cloned.runs) {
    delete run.originalUriBaseIds;

    if (Array.isArray(run.invocations)) {
      run.invocations = run.invocations.map((inv) => {
        const sanitizedInv: Record<string, unknown> = { ...inv };
        delete sanitizedInv.arguments;
        delete sanitizedInv.commandLine;
        delete sanitizedInv.executableLocation;
        delete sanitizedInv.workingDirectory;
        return sanitizedInv;
      });
    }

    if (Array.isArray(run.artifacts)) {
      for (const artifact of run.artifacts) {
        if (artifact.location) {
          artifact.location.uri = sanitizeDiagnosticPath(artifact.location.uri, workDir);
          delete artifact.location.uriBaseId;
        }
      }
    }

    if (Array.isArray(run.results)) {
      for (const result of run.results) {
        if (result.message?.text) {
          result.message.text = sanitizeDiagnosticText(result.message.text, workDir);
        }
        if (Array.isArray(result.locations)) {
          for (const loc of result.locations) {
            const phys = loc.physicalLocation;
            if (phys?.artifactLocation) {
              phys.artifactLocation.uri = sanitizeDiagnosticPath(
                phys.artifactLocation.uri,
                workDir
              );
              delete phys.artifactLocation.uriBaseId;
            }
            if (phys?.contextRegion?.snippet?.text) {
              phys.contextRegion.snippet.text = sanitizeDiagnosticText(
                phys.contextRegion.snippet.text,
                workDir
              );
            }
            if (phys?.region?.snippet?.text) {
              phys.region.snippet.text = sanitizeDiagnosticText(
                phys.region.snippet.text,
                workDir
              );
            }
          }
        }
        if (Array.isArray(result.fixes)) {
          for (const fix of result.fixes) {
            if (Array.isArray(fix.artifactChanges)) {
              for (const change of fix.artifactChanges) {
                if (change.artifactLocation) {
                  change.artifactLocation.uri = sanitizeDiagnosticPath(
                    change.artifactLocation.uri,
                    workDir
                  );
                  delete change.artifactLocation.uriBaseId;
                }
              }
            }
          }
        }
      }
    }
  }

  return cloned;
}

/**
 * Sanitizes raw GCC/LD stderr output by removing SARIF invocation arguments,
 * originalUriBaseIds, and host temp directory prefixes.
 */
export function sanitizeCompilerStderr(rawOutput: string, workDir?: string): string {
  if (!rawOutput) return '';
  const scan = scanSarifJsonSpans(rawOutput);
  if (scan.validSpans.length === 0 && scan.malformedSpans.length === 0) {
    return sanitizeDiagnosticText(rawOutput, workDir).trim();
  }

  const events: Array<{ start: number; end: number; sarif?: SarifLog }> = [
    ...scan.validSpans.map((s) => ({ start: s.start, end: s.end, sarif: s.parsed })),
    ...scan.malformedSpans.map((s) => ({ start: s.start, end: s.end })),
  ].sort((a, b) => a.start - b.start);

  const parts: string[] = [];
  let cursor = 0;

  for (const event of events) {
    if (event.start > cursor) {
      const gap = sanitizeDiagnosticText(rawOutput.slice(cursor, event.start), workDir)
        .split(/\r?\n/)
        .filter((line) => !looksLikeRawSarifLine(line))
        .join('\n')
        .trim();
      if (gap) parts.push(gap);
    }

    if (event.sarif) {
      const sanitizedSarif = sanitizeSarifObject(event.sarif, workDir);
      // Omit empty synthetic _studio_unbuffered_io.{cpp,c} runs so they never mask real errors.
      if (!isEmptySyntheticSarifLog(sanitizedSarif)) {
        parts.push(JSON.stringify(sanitizedSarif, null, 2));
      }
    }

    cursor = Math.max(cursor, event.end);
  }

  if (cursor < rawOutput.length) {
    const tail = sanitizeDiagnosticText(rawOutput.slice(cursor), workDir)
      .split(/\r?\n/)
      .filter((line) => !looksLikeRawSarifLine(line))
      .join('\n')
      .trim();
    if (tail) parts.push(tail);
  }

  return parts.join('\n');
}

function mapSarifSeverity(level?: string, kind?: string, ruleId?: string): DiagnosticSeverity {
  switch (level) {
    case 'error':
      return 'error';
    case 'warning':
      return 'warning';
    case 'note':
      return 'info';
    case 'none':
      return 'hint';
    default:
      if (kind === 'informational') return 'info';
      if (ruleId && ruleId.startsWith('-W')) return 'warning';
      return 'error';
  }
}

function mapSarifFixes(
  fixes: SarifFix[] | undefined,
  fallbackLine: number,
  fallbackColumn: number
): DiagnosticFix[] | undefined {
  if (!Array.isArray(fixes) || fixes.length === 0) return undefined;
  const mapped: DiagnosticFix[] = [];

  for (const fix of fixes) {
    const title = fix.description?.text?.trim() || 'Apply suggested fix';
    for (const change of fix.artifactChanges ?? []) {
      for (const rep of change.replacements ?? []) {
        const reg = rep.deletedRegion;
        const startLine = Math.max(1, reg?.startLine ?? fallbackLine);
        const startColumn = Math.max(1, reg?.startColumn ?? fallbackColumn);
        const endLine = Math.max(startLine, reg?.endLine ?? startLine);
        const endColumn = Math.max(1, reg?.endColumn ?? startColumn);
        mapped.push({
          title,
          replacement: rep.insertedContent?.text ?? '',
          startLine,
          startColumn,
          endLine,
          endColumn,
        });
      }
    }
  }

  return mapped.length > 0 ? mapped : undefined;
}

function parsePlainAndLinkerDiagnostics(
  text: string,
  workDir?: string
): CompilerDiagnostic[] {
  if (!text.trim()) return [];
  const cleaned = sanitizeDiagnosticText(text, workDir);
  const lines = cleaned.split(/\r?\n/);
  const diagnostics: CompilerDiagnostic[] = [];
  const collect2NoiseLines: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || looksLikeRawSarifLine(line)) continue;

    // Standard GCC/Clang text line: file.cpp:12:5: error: message
    const gccMatch = line.match(
      /^(.+?):(\d+):(?:(\d+):)?\s*(fatal error|error|warning|note):\s*(.+)$/i
    );
    if (gccMatch) {
      const [, fileRaw, lineStr, colStr, levelRaw, msg] = gccMatch;
      if (fileRaw.toLowerCase().includes('collect2')) {
        collect2NoiseLines.push(msg);
        continue;
      }
      const lowerLevel = levelRaw.toLowerCase();
      const severity: DiagnosticSeverity = lowerLevel.includes('error')
        ? 'error'
        : lowerLevel === 'warning'
          ? 'warning'
          : 'info';
      diagnostics.push({
        fileName: sanitizeDiagnosticPath(fileRaw, workDir) ?? fileRaw,
        severity,
        message: msg.trim(),
        line: Math.max(1, Number.parseInt(lineStr, 10) || 1),
        column: Math.max(1, Number.parseInt(colStr ?? '1', 10) || 1),
        source: 'gcc',
      });
      continue;
    }

    // Linker line: ld: linkerr.cpp:(.text+0xe): undefined reference to `missingFunc()'
    const ldWithFile = line.match(
      /^(?:ld(?:\.exe)?:\s*)?([^:\s]+\.(?:cpp|cc|cxx|c|hpp|h)):\([^)]*\):\s*(.+)$/i
    );
    if (ldWithFile) {
      const [, fileRaw, msg] = ldWithFile;
      diagnostics.push({
        fileName: sanitizeDiagnosticPath(fileRaw, workDir) ?? fileRaw,
        severity: 'error',
        message: msg.trim(),
        line: 1,
        column: 1,
        ruleId: 'linker',
        source: 'gcc',
      });
      continue;
    }

    // Generic ld error: ld: cannot find -lfoo / undefined reference ...
    const genericLd = line.match(/^ld(?:\.exe)?:\s*(.+)$/i);
    if (genericLd) {
      const msg = genericLd[1].trim();
      if (/in function\s+`.*':$/i.test(msg)) continue;
      diagnostics.push({
        severity: 'error',
        message: msg,
        line: 1,
        column: 1,
        ruleId: 'linker',
        source: 'gcc',
      });
      continue;
    }

    // Driver fatal error without line number: g++: error: ...
    const driverErr = line.match(/^(?:g\+\+|gcc)(?:\.exe)?:\s*(fatal error|error|warning):\s*(.+)$/i);
    if (driverErr) {
      const [, levelRaw, msg] = driverErr;
      diagnostics.push({
        severity: levelRaw.toLowerCase() === 'warning' ? 'warning' : 'error',
        message: msg.trim(),
        line: 1,
        column: 1,
        source: 'gcc',
      });
    }
  }

  if (diagnostics.length === 0 && collect2NoiseLines.length > 0) {
    diagnostics.push({
      severity: 'error',
      message: collect2NoiseLines.join('; '),
      line: 1,
      column: 1,
      ruleId: 'linker',
      source: 'gcc',
    });
  }

  return diagnostics;
}

/**
 * Parses GCC 16.2 `-fdiagnostics-format=sarif-stderr` JSON output (plus any trailing `ld`
 * linker errors or plain-text fallback diagnostics) into `CompilerDiagnostic[]`.
 */
export function parseSarifOutput(rawOutput: string, workDir?: string): CompilerDiagnostic[] {
  if (!rawOutput || !rawOutput.trim()) return [];

  const diagnostics: CompilerDiagnostic[] = [];
  const scan = scanSarifJsonSpans(rawOutput);

  for (const span of scan.validSpans) {
    const sanitized = sanitizeSarifObject(span.parsed, workDir);
    if (isEmptySyntheticSarifLog(sanitized)) continue;

    for (const run of sanitized.runs ?? []) {
      const runIsSyntheticOnly =
        Array.isArray(run.artifacts) &&
        run.artifacts.length > 0 &&
        run.artifacts.every((artifact) => isSyntheticUnbufferedHelperUri(artifact.location?.uri));
      if (runIsSyntheticOnly) continue;

      for (const result of run.results ?? []) {
        const primaryLocation = result.locations?.[0]?.physicalLocation;
        const fileName = sanitizeDiagnosticPath(primaryLocation?.artifactLocation?.uri, workDir);
        if (isSyntheticUnbufferedHelperUri(fileName)) continue;

        const message = (result.message?.text ?? '').trim();
        if (!message) continue;

        const severity = mapSarifSeverity(result.level, result.kind, result.ruleId);
        const region = primaryLocation?.region;
        const line = Math.max(1, region?.startLine ?? 1);
        const column = Math.max(1, region?.startColumn ?? 1);
        const endLine = region?.endLine ? Math.max(line, region.endLine) : undefined;
        const endColumn = region?.endColumn ? Math.max(1, region.endColumn) : undefined;
        const codeSnippet = primaryLocation?.contextRegion?.snippet?.text?.replace(/\r?\n$/, '');
        const fixes = mapSarifFixes(result.fixes, line, column);

        diagnostics.push({
          fileName,
          severity,
          message,
          line,
          column,
          endLine,
          endColumn,
          ruleId: result.ruleId,
          source: 'sarif',
          codeSnippet,
          fixes,
        });
      }
    }
  }

  const nonSarifText = collectNonSarifText(rawOutput, scan);
  diagnostics.push(...parsePlainAndLinkerDiagnostics(nonSarifText, workDir));

  // Deduplicate identical diagnostics while preserving compiler emission order.
  const seen = new Set<string>();
  const deduped: CompilerDiagnostic[] = [];
  for (const diag of diagnostics) {
    const key = `${diag.fileName ?? ''}:${diag.line}:${diag.column}:${diag.severity}:${diag.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(diag);
    }
  }
  return deduped;
}

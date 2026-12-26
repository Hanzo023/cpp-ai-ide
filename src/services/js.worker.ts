import type { CompilerDiagnostic } from '@shared/types';

export interface JsWorkerRequest {
  id: string;
  code: string;
  language: 'javascript' | 'typescript';
}

export interface JsWorkerResponse {
  id: string;
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  executionTimeMs: number;
  diagnostics: CompilerDiagnostic[];
}

function formatValue(value: unknown, seen = new WeakSet<object>()): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (typeof value === 'symbol') return value.toString();
  if (typeof value === 'function') {
    return `[Function${value.name ? `: ${value.name}` : ''}]`;
  }
  if (value instanceof Error) {
    return value.stack || `${value.name}: ${value.message}`;
  }
  if (typeof value === 'object') {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    if (Array.isArray(value)) {
      return `[${value.map((item) => formatItem(item, seen)).join(', ')}]`;
    }
    if (value instanceof Map) {
      const entries = Array.from(value.entries())
        .map(([k, v]) => `${formatItem(k, seen)} => ${formatItem(v, seen)}`)
        .join(', ');
      return `Map(${value.size}) { ${entries} }`;
    }
    if (value instanceof Set) {
      const items = Array.from(value.values())
        .map((v) => formatItem(v, seen))
        .join(', ');
      return `Set(${value.size}) { ${items} }`;
    }
    try {
      return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v), 2);
    } catch {
      return Object.prototype.toString.call(value);
    }
  }
  return String(value);
}

function formatItem(value: unknown, seen: WeakSet<object>): string {
  if (typeof value === 'string') return `'${value}'`;
  return formatValue(value, seen);
}

function formatArgs(args: unknown[]): string {
  return args.map((arg) => formatValue(arg)).join(' ');
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

function preserveNewlines(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

/**
 * Lightweight, line-preserving TypeScript-to-JavaScript type stripper for
 * client Web Worker execution (avoids bundling the ~9MB compiler package).
 */
export function stripTypeScriptTypes(source: string): string {
  const len = source.length;
  let out = '';
  let i = 0;

  type ScopeKind = 'block' | 'object' | 'paren' | 'bracket';
  const scopes: ScopeKind[] = [];
  let ternaryDepth = 0;
  let prevSignificantToken = '';

  const skipWsAndComments = (pos: number): number => {
    let p = pos;
    while (p < len) {
      const c = source[p];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
        p++;
      } else if (c === '/' && source[p + 1] === '/') {
        while (p < len && source[p] !== '\n') p++;
      } else if (c === '/' && source[p + 1] === '*') {
        p += 2;
        while (p < len && !(source[p] === '*' && source[p + 1] === '/')) p++;
        p += 2;
      } else {
        break;
      }
    }
    return p;
  };

  const readIdent = (pos: number): [string, number] => {
    let end = pos;
    while (end < len && isIdentChar(source[end])) end++;
    return [source.slice(pos, end), end];
  };

  const skipQuoted = (pos: number, quote: string): number => {
    let p = pos + 1;
    while (p < len) {
      if (source[p] === '\\') {
        p += 2;
        continue;
      }
      if (source[p] === quote) {
        return p + 1;
      }
      p++;
    }
    return len;
  };

  const skipBalancedBlock = (pos: number, openChar: string, closeChar: string): number => {
    let depth = 0;
    let p = pos;
    while (p < len) {
      const ch = source[p];
      if (ch === "'" || ch === '"' || ch === '`') {
        p = skipQuoted(p, ch);
        continue;
      }
      if (ch === '/' && source[p + 1] === '/') {
        while (p < len && source[p] !== '\n') p++;
        continue;
      }
      if (ch === '/' && source[p + 1] === '*') {
        p += 2;
        while (p < len && !(source[p] === '*' && source[p + 1] === '/')) p++;
        p += 2;
        continue;
      }
      if (ch === openChar) depth++;
      else if (ch === closeChar) {
        depth--;
        if (depth === 0) return p + 1;
      }
      p++;
    }
    return len;
  };

  const consumeTypeExpression = (
    pos: number,
    stopChars: Set<string>,
    stopOnArrow = false
  ): number => {
    let p = pos;
    let angle = 0;
    let paren = 0;
    let brace = 0;
    let bracket = 0;
    let startedWithParen = false;
    let seenNonWs = false;
    let consumedFnTypeArrow = false;

    while (p < len) {
      const ch = source[p];
      if (ch === "'" || ch === '"' || ch === '`') {
        seenNonWs = true;
        p = skipQuoted(p, ch);
        continue;
      }
      if (ch === '/' && source[p + 1] === '/') {
        while (p < len && source[p] !== '\n') p++;
        continue;
      }
      if (ch === '/' && source[p + 1] === '*') {
        p += 2;
        while (p < len && !(source[p] === '*' && source[p + 1] === '/')) p++;
        p += 2;
        continue;
      }

      if (!seenNonWs && !/\s/.test(ch)) {
        seenNonWs = true;
        startedWithParen = ch === '(';
      }

      if (angle === 0 && paren === 0 && brace === 0 && bracket === 0) {
        if (ch === '=' && source[p + 1] === '>') {
          if (stopOnArrow) {
            if (startedWithParen && !consumedFnTypeArrow) {
              consumedFnTypeArrow = true;
              p += 2;
              continue;
            }
            return p;
          }
          // Arrow function type inside annotation: `(a: number) => string`
          p += 2;
          continue;
        }
        if (stopChars.has(ch)) {
          return p;
        }
        if (ch === '\n') {
          const next = skipWsAndComments(p + 1);
          const nextCh = source[next] ?? '';
          if (nextCh !== '|' && nextCh !== '&') {
            return p;
          }
        }
      }

      if (ch === '<') angle++;
      else if (ch === '>' && angle > 0) angle--;
      else if (ch === '(') paren++;
      else if (ch === ')' && paren > 0) paren--;
      else if (ch === '{') brace++;
      else if (ch === '}' && brace > 0) brace--;
      else if (ch === '[') bracket++;
      else if (ch === ']' && bracket > 0) bracket--;
      p++;
    }
    return len;
  };

  let inClassHeader = false;

  const canStartRegex = (prev: string): boolean =>
    prev === '' ||
    '([{:;,=!?&|+-*/%^~<>'.includes(prev) ||
    prev === 'return' ||
    prev === 'typeof' ||
    prev === 'throw';

  while (i < len) {
    const ch = source[i];

    // Comments
    if (ch === '/' && source[i + 1] === '/') {
      const start = i;
      while (i < len && source[i] !== '\n') i++;
      out += source.slice(start, i);
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      out += source.slice(start, i);
      continue;
    }

    // String & template literals
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = skipQuoted(i, ch);
      out += source.slice(i, end);
      i = end;
      prevSignificantToken = 'string';
      continue;
    }

    // Regex literal
    if (ch === '/' && canStartRegex(prevSignificantToken)) {
      let p = i + 1;
      let inClass = false;
      while (p < len && source[p] !== '\n') {
        if (source[p] === '\\') {
          p += 2;
          continue;
        }
        if (source[p] === '[') inClass = true;
        else if (source[p] === ']') inClass = false;
        else if (source[p] === '/' && !inClass) {
          p++;
          while (p < len && /[a-z]/i.test(source[p])) p++;
          break;
        }
        p++;
      }
      out += source.slice(i, p);
      i = p;
      prevSignificantToken = 'regex';
      continue;
    }

    // Top-level or statement-start TS declarations
    if (isIdentStart(ch)) {
      const [ident, nextPos] = readIdent(i);
      const atStatementStart =
        prevSignificantToken === '' ||
        prevSignificantToken === ';' ||
        prevSignificantToken === '{' ||
        prevSignificantToken === '}';

      if (
        atStatementStart &&
        (ident === 'interface' || ident === 'declare')
      ) {
        const afterIdent = skipWsAndComments(nextPos);
        if (ident === 'interface' && isIdentStart(source[afterIdent] ?? '')) {
          const braceIdx = source.indexOf('{', afterIdent);
          if (braceIdx !== -1) {
            const endIdx = skipBalancedBlock(braceIdx, '{', '}');
            out += preserveNewlines(source.slice(i, endIdx));
            i = endIdx;
            prevSignificantToken = ';';
            continue;
          }
        }
        if (ident === 'declare') {
          const braceIdx = source.indexOf('{', afterIdent);
          const semiIdx = source.indexOf(';', afterIdent);
          const nlIdx = source.indexOf('\n', afterIdent);
          if (braceIdx !== -1 && (semiIdx === -1 || braceIdx < semiIdx)) {
            const endIdx = skipBalancedBlock(braceIdx, '{', '}');
            out += preserveNewlines(source.slice(i, endIdx));
            i = endIdx;
            prevSignificantToken = ';';
            continue;
          }
          const endIdx = semiIdx !== -1 ? semiIdx + 1 : nlIdx !== -1 ? nlIdx : len;
          out += preserveNewlines(source.slice(i, endIdx));
          i = endIdx;
          prevSignificantToken = ';';
          continue;
        }
      }

      if (atStatementStart && ident === 'type') {
        const afterType = skipWsAndComments(nextPos);
        if (isIdentStart(source[afterType] ?? '')) {
          const [, afterName] = readIdent(afterType);
          let p = skipWsAndComments(afterName);
          if (source[p] === '<') {
            p = skipBalancedBlock(p, '<', '>');
            p = skipWsAndComments(p);
          }
          if (source[p] === '=') {
            const endType = consumeTypeExpression(p + 1, new Set([';']));
            const finalPos = source[endType] === ';' ? endType + 1 : endType;
            out += preserveNewlines(source.slice(i, finalPos));
            i = finalPos;
            prevSignificantToken = ';';
            continue;
          }
        }
      }

      if (atStatementStart && (ident === 'import' || ident === 'export')) {
        const afterKw = skipWsAndComments(nextPos);
        const [maybeType] = readIdent(afterKw);
        if (maybeType === 'type') {
          const semiIdx = source.indexOf(';', afterKw);
          const nlIdx = source.indexOf('\n', afterKw);
          const endIdx = semiIdx !== -1 ? semiIdx + 1 : nlIdx !== -1 ? nlIdx : len;
          out += preserveNewlines(source.slice(i, endIdx));
          i = endIdx;
          prevSignificantToken = ';';
          continue;
        }
      }

      if (
        (ident === 'as' || ident === 'satisfies') &&
        prevSignificantToken !== '' &&
        prevSignificantToken !== '.' &&
        !'([{:;,='.includes(prevSignificantToken)
      ) {
        const endType = consumeTypeExpression(
          skipWsAndComments(nextPos),
          new Set([',', ';', ')', ']', '}', ':', '?'])
        );
        out += preserveNewlines(source.slice(i, endType));
        i = endType;
        continue;
      }

      if (ident === 'class') {
        inClassHeader = true;
      } else if (ident === 'implements' && inClassHeader) {
        const braceIdx = source.indexOf('{', nextPos);
        if (braceIdx !== -1) {
          out += preserveNewlines(source.slice(i, braceIdx));
          i = braceIdx;
          continue;
        }
      }

      if (
        (ident === 'public' ||
          ident === 'private' ||
          ident === 'protected' ||
          ident === 'readonly' ||
          ident === 'override') &&
        (scopes[scopes.length - 1] === 'block' || scopes[scopes.length - 1] === 'paren')
      ) {
        const afterMod = skipWsAndComments(nextPos);
        if (isIdentStart(source[afterMod] ?? '') || source[afterMod] === '[') {
          out += preserveNewlines(source.slice(i, nextPos));
          i = nextPos;
          continue;
        }
      }

      out += ident;
      i = nextPos;
      prevSignificantToken = ident;
      continue;
    }

    // Track ternary & scopes (skip nullish coalescing `??` and optional chaining `?.`)
    if (ch === '?') {
      if (source[i + 1] === '?' || source[i + 1] === '.') {
        out += source.slice(i, i + 2);
        prevSignificantToken = source[i + 1] === '?' ? '??' : '?.';
        i += 2;
        continue;
      }
      // Handle optional parameter `foo?: string` inside parens/interfaces
      const next = skipWsAndComments(i + 1);
      if (source[next] === ':' && scopes[scopes.length - 1] === 'paren') {
        const endType = consumeTypeExpression(
          skipWsAndComments(next + 1),
          new Set([',', ')', '='])
        );
        out += preserveNewlines(source.slice(i, endType));
        i = endType;
        continue;
      }
      ternaryDepth++;
      out += ch;
      i++;
      prevSignificantToken = '?';
      continue;
    }

    if (ch === ':') {
      if (ternaryDepth > 0) {
        ternaryDepth--;
        out += ch;
        i++;
        prevSignificantToken = ':';
        continue;
      }

      const currentScope = scopes[scopes.length - 1];
      if (currentScope !== 'object') {
        // Variable, parameter, class field, or function return type annotation
        const isReturnType = prevSignificantToken === ')';
        const stopChars =
          currentScope === 'paren'
            ? new Set([',', ')', '='])
            : new Set(['=', ';', ',', '{', ')']);
        const endType = consumeTypeExpression(
          skipWsAndComments(i + 1),
          stopChars,
          isReturnType
        );
        out += preserveNewlines(source.slice(i, endType));
        i = endType;
        continue;
      }

      out += ch;
      i++;
      prevSignificantToken = ':';
      continue;
    }

    if (ch === '{') {
      const isBlock =
        inClassHeader ||
        prevSignificantToken === ')' ||
        prevSignificantToken === 'else' ||
        prevSignificantToken === 'try' ||
        prevSignificantToken === 'finally' ||
        prevSignificantToken === 'do' ||
        prevSignificantToken === '=>' ||
        prevSignificantToken === '' ||
        prevSignificantToken === ';' ||
        prevSignificantToken === '{' ||
        prevSignificantToken === '}';
      inClassHeader = false;
      scopes.push(isBlock ? 'block' : 'object');
      out += ch;
      i++;
      prevSignificantToken = '{';
      continue;
    }

    if (ch === '}') {
      if (scopes.length > 0) scopes.pop();
      out += ch;
      i++;
      prevSignificantToken = '}';
      continue;
    }

    if (ch === '(') {
      scopes.push('paren');
      out += ch;
      i++;
      prevSignificantToken = '(';
      continue;
    }

    if (ch === ')') {
      if (scopes[scopes.length - 1] === 'paren') scopes.pop();
      out += ch;
      i++;
      prevSignificantToken = ')';
      continue;
    }

    if (ch === '[') {
      scopes.push('bracket');
      out += ch;
      i++;
      prevSignificantToken = '[';
      continue;
    }

    if (ch === ']') {
      if (scopes[scopes.length - 1] === 'bracket') scopes.pop();
      out += ch;
      i++;
      prevSignificantToken = ']';
      continue;
    }

    // Strip generic parameter lists on classes (`class Box<T>`) and calls/functions (`fn<T>(...)`, `new Box<T>()`)
    if (
      ch === '<' &&
      prevSignificantToken !== '' &&
      (isIdentChar(prevSignificantToken[0] ?? '') || prevSignificantToken === 'function')
    ) {
      // Only treat as generic type arguments if balanced without boolean/statement operators
      let scan = i + 1;
      let angleDepth = 1;
      let validGeneric = true;
      while (scan < len && angleDepth > 0) {
        const sc = source[scan];
        if (sc === '<') angleDepth++;
        else if (sc === '>') angleDepth--;
        else if (sc === ';' || sc === '\n' || (sc === '&' && source[scan + 1] === '&') || (sc === '|' && source[scan + 1] === '|')) {
          validGeneric = false;
          break;
        }
        scan++;
      }
      if (validGeneric && angleDepth === 0) {
        const afterAngle = skipWsAndComments(scan);
        const nextWord = readIdent(afterAngle)[0];
        const isGenericDeclOrCall =
          source[afterAngle] === '(' ||
          (inClassHeader &&
            (source[afterAngle] === '{' ||
              nextWord === 'extends' ||
              nextWord === 'implements'));
        if (isGenericDeclOrCall) {
          out += preserveNewlines(source.slice(i, scan));
          i = scan;
          continue;
        }
      }
    }

    out += ch;
    if (ch === ';') {
      ternaryDepth = 0;
    }
    if (!/\s/.test(ch)) {
      prevSignificantToken = ch;
    }
    i++;
  }

  return out;
}

// `new AsyncFunction(..., '"use strict";\n' + code)` emits 3 header lines
// before user code in V8/SpiderMonkey: signature, `) {`, and `"use strict";`.
const WRAPPER_LINE_OFFSET = 3;

const BLOCKED_GLOBALS = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'importScripts',
  'Worker',
  'SharedWorker',
  'BroadcastChannel',
  'caches',
  'indexedDB',
] as const;

const SHADOWED_WORKER_GLOBALS = [
  ...BLOCKED_GLOBALS,
  'postMessage',
  'onmessage',
  'close',
] as const;

function disablePropertyOnChain(root: unknown, prop: string, forceDefineOnRoot: boolean): void {
  if (!root || (typeof root !== 'object' && typeof root !== 'function')) return;
  let current: object | null = root as object;
  let isRoot = true;

  while (current && current !== Object.prototype) {
    const hasOwn = Object.prototype.hasOwnProperty.call(current, prop);
    if (hasOwn || (isRoot && forceDefineOnRoot)) {
      try {
        Object.defineProperty(current, prop, {
          value: undefined,
          writable: false,
          configurable: false,
        });
      } catch {
        // Fallback when a host property is non-configurable
        try {
          (current as Record<string, unknown>)[prop] = undefined;
        } catch {
          // Ignore read-only non-configurable host properties
        }
      }
    }
    isRoot = false;
    current = Object.getPrototypeOf(current) as object | null;
  }
}

let workerGlobalsHardened = false;

function hardenWorkerGlobals(): void {
  if (workerGlobalsHardened) return;
  workerGlobalsHardened = true;

  const targets = new Set<object>();
  if (typeof globalThis !== 'undefined') targets.add(globalThis);
  if (typeof self !== 'undefined') targets.add(self);

  for (const target of targets) {
    for (const prop of BLOCKED_GLOBALS) {
      disablePropertyOnChain(target, prop, true);
    }
  }

  if (typeof navigator !== 'undefined' && navigator !== null) {
    disablePropertyOnChain(navigator, 'sendBeacon', false);
  }
}

function extractErrorLine(err: unknown): number {
  if (err instanceof Error && err.stack) {
    // 1. V8 dynamic function frame: `<anonymous>:<line>:<col>`
    const v8Anon = err.stack.match(/<anonymous>:(\d+):(\d+)/);
    if (v8Anon) {
      return Math.max(1, Number(v8Anon[1]) - WRAPPER_LINE_OFFSET);
    }
    // 2. Firefox dynamic function frame: `@... > (Async)Function:<line>:<col>`
    const ffEval = err.stack.match(/@[^\n]*>\s*(?:Async)?Function:(\d+):(\d+)/);
    if (ffEval) {
      return Math.max(1, Number(ffEval[1]) - WRAPPER_LINE_OFFSET);
    }
    // 3. Generic Firefox/Safari (`@<url>:<line>:<col>`) or V8 (`at ... :<line>:<col>`)
    const lines = err.stack.split('\n');
    for (const frame of lines) {
      if (frame.includes('js.worker')) continue;
      const safariOrFf = frame.match(/@[^\n]*:(\d+):(\d+)\s*$/);
      if (safariOrFf) {
        return Math.max(1, Number(safariOrFf[1]) - WRAPPER_LINE_OFFSET);
      }
      const v8Frame = frame.match(/at\s+[^\n]*:(\d+):(\d+)\)?\s*$/);
      if (v8Frame) {
        return Math.max(1, Number(v8Frame[1]) - WRAPPER_LINE_OFFSET);
      }
    }
  }
  return 1;
}

if (typeof self !== 'undefined') {
  self.onmessage = async (event: MessageEvent<JsWorkerRequest>) => {
  const { id, code, language } = event.data;
  const startedAt = performance.now();
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  const diagnostics: CompilerDiagnostic[] = [];
  const sendWorkerMessage = self.postMessage.bind(self);

  const sandboxConsole = {
    log: (...args: unknown[]) => stdoutLines.push(formatArgs(args)),
    info: (...args: unknown[]) => stdoutLines.push(formatArgs(args)),
    debug: (...args: unknown[]) => stdoutLines.push(formatArgs(args)),
    warn: (...args: unknown[]) => stderrLines.push(`[warn] ${formatArgs(args)}`),
    error: (...args: unknown[]) => stderrLines.push(formatArgs(args)),
    dir: (obj: unknown) => stdoutLines.push(formatValue(obj)),
    clear: () => {
      stdoutLines.length = 0;
    },
  };

  let success = true;
  let exitCode = 0;

  try {
    hardenWorkerGlobals();
    const jsCode = language === 'typescript' ? stripTypeScriptTypes(code) : code;
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
      ...args: string[]
    ) => (...vals: unknown[]) => Promise<unknown>;

    const runner = new AsyncFunction(
      'console',
      ...SHADOWED_WORKER_GLOBALS,
      `"use strict";\n${jsCode}`
    );

    await runner(sandboxConsole, ...SHADOWED_WORKER_GLOBALS.map(() => undefined));
  } catch (err) {
    success = false;
    exitCode = 1;
    const message = err instanceof Error ? err.message : String(err);
    const line = extractErrorLine(err);
    stderrLines.push(err instanceof Error ? `${err.name}: ${message}` : message);
    diagnostics.push({
      severity: 'error',
      message,
      line,
      column: 1,
      source: language === 'typescript' ? 'ts' : 'runner',
    });
  }

  const response: JsWorkerResponse = {
    id,
    success,
    stdout: stdoutLines.length > 0 ? `${stdoutLines.join('\n')}\n` : '',
    stderr: stderrLines.length > 0 ? `${stderrLines.join('\n')}\n` : '',
    exitCode,
    executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
    diagnostics,
  };

    sendWorkerMessage(response);
  };
}

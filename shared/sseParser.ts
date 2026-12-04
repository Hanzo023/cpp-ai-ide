import type { AIStreamEvent } from './types';

export interface SseFrame {
  event?: string;
  data: string;
}

/**
 * Stateful, CRLF-safe Server-Sent Events parser.
 * Handles split chunks (including `\r` / `\n` split across chunks),
 * multi-line `data:` joining, `event:` fields, and `:` comment keepalives.
 */
export class SseParser {
  private buffer = '';
  private ignoreLeadingLf = false;
  private currentEvent: string | undefined;
  private dataLines: string[] = [];
  private hasData = false;

  public feed(chunk: string): SseFrame[] {
    if (!chunk) {
      return [];
    }

    let text = chunk;
    if (this.ignoreLeadingLf) {
      this.ignoreLeadingLf = false;
      if (text.startsWith('\n')) {
        text = text.slice(1);
      }
    }

    if (text.endsWith('\r')) {
      this.ignoreLeadingLf = true;
    }

    // Normalize all CR / CRLF line endings within the chunk to LF.
    const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    this.buffer += normalized;

    const frames: SseFrame[] = [];
    let newlineIndex = this.buffer.indexOf('\n');

    while (newlineIndex !== -1) {
      const line = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);
      const emitted = this.processLine(line);
      if (emitted) {
        frames.push(emitted);
      }
      newlineIndex = this.buffer.indexOf('\n');
    }

    return frames;
  }

  public flush(): SseFrame[] {
    const frames: SseFrame[] = [];
    this.ignoreLeadingLf = false;

    if (this.buffer.length > 0) {
      const line = this.buffer;
      this.buffer = '';
      const emitted = this.processLine(line);
      if (emitted) {
        frames.push(emitted);
      }
    }

    const trailing = this.dispatchEvent();
    if (trailing) {
      frames.push(trailing);
    }

    return frames;
  }

  private processLine(line: string): SseFrame | null {
    if (line === '') {
      return this.dispatchEvent();
    }

    // SSE comment / keepalive line
    if (line.startsWith(':')) {
      return null;
    }

    const colonIdx = line.indexOf(':');
    let field: string;
    let value: string;

    if (colonIdx === -1) {
      field = line;
      value = '';
    } else {
      field = line.slice(0, colonIdx);
      value = line.slice(colonIdx + 1);
      // Per WHATWG SSE spec, strip at most one single leading space after ':'.
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }
    }

    if (field === 'event') {
      this.currentEvent = value;
    } else if (field === 'data') {
      this.dataLines.push(value);
      this.hasData = true;
    }

    return null;
  }

  private dispatchEvent(): SseFrame | null {
    if (!this.hasData) {
      this.currentEvent = undefined;
      return null;
    }

    const data = this.dataLines.join('\n');
    const event = this.currentEvent;

    this.currentEvent = undefined;
    this.dataLines = [];
    this.hasData = false;

    return event !== undefined && event !== '' ? { event, data } : { data };
  }
}

/**
 * Encodes an `AIStreamEvent` as a single valid SSE frame (`event:` + `data:` + `\n\n`).
 */
export function encodeSseEvent(event: AIStreamEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function frameToStreamEvent(frame: SseFrame): AIStreamEvent | null {
  const trimmed = frame.data.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(frame.data);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Invalid JSON';
    return {
      type: 'error',
      message: `Malformed SSE JSON payload: ${detail}`,
      code: 'SSE_PARSE_ERROR',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      type: 'error',
      message: 'Malformed SSE event payload: expected JSON object.',
      code: 'SSE_INVALID_EVENT',
    };
  }

  const record = parsed as Record<string, unknown>;
  const eventType = typeof record.type === 'string' ? record.type : frame.event;

  if (
    eventType !== 'thought' &&
    eventType !== 'text' &&
    eventType !== 'patch' &&
    eventType !== 'error' &&
    eventType !== 'done'
  ) {
    return {
      type: 'error',
      message: `Unknown SSE event type: ${String(eventType)}`,
      code: 'SSE_UNKNOWN_EVENT',
    };
  }

  if (typeof record.type !== 'string') {
    return { ...record, type: eventType } as AIStreamEvent;
  }

  return parsed as AIStreamEvent;
}

/**
 * Async generator consuming a `fetch()` `Response` SSE stream and yielding typed `AIStreamEvent`s.
 * Surfaces malformed JSON frames as `{ type: 'error', ... }` instead of swallowing silently.
 */
export async function* parseSseResponse(
  response: Response,
  signal?: AbortSignal
): AsyncGenerator<AIStreamEvent> {
  if (signal?.aborted) {
    return;
  }

  if (!response.ok) {
    let message = `HTTP ${response.status} ${response.statusText}`.trim();
    try {
      const bodyText = await response.text();
      if (bodyText) {
        try {
          const json = JSON.parse(bodyText) as { error?: unknown; message?: unknown };
          if (typeof json.error === 'string' && json.error) {
            message = json.error;
          } else if (typeof json.message === 'string' && json.message) {
            message = json.message;
          } else {
            message = bodyText;
          }
        } catch {
          message = bodyText;
        }
      }
    } catch {
      // Ignore secondary error while extracting HTTP error body.
    }

    yield {
      type: 'error',
      message,
      code: `HTTP_${response.status}`,
    };
    return;
  }

  const parser = new SseParser();

  if (!response.body) {
    const raw = await response.text();
    for (const frame of parser.feed(raw)) {
      const ev = frameToStreamEvent(frame);
      if (ev) yield ev;
    }
    for (const frame of parser.flush()) {
      const ev = frameToStreamEvent(frame);
      if (ev) yield ev;
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    while (!signal?.aborted) {
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await reader.read();
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        throw err;
      }

      if (readResult.done) {
        break;
      }

      const textChunk = decoder.decode(readResult.value, { stream: true });
      for (const frame of parser.feed(textChunk)) {
        const ev = frameToStreamEvent(frame);
        if (ev) yield ev;
      }
    }

    if (signal?.aborted) {
      return;
    }

    const tail = decoder.decode();
    if (tail) {
      for (const frame of parser.feed(tail)) {
        const ev = frameToStreamEvent(frame);
        if (ev) yield ev;
      }
    }

    for (const frame of parser.flush()) {
      const ev = frameToStreamEvent(frame);
      if (ev) yield ev;
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Terminal } from 'lucide-react';

interface LivePreviewTabProps {
  htmlCode: string;
}

type ViewportPreset = 'fit' | '375' | '768' | '1280';

interface PreviewLogEntry {
  level: 'log' | 'warn' | 'error';
  message: string;
}

export const PREVIEW_IFRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;";
export const MAX_PREVIEW_LOG_MESSAGE_CHARS = 4096;
export const PREVIEW_LOG_BURST_LIMIT = 50;
export const PREVIEW_LOG_BURST_WINDOW_MS = 1000;

export function truncatePreviewLogMessage(
  raw: unknown,
  maxChars = MAX_PREVIEW_LOG_MESSAGE_CHARS
): string {
  const str = String(raw ?? '');
  if (str.length <= maxChars) return str;
  return `${str.slice(0, maxChars)}… [truncated]`;
}

export function buildInstrumentedSrcDoc(rawHtml: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_IFRAME_CSP}" />`;
  const bridgeScript = `<script>
(function() {
  var MAX_LEN = ${MAX_PREVIEW_LOG_MESSAGE_CHARS};
  function relay(level, args) {
    try {
      var msg = Array.prototype.slice.call(args).map(function(a) {
        if (typeof a === 'object' && a !== null) {
          try { return JSON.stringify(a); } catch(_) { return String(a); }
        }
        return String(a);
      }).join(' ');
      if (msg.length > MAX_LEN) {
        msg = msg.slice(0, MAX_LEN) + '… [truncated]';
      }
      parent.postMessage({ source: 'cpp-ai-preview', level: level, message: msg }, '*');
    } catch (_) {}
  }
  var origLog = console.log;
  var origWarn = console.warn;
  var origError = console.error;
  console.log = function() { relay('log', arguments); return origLog.apply(console, arguments); };
  console.warn = function() { relay('warn', arguments); return origWarn.apply(console, arguments); };
  console.error = function() { relay('error', arguments); return origError.apply(console, arguments); };
  window.addEventListener('error', function(e) {
    relay('error', [e.message || 'Runtime script error']);
  });
})();
</script>`;

  const injected = `${cspMeta}\n${bridgeScript}`;

  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${injected}`);
  }
  if (/<html[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<html[^>]*>/i, (m) => `${m}\n<head>\n${injected}\n</head>`);
  }
  return `${injected}\n${rawHtml}`;
}

export const LivePreviewTab: React.FC<LivePreviewTabProps> = ({ htmlCode }) => {
  const [preset, setPreset] = useState<ViewportPreset>('fit');
  const [reloadKey, setReloadKey] = useState(0);
  const [showConsole, setShowConsole] = useState(false);
  const [logs, setLogs] = useState<PreviewLogEntry[]>([]);
  const [debouncedHtml, setDebouncedHtml] = useState(htmlCode);
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const burstStateRef = useRef<{ windowStart: number; count: number; throttledNotified: boolean }>({
    windowStart: 0,
    count: 0,
    throttledNotified: false,
  });
  const [containerWidth, setContainerWidth] = useState(800);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(Math.max(200, entry.contentRect.width - 16));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (
        e.origin !== 'null' ||
        !iframeRef.current?.contentWindow ||
        e.source !== iframeRef.current.contentWindow
      ) {
        return;
      }
      if (e.data && e.data.source === 'cpp-ai-preview') {
        const now = Date.now();
        const burst = burstStateRef.current;
        if (now - burst.windowStart >= PREVIEW_LOG_BURST_WINDOW_MS) {
          burst.windowStart = now;
          burst.count = 0;
          burst.throttledNotified = false;
        }
        burst.count += 1;
        if (burst.count > PREVIEW_LOG_BURST_LIMIT) {
          if (!burst.throttledNotified) {
            burst.throttledNotified = true;
            setLogs((prev) => [
              ...prev.slice(-99),
              {
                level: 'warn',
                message: 'Console output throttled (rapid message burst limit exceeded).',
              },
            ]);
          }
          return;
        }

        const safeMessage = truncatePreviewLogMessage(e.data.message);
        setLogs((prev) => [
          ...prev.slice(-99),
          {
            level: e.data.level === 'error' ? 'error' : e.data.level === 'warn' ? 'warn' : 'log',
            message: safeMessage,
          },
        ]);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (htmlCode === debouncedHtml) return;
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      burstStateRef.current = { windowStart: 0, count: 0, throttledNotified: false };
      setDebouncedHtml(htmlCode);
      setLogs([]);
    }, 250);
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [htmlCode, debouncedHtml]);

  const srcDoc = useMemo(() => buildInstrumentedSrcDoc(debouncedHtml), [debouncedHtml]);

  const targetWidth = preset === 'fit' ? containerWidth : Number(preset);
  const targetHeight = preset === 'fit' ? 420 : 640;
  const scale = preset === 'fit' ? 1 : Math.min(1, containerWidth / targetWidth);

  return (
    <div
      data-testid="live-preview-tab-panel"
      className="flex h-full min-h-0 flex-col bg-[var(--bg-shell,var(--bg-canvas))] text-[var(--text-primary)]"
    >
      {/* Flat 1px Drafting Slate Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <div className="inline-flex items-center gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell,var(--bg-canvas))] p-0.5">
          {(
            [
              { id: 'fit', label: 'Fit' },
              { id: '375', label: '375px' },
              { id: '768', label: '768px' },
              { id: '1280', label: '1280px' },
            ] as Array<{ id: ViewportPreset; label: string }>
          ).map((item) => {
            const active = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                data-testid={`preview-preset-${item.id}`}
                onClick={() => setPreset(item.id)}
                className={`min-h-[44px] md:min-h-0 md:h-[22px] rounded-[6px] border px-2.5 md:px-2 font-mono text-[12px] font-medium tabular-nums transition-colors ${
                  active
                    ? 'v3-active-pill text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="preview-console-toggle"
            aria-pressed={showConsole}
            onClick={() => setShowConsole((prev) => !prev)}
            className={`inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1.5 rounded-[6px] border px-2.5 md:px-2 text-[12px] font-medium transition-colors ${
              showConsole
                ? 'v3-active-pill text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Terminal className="h-3 w-3 shrink-0" strokeWidth={1.75} />
            <span>Console ({logs.length})</span>
          </button>
          <button
            type="button"
            aria-label="Reload preview"
            onClick={() => {
              if (debounceTimerRef.current !== null) {
                window.clearTimeout(debounceTimerRef.current);
                debounceTimerRef.current = null;
              }
              setDebouncedHtml(htmlCode);
              burstStateRef.current = { windowStart: 0, count: 0, throttledNotified: false };
              setLogs([]);
              setReloadKey((k) => k + 1);
            }}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3 w-3 shrink-0" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Sandboxed Canvas with Proportional Scaling (zero backdrop-filter behind iframe) */}
      <div ref={containerRef} className="min-h-0 flex-1 overflow-auto p-2.5">
        <div
          className="mx-auto overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-editor,var(--bg-canvas))]"
          style={{
            width: preset === 'fit' ? '100%' : `${Math.round(targetWidth * scale)}px`,
            height: preset === 'fit' ? '100%' : `${Math.round(targetHeight * scale)}px`,
            minHeight: preset === 'fit' ? '220px' : undefined,
          }}
        >
          <iframe
            ref={iframeRef}
            key={reloadKey}
            title="Sandboxed HTML Live Preview"
            data-testid="live-preview-iframe"
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            style={{
              width: preset === 'fit' ? '100%' : `${targetWidth}px`,
              height: preset === 'fit' ? '100%' : `${targetHeight}px`,
              transform: preset === 'fit' ? 'none' : `scale(${scale})`,
              transformOrigin: 'top left',
              border: 0,
            }}
          />
        </div>
      </div>

      {/* Mini Preview Console (zero backdrop-filter behind log output) */}
      {showConsole && (
        <div className="max-h-28 shrink-0 overflow-y-auto border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 font-mono text-[12px]">
          <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>Preview console</span>
            <button
              type="button"
              className="vesper-icon-ghost min-h-[44px] md:min-h-0 rounded-[6px] px-2"
              onClick={() => setLogs([])}
            >
              Clear
            </button>
          </div>
          {logs.length === 0 ? (
            <div className="text-[var(--text-muted)]">No console output from preview frame.</div>
          ) : (
            logs.map((entry, idx) => (
              <div
                key={idx}
                className={
                  entry.level === 'error'
                    ? 'text-[var(--status-error)]'
                    : entry.level === 'warn'
                      ? 'text-[var(--status-warning)]'
                      : 'text-[var(--text-primary)]'
                }
              >
                [{entry.level}] {entry.message}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

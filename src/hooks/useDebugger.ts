import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BuildMode,
  CapabilitiesResponse,
  CompilerDiagnostic,
  CppStandard,
  DebugFrame,
  DebugVariable,
  DebugWsServerMessage,
  PseudocodeDialectId,
  StepSnapshot,
  SupportedLanguageId,
  WorkspaceFile,
} from '@shared/types';
import * as apiClient from '@/services/apiClient';
import { runPseudocodeWorker } from '@/services/workerRunner';
import type { DebugStatus, UseDebuggerResult } from '@/types/workbench';

const MAX_DEBUG_STREAM_CHARS = 65_536;

function appendCapped(prev: string, chunk: string): string {
  const next = prev + chunk;
  return next.length > MAX_DEBUG_STREAM_CHARS ? next.slice(next.length - MAX_DEBUG_STREAM_CHARS) : next;
}

export interface StepDebugAvailability {
  available: boolean;
  state:
    | 'ready'
    | 'loading'
    | 'offline'
    | 'unreachable'
    | 'missing_compiler'
    | 'missing_gdb'
    | 'unsupported';
  reason?: string;
}

export function isTransientStepDebugState(state: StepDebugAvailability['state']): boolean {
  return (
    state === 'loading' ||
    state === 'unreachable' ||
    state === 'missing_compiler' ||
    state === 'missing_gdb'
  );
}

export interface StepDebugCapabilityCheckResult {
  availability: StepDebugAvailability;
  capabilities: CapabilitiesResponse | null;
  refreshed: boolean;
}

/**
 * Evaluates step-debug availability and re-probes `/api/capabilities?refresh=true`
 * when a potentially stale or transient backend error (`missing_compiler`, `missing_gdb`,
 * `loading`, or `unreachable`) would otherwise block starting a debug session.
 */
export async function resolveStepDebugCapabilities(
  language: SupportedLanguageId | undefined,
  capabilities: CapabilitiesResponse | null,
  capabilitiesResolved: boolean,
  fetchFreshCapabilities: () => Promise<CapabilitiesResponse> = () =>
    apiClient.fetchCapabilities(true)
): Promise<StepDebugCapabilityCheckResult> {
  const initial = getStepDebugAvailability(language, capabilities, capabilitiesResolved);
  if (initial.available || !isTransientStepDebugState(initial.state)) {
    return { availability: initial, capabilities, refreshed: false };
  }

  try {
    const fresh = await fetchFreshCapabilities();
    const freshAvailability = getStepDebugAvailability(language, fresh, true);
    return {
      availability: freshAvailability,
      capabilities: fresh,
      refreshed: true,
    };
  } catch {
    const fallback = getStepDebugAvailability(language, null, true);
    return {
      availability:
        initial.state === 'loading'
          ? fallback
          : {
              ...initial,
              reason: initial.reason ?? fallback.reason,
            },
      capabilities,
      refreshed: true,
    };
  }
}

export function getStepDebugAvailability(
  language: SupportedLanguageId | undefined,
  capabilities: CapabilitiesResponse | null,
  capabilitiesResolved = true
): StepDebugAvailability {
  if (!language) {
    return { available: false, state: 'unsupported', reason: 'No active file selected.' };
  }
  if (language === 'pseudocode') {
    return { available: true, state: 'ready' };
  }
  if (language !== 'cpp' && language !== 'c') {
    return {
      available: false,
      state: 'unsupported',
      reason: `Step debugging is supported for C, C++, and Pseudocode (active: ${language}).`,
    };
  }
  if (capabilities === null) {
    if (!capabilitiesResolved) {
      return {
        available: false,
        state: 'loading',
        reason: 'Checking backend toolchain availability. Please wait a moment and retry Step Debug.',
      };
    }
    return {
      available: false,
      state: 'unreachable',
      reason:
        'Unable to reach the compiler backend. Verify the server is running or set a Backend Server URL in Settings (or switch to Pseudocode to step-debug on-device).',
    };
  }
  if (capabilities.hostingMode === 'browser-only') {
    return {
      available: false,
      state: 'offline',
      reason:
        'Offline / Standalone mode: C/C++ step debugging requires a GDB/MI backend. Set a Backend Server URL in Settings (or switch to Pseudocode to step-debug on-device).',
    };
  }
  const langCap = capabilities.languages.find((l) => l.id === language);
  if (langCap && !langCap.available) {
    const compiler = language === 'c' ? 'gcc' : 'g++';
    return {
      available: false,
      state: 'missing_compiler',
      reason: `Step debugging unavailable: ${compiler} compiler is not installed on this backend host.${langCap.note ? ` ${langCap.note}` : ''}`,
    };
  }
  if (langCap && langCap.supportsDebug === false) {
    return {
      available: false,
      state: 'missing_gdb',
      reason: `Step debugging unavailable: GDB is not installed or unavailable on this backend host.${langCap.note ? ` ${langCap.note}` : ''}`,
    };
  }
  return { available: true, state: 'ready' };
}

export interface UseDebuggerOptions {
  activeFile: WorkspaceFile | null;
  files: WorkspaceFile[];
  cppStandard: CppStandard;
  buildMode: BuildMode;
  pseudocodeDialect: PseudocodeDialectId;
  capabilities?: CapabilitiesResponse | null;
  capabilitiesResolved?: boolean;
  onCapabilitiesRecovered?: (capabilities: CapabilitiesResponse) => void;
}

function collectFrameVariables(frames: DebugFrame[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const frame of frames) {
    for (const arg of frame.arguments) {
      map.set(`${frame.level}:${frame.functionName}:${arg.name}`, arg.value);
    }
    for (const local of frame.locals) {
      map.set(`${frame.level}:${frame.functionName}:${local.name}`, local.value);
    }
  }
  return map;
}

function enrichSnapshotDeltas(
  prev: StepSnapshot | undefined,
  next: StepSnapshot
): StepSnapshot {
  if (!prev) return next;
  const prevValues = collectFrameVariables(prev.callStack);
  const changedSet = new Set<string>(next.changedVariables ?? []);

  const annotateVars = (frame: DebugFrame, vars: DebugVariable[]): DebugVariable[] =>
    vars.map((v) => {
      const key = `${frame.level}:${frame.functionName}:${v.name}`;
      const oldVal = prevValues.get(key);
      const isMutated =
        v.changed ||
        changedSet.has(v.name) ||
        (oldVal !== undefined && oldVal !== v.value);
      if (isMutated) {
        changedSet.add(v.name);
      }
      return {
        ...v,
        changed: isMutated,
        previousValue: isMutated && oldVal !== undefined ? oldVal : v.previousValue,
      };
    });

  return {
    ...next,
    callStack: next.callStack.map((frame) => ({
      ...frame,
      arguments: annotateVars(frame, frame.arguments),
      locals: annotateVars(frame, frame.locals),
    })),
    changedVariables: Array.from(changedSet),
  };
}

export function useDebugger({
  activeFile,
  files,
  cppStandard,
  buildMode,
  pseudocodeDialect,
  capabilities = null,
  capabilitiesResolved = true,
  onCapabilitiesRecovered,
}: UseDebuggerOptions): UseDebuggerResult {
  const [status, setStatus] = useState<DebugStatus>('idle');
  const [snapshots, setSnapshots] = useState<StepSnapshot[]>([]);
  const [currentStepIndex, setCurrentStepIndex] = useState<number>(0);
  const [breakpointsByFile, setBreakpointsByFile] = useState<Record<string, number[]>>({});
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<CompilerDiagnostic[]>([]);
  const [exitMessage, setExitMessage] = useState<string | null>(null);
  const [stdout, setStdout] = useState<string>('');
  const [stderr, setStderr] = useState<string>('');

  const activeFileKey = activeFile?.id ?? activeFile?.path ?? activeFile?.name ?? null;
  const breakpoints = useMemo(
    () => (activeFileKey ? (breakpointsByFile[activeFileKey] ?? []) : []),
    [activeFileKey, breakpointsByFile]
  );

  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapshotsRef = useRef<StepSnapshot[]>(snapshots);
  snapshotsRef.current = snapshots;
  const breakpointsRef = useRef<number[]>(breakpoints);
  breakpointsRef.current = breakpoints;
  const mountedRef = useRef(true);
  const debugSeqRef = useRef(0);
  const precheckErrorRef = useRef(false);

  const isPseudocodeMode = activeFile?.language === 'pseudocode';

  const closeSocket = useCallback(() => {
    debugSeqRef.current += 1;
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'stop' }));
        }
        ws.close();
      } catch {
        // Ignore
      }
    }
  }, []);

  const resetDebug = useCallback(() => {
    closeSocket();
    precheckErrorRef.current = false;
    setIsPlaying(false);
    setStatus('idle');
    setSnapshots([]);
    setCurrentStepIndex(0);
    setError(null);
    setDiagnostics([]);
    setExitMessage(null);
    setStdout('');
    setStderr('');
  }, [closeSocket]);

  const stopDebug = useCallback(async () => {
    closeSocket();
    setIsPlaying(false);
    setStatus((prev) => (prev === 'idle' ? 'idle' : 'ended'));
  }, [closeSocket]);

  // Clear stale capability pre-check errors automatically once capabilities recover.
  useEffect(() => {
    if (!precheckErrorRef.current || status !== 'error' || snapshots.length > 0) return;
    const currentAvailability = getStepDebugAvailability(
      activeFile?.language,
      capabilities,
      capabilitiesResolved
    );
    if (currentAvailability.available) {
      precheckErrorRef.current = false;
      setError(null);
      setStatus('idle');
    }
  }, [activeFile?.language, capabilities, capabilitiesResolved, snapshots.length, status]);

  const startDebug = useCallback(
    async (stdin?: string) => {
      if (!activeFile) return;
      closeSocket();
      precheckErrorRef.current = false;
      setIsPlaying(false);
      setError(null);
      setDiagnostics([]);
      setExitMessage(null);
      setStdout('');
      setStderr('');
      setSnapshots([]);
      setCurrentStepIndex(0);

      if (activeFile.language === 'pseudocode') {
        const seq = ++debugSeqRef.current;
        setStatus('starting');
        const result = await runPseudocodeWorker(activeFile.content, {
          dialect: pseudocodeDialect,
          stdin,
        });
        if (!mountedRef.current || debugSeqRef.current !== seq) return;
        if (!result.success && result.diagnostics.length > 0 && (!result.steps || result.steps.length === 0)) {
          setError(result.diagnostics[0].message);
          setDiagnostics(result.diagnostics);
          setStatus('error');
          return;
        }
        const rawSteps = result.steps ?? [];
        const enriched: StepSnapshot[] = [];
        for (let i = 0; i < rawSteps.length; i += 1) {
          enriched.push(enrichSnapshotDeltas(enriched[i - 1], rawSteps[i]));
        }
        setStdout(result.stdout ?? '');
        if (!result.success && result.stderr) {
          setStderr(result.stderr);
        }
        setSnapshots(enriched);
        setCurrentStepIndex(0);
        setStatus(enriched.length > 0 ? 'paused' : 'ended');
        return;
      }

      let effectiveCapabilities = capabilities;
      let availability = getStepDebugAvailability(
        activeFile.language,
        effectiveCapabilities,
        capabilitiesResolved
      );

      if (!availability.available) {
        if (!isTransientStepDebugState(availability.state)) {
          precheckErrorRef.current = true;
          setError(availability.reason ?? 'Step debugging is unavailable.');
          setStatus('error');
          return;
        }

        // Never lock out Step Debug based on a stale cold-start/focus capability snapshot.
        // Force-refresh /api/capabilities?refresh=true before deciding whether the host lacks g++/gdb.
        const checkSeq = ++debugSeqRef.current;
        setStatus('starting');
        const resolved = await resolveStepDebugCapabilities(
          activeFile.language,
          effectiveCapabilities,
          capabilitiesResolved
        );
        if (!mountedRef.current || debugSeqRef.current !== checkSeq) return;
        effectiveCapabilities = resolved.capabilities;
        availability = resolved.availability;
        if (resolved.refreshed && resolved.capabilities && resolved.capabilities !== capabilities) {
          onCapabilitiesRecovered?.(resolved.capabilities);
        }

        if (!availability.available) {
          precheckErrorRef.current = true;
          setError(availability.reason ?? 'Step debugging is unavailable.');
          setStatus('error');
          return;
        }
      }

      setStatus('starting');

      const allFiles = files.map((f) => ({
        name: f.path || f.name,
        content: f.id === activeFile.id ? activeFile.content : f.content,
      }));
      const entryName = activeFile.path || activeFile.name;
      if (!allFiles.some((f) => f.name === entryName)) {
        allFiles.push({ name: entryName, content: activeFile.content });
      }

      const connectSeq = debugSeqRef.current;
      const isCloudBackend = effectiveCapabilities?.hostingMode === 'docker';
      const maxConnectAttempts = isCloudBackend ? 2 : 1;

      const connectAttempt = (attempt: number) => {
        if (!mountedRef.current || debugSeqRef.current !== connectSeq) return;
        try {
          const ws = apiClient.createDebugWebSocket();
          let opened = false;
          wsRef.current = ws;

          ws.onopen = () => {
            if (wsRef.current !== ws || !mountedRef.current) {
              ws.close();
              return;
            }
            opened = true;
            ws.send(
              JSON.stringify({
                type: 'start',
                files: allFiles,
                entryFile: entryName,
                standard: activeFile.language === 'c' ? 'c17' : cppStandard,
                buildMode,
                stdin,
                breakpoints,
              })
            );
          };

          ws.onmessage = (event) => {
            if (wsRef.current !== ws) return;
            let msg: DebugWsServerMessage;
            try {
              msg = JSON.parse(String(event.data)) as DebugWsServerMessage;
            } catch {
              return;
            }

            switch (msg.type) {
              case 'started':
                setStatus((curr) => (curr === 'paused' || curr === 'waiting_stdin' ? curr : 'running'));
                break;
              case 'snapshot': {
                setSnapshots((prev) => {
                  const enriched = enrichSnapshotDeltas(prev[prev.length - 1], msg.snapshot);
                  const next = [...prev, enriched];
                  setCurrentStepIndex(next.length - 1);
                  return next;
                });
                setStatus('paused');
                break;
              }
              case 'stdout':
                if (msg.data) {
                  setStdout((prev) => appendCapped(prev, msg.data));
                }
                break;
              case 'stderr':
                if (msg.data) {
                  setStderr((prev) => appendCapped(prev, msg.data));
                }
                break;
              case 'waiting_stdin':
                setStatus('waiting_stdin');
                break;
              case 'exited':
                setIsPlaying(false);
                if (msg.message) {
                  setExitMessage(msg.message);
                }
                setStatus('ended');
                wsRef.current = null;
                ws.close();
                break;
              case 'error':
                setIsPlaying(false);
                setError(msg.message);
                if (Array.isArray(msg.diagnostics) && msg.diagnostics.length > 0) {
                  setDiagnostics(msg.diagnostics);
                }
                setStatus('error');
                wsRef.current = null;
                ws.close();
                break;
            }
          };

          ws.onerror = () => {
            if (wsRef.current !== ws) return;
            wsRef.current = null;
            // Retry once if the initial handshake drops during a cloud restart/cold start.
            if (!opened && attempt < maxConnectAttempts && mountedRef.current && debugSeqRef.current === connectSeq) {
              retryTimerRef.current = setTimeout(() => {
                retryTimerRef.current = null;
                connectAttempt(attempt + 1);
              }, 800);
              return;
            }
            setIsPlaying(false);
            setError(
              isCloudBackend
                ? 'Debug WebSocket connection failed while connecting to Cloud Docker. The server may be restarting or waking up — wait a few seconds and retry Step Debug.'
                : 'Debug WebSocket connection failed. Ensure native backend with GDB is running.'
            );
            setStatus('error');
          };

          ws.onclose = () => {
            if (wsRef.current === ws) {
              wsRef.current = null;
              setIsPlaying(false);
              setStatus((curr) =>
                curr === 'starting' || curr === 'running' || curr === 'paused' ? 'ended' : curr
              );
            }
          };
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to start debug session.');
          setStatus('error');
        }
      };

      connectAttempt(1);
    },
    [
      activeFile,
      breakpoints,
      buildMode,
      capabilities,
      capabilitiesResolved,
      closeSocket,
      cppStandard,
      files,
      onCapabilitiesRecovered,
      pseudocodeDialect,
    ]
  );

  const sendGdbCommand = useCallback(
    (type: 'step_over' | 'step_into' | 'step_out' | 'continue') => {
      if (isPseudocodeMode || !wsRef.current) {
        setCurrentStepIndex((idx) => {
          const max = Math.max(0, snapshotsRef.current.length - 1);
          if (type === 'continue') {
            setStatus('ended');
            return max;
          }
          const next = Math.min(max, idx + 1);
          if (next === max && idx === max) {
            setStatus('ended');
          }
          return next;
        });
        return;
      }

      if (currentStepIndex < snapshotsRef.current.length - 1) {
        setCurrentStepIndex((idx) => Math.min(snapshotsRef.current.length - 1, idx + 1));
        return;
      }

      if (wsRef.current.readyState === WebSocket.OPEN) {
        setStatus('running');
        wsRef.current.send(JSON.stringify({ type }));
      }
    },
    [currentStepIndex, isPseudocodeMode]
  );

  const stepOver = useCallback(async () => sendGdbCommand('step_over'), [sendGdbCommand]);
  const stepInto = useCallback(async () => sendGdbCommand('step_into'), [sendGdbCommand]);
  const stepOut = useCallback(async () => sendGdbCommand('step_out'), [sendGdbCommand]);
  const continueExec = useCallback(async () => sendGdbCommand('continue'), [sendGdbCommand]);

  const jumpToStep = useCallback((index: number) => {
    setIsPlaying(false);
    setCurrentStepIndex(() => {
      const max = Math.max(0, snapshotsRef.current.length - 1);
      return Math.max(0, Math.min(max, index));
    });
  }, []);

  const togglePlay = useCallback(() => {
    setIsPlaying((prev) => !prev);
  }, []);

  // Playback timer (VCR Play/Pause)
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => {
      if (currentStepIndex < snapshotsRef.current.length - 1) {
        setCurrentStepIndex((idx) => idx + 1);
      } else if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && status === 'paused') {
        setStatus('running');
        wsRef.current.send(JSON.stringify({ type: 'step_over' }));
      } else {
        setIsPlaying(false);
      }
    }, 550);
    return () => clearInterval(timer);
  }, [currentStepIndex, isPlaying, status]);

  const toggleBreakpoint = useCallback(
    (line: number) => {
      if (!activeFileKey) return;
      const prev = breakpointsRef.current;
      const next = prev.includes(line)
        ? prev.filter((l) => l !== line)
        : [...prev, line].sort((a, b) => a - b);
      breakpointsRef.current = next;
      setBreakpointsByFile((curr) => ({
        ...curr,
        [activeFileKey]: next,
      }));
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'set_breakpoints', lines: next }));
      }
    },
    [activeFileKey]
  );

  const sendDebugStdin = useCallback((data: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'stdin', data }));
      setStdout((prev) => appendCapped(prev, data));
      setStatus('running');
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      closeSocket();
    };
  }, [closeSocket]);

  const currentSnapshot = snapshots[currentStepIndex] ?? null;

  return {
    status,
    snapshots,
    currentStepIndex,
    currentSnapshot,
    breakpoints,
    isPlaying,
    error,
    diagnostics,
    exitMessage,
    stdout,
    stderr,
    startDebug,
    stepOver,
    stepInto,
    stepOut,
    continueExec,
    jumpToStep,
    togglePlay,
    toggleBreakpoint,
    sendDebugStdin,
    stopDebug,
    resetDebug,
  };
}

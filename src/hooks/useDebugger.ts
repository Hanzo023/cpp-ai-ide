import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BuildMode,
  CapabilitiesResponse,
  CppStandard,
  DebugFrame,
  DebugVariable,
  DebugWsServerMessage,
  PseudocodeDialectId,
  StepSnapshot,
  WorkspaceFile,
} from '@shared/types';
import * as apiClient from '@/services/apiClient';
import { runPseudocodeWorker } from '@/services/workerRunner';
import type { DebugStatus, UseDebuggerResult } from '@/types/workbench';

export interface UseDebuggerOptions {
  activeFile: WorkspaceFile | null;
  files: WorkspaceFile[];
  cppStandard: CppStandard;
  buildMode: BuildMode;
  pseudocodeDialect: PseudocodeDialectId;
  capabilities?: CapabilitiesResponse | null;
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
}: UseDebuggerOptions): UseDebuggerResult {
  const [status, setStatus] = useState<DebugStatus>('idle');
  const [snapshots, setSnapshots] = useState<StepSnapshot[]>([]);
  const [currentStepIndex, setCurrentStepIndex] = useState<number>(0);
  const [breakpoints, setBreakpoints] = useState<number[]>([]);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const snapshotsRef = useRef<StepSnapshot[]>(snapshots);
  snapshotsRef.current = snapshots;
  const mountedRef = useRef(true);
  const debugSeqRef = useRef(0);

  const isPseudocodeMode = activeFile?.language === 'pseudocode';

  const closeSocket = useCallback(() => {
    debugSeqRef.current += 1;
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
    setIsPlaying(false);
    setStatus('idle');
    setSnapshots([]);
    setCurrentStepIndex(0);
    setError(null);
  }, [closeSocket]);

  const stopDebug = useCallback(async () => {
    closeSocket();
    setIsPlaying(false);
    setStatus((prev) => (prev === 'idle' ? 'idle' : 'ended'));
  }, [closeSocket]);

  const startDebug = useCallback(
    async (stdin?: string) => {
      if (!activeFile) return;
      closeSocket();
      setIsPlaying(false);
      setError(null);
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
          setStatus('error');
          return;
        }
        const rawSteps = result.steps ?? [];
        const enriched: StepSnapshot[] = [];
        for (let i = 0; i < rawSteps.length; i += 1) {
          enriched.push(enrichSnapshotDeltas(enriched[i - 1], rawSteps[i]));
        }
        setSnapshots(enriched);
        setCurrentStepIndex(0);
        setStatus(enriched.length > 0 ? 'paused' : 'ended');
        return;
      }

      if (activeFile.language !== 'cpp' && activeFile.language !== 'c') {
        setError(`Step debugging is supported for C, C++, and Pseudocode (active: ${activeFile.language}).`);
        setStatus('error');
        return;
      }

      const backendOnline = capabilities !== null && capabilities.hostingMode !== 'browser-only';
      if (!backendOnline) {
        setError(
          'Offline / Standalone mode: C/C++ step debugging requires a GDB/MI backend. Set a Backend Server URL in Settings (or switch to Pseudocode to step-debug on-device).'
        );
        setStatus('error');
        return;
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

      try {
        const ws = apiClient.createDebugWebSocket();
        wsRef.current = ws;

        ws.onopen = () => {
          if (wsRef.current !== ws || !mountedRef.current) {
            ws.close();
            return;
          }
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
              setStatus('running');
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
            case 'waiting_stdin':
              setStatus('waiting_stdin');
              break;
            case 'exited':
              setIsPlaying(false);
              setStatus('ended');
              wsRef.current = null;
              ws.close();
              break;
            case 'error':
              setIsPlaying(false);
              setError(msg.message);
              setStatus('error');
              wsRef.current = null;
              ws.close();
              break;
          }
        };

        ws.onerror = () => {
          if (wsRef.current !== ws) return;
          wsRef.current = null;
          setIsPlaying(false);
          setError('Debug WebSocket connection failed. Ensure native backend with GDB is running.');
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
    },
    [activeFile, breakpoints, buildMode, capabilities, closeSocket, cppStandard, files, pseudocodeDialect]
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

  const toggleBreakpoint = useCallback((line: number) => {
    setBreakpoints((prev) => {
      const next = prev.includes(line)
        ? prev.filter((l) => l !== line)
        : [...prev, line].sort((a, b) => a - b);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'set_breakpoints', lines: next }));
      }
      return next;
    });
  }, []);

  const sendDebugStdin = useCallback((data: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'stdin', data }));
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

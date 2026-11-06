import React, { useState, useEffect, useRef } from 'react';
import {
  Layers,
  Database,
  ArrowRight,
  AlertCircle,
  CheckCircle,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Sparkles,
  Zap,
} from 'lucide-react';
import { MemorySnapshot, ExecutionStepSnapshot } from '../../types';

interface MemoryInspectorProps {
  memorySnapshot: MemorySnapshot | null;
  onStepChange?: (step: ExecutionStepSnapshot, stepIndex: number) => void;
  activeStepIndex?: number;
}

export const MemoryInspector: React.FC<MemoryInspectorProps> = ({
  memorySnapshot,
  onStepChange,
  activeStepIndex: externalStepIndex,
}) => {
  const steps = memorySnapshot?.executionSteps || [];
  const hasSteps = steps.length > 0;

  const [currentStepIdx, setCurrentStepIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const playTimerRef = useRef<any>(null);

  // Sync external step index if provided
  useEffect(() => {
    if (externalStepIndex !== undefined && externalStepIndex >= 0 && externalStepIndex < steps.length) {
      setCurrentStepIdx(externalStepIndex);
    }
  }, [externalStepIndex, steps.length]);

  // Reset or initialize step index on new snapshot
  useEffect(() => {
    if (hasSteps) {
      setCurrentStepIdx(0);
      setIsPlaying(false);
      if (onStepChange) {
        onStepChange(steps[0], 0);
      }
    }
  }, [memorySnapshot]);

  // Play/Pause timer auto-stepper
  useEffect(() => {
    if (isPlaying && hasSteps) {
      playTimerRef.current = setInterval(() => {
        setCurrentStepIdx((prev) => {
          if (prev >= steps.length - 1) {
            setIsPlaying(false);
            return prev;
          }
          const next = prev + 1;
          if (onStepChange) onStepChange(steps[next], next);
          return next;
        });
      }, 700);
    } else {
      if (playTimerRef.current) clearInterval(playTimerRef.current);
    }

    return () => {
      if (playTimerRef.current) clearInterval(playTimerRef.current);
    };
  }, [isPlaying, hasSteps, steps, onStepChange]);

  const goToStep = (index: number) => {
    if (!hasSteps) return;
    const clamped = Math.max(0, Math.min(steps.length - 1, index));
    setCurrentStepIdx(clamped);
    if (onStepChange) {
      onStepChange(steps[clamped], clamped);
    }
  };

  const handleFirstStep = () => {
    setIsPlaying(false);
    goToStep(0);
  };

  const handleStepBack = () => {
    setIsPlaying(false);
    goToStep(currentStepIdx - 1);
  };

  const handleStepForward = () => {
    setIsPlaying(false);
    goToStep(currentStepIdx + 1);
  };

  const handleLastStep = () => {
    setIsPlaying(false);
    goToStep(steps.length - 1);
  };

  const handleReset = () => {
    setIsPlaying(false);
    goToStep(0);
  };

  const togglePlay = () => {
    if (currentStepIdx >= steps.length - 1) {
      goToStep(0);
    }
    setIsPlaying(!isPlaying);
  };

  if (!memorySnapshot) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-ide-muted italic text-xs bg-ide-bg p-4 space-y-1">
        <div className="font-semibold text-ide-text">No active memory trace.</div>
        <div className="text-[11px] opacity-75">
          Click "Step Debug" or run your C++ program in Introspective VM to inspect live stack frames, variable addresses, and heap allocations.
        </div>
      </div>
    );
  }

  // Active step snapshot (time-travel mode) vs terminal snapshot
  const activeStep: ExecutionStepSnapshot | null = hasSteps ? steps[currentStepIdx] : null;
  const callStack = activeStep ? activeStep.callStackFrames : memorySnapshot.callStack;
  const heap = activeStep ? activeStep.heapAllocations : memorySnapshot.heap;
  const { errorMessage } = memorySnapshot;
  const unfreedCount = heap.filter((h) => !h.freed).length;

  return (
    <div className="flex flex-col h-full bg-ide-bg text-ide-text select-none text-xs font-mono overflow-auto p-3.5 space-y-3.5">
      {errorMessage && (
        <div className="flex items-center gap-2.5 p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 font-sans shadow-lg shadow-red-950/40">
          <AlertCircle size={16} className="text-red-400 flex-shrink-0" />
          <span className="font-semibold text-xs">{errorMessage}</span>
        </div>
      )}

      {/* PART 4: VISUALIZE EXECUTION TIME-TRAVEL SCRUBBER */}
      {hasSteps && (
        <div className="p-3 rounded-2xl bg-[#111726]/90 border border-cyan-500/30 shadow-lg space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1.5 font-bold text-xs text-white font-sans">
                <Sparkles size={14} className="text-cyan-400" />
                Time-Travel Visualizer
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                Step {currentStepIdx + 1} of {steps.length}
              </span>
            </div>

            {/* Variable Change Pill (e.g. i: 0 → 1) */}
            {activeStep?.variableChanges && activeStep.variableChanges.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {activeStep.variableChanges.map((ch, i) => (
                  <span
                    key={i}
                    className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-mono text-[10px] font-bold animate-in fade-in"
                  >
                    <Zap size={10} className="text-emerald-400" />
                    <span>{ch.name}: {String(ch.oldValue ?? 'init')} → {String(ch.newValue)}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Scrubber Controls & Slider */}
          <div className="flex items-center gap-2.5 pt-1">
            <div className="flex items-center gap-1 bg-[#090d16] p-1 rounded-xl border border-white/[0.08]">
              <button
                type="button"
                onClick={handleReset}
                title="Reset to beginning"
                className="p-1 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white transition"
              >
                <RotateCcw size={12} />
              </button>
              <button
                type="button"
                onClick={handleFirstStep}
                disabled={currentStepIdx === 0}
                title="First Step (⏮)"
                className="p-1 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white disabled:opacity-30 transition"
              >
                <SkipBack size={13} />
              </button>
              <button
                type="button"
                onClick={handleStepBack}
                disabled={currentStepIdx === 0}
                title="Previous Step (◀)"
                className="p-1 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white disabled:opacity-30 transition"
              >
                <ChevronLeft size={13} />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                title={isPlaying ? 'Pause' : 'Play auto-advance (⏯)'}
                className="p-1 px-2.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 transition"
              >
                {isPlaying ? <Pause size={13} /> : <Play size={13} fill="currentColor" />}
              </button>
              <button
                type="button"
                onClick={handleStepForward}
                disabled={currentStepIdx >= steps.length - 1}
                title="Next Step (▶)"
                className="p-1 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white disabled:opacity-30 transition"
              >
                <ChevronRight size={13} />
              </button>
              <button
                type="button"
                onClick={handleLastStep}
                disabled={currentStepIdx >= steps.length - 1}
                title="Last Step (⏭)"
                className="p-1 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white disabled:opacity-30 transition"
              >
                <SkipForward size={13} />
              </button>
            </div>

            {/* Range Scrubber Slider */}
            <input
              type="range"
              min={0}
              max={steps.length - 1}
              value={currentStepIdx}
              onChange={(e) => goToStep(parseInt(e.target.value, 10))}
              className="flex-1 h-1.5 bg-black/60 rounded-lg appearance-none cursor-pointer accent-cyan-400"
            />

            <span className="text-[11px] font-mono text-[#cbd5e1] font-semibold min-w-[55px] text-right">
              Line {activeStep?.line || memorySnapshot.currentLine}
            </span>
          </div>

          {/* Current Step Description */}
          {activeStep?.explanation && (
            <div className="text-[11px] text-cyan-200/90 font-mono bg-black/40 px-2.5 py-1 rounded-xl border border-white/[0.06] flex items-center justify-between">
              <span>{activeStep.explanation}</span>
              {activeStep.stdoutSoFar && (
                <span className="text-[10px] text-[#94a3b8] truncate max-w-xs font-sans">
                  stdout: "{activeStep.stdoutSoFar.replace(/\n/g, ' ')}"
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Grid: Call Stack & Heap Layout */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 flex-1">
        {/* CALL STACK FRAMES */}
        <div className="border border-white/[0.08] rounded-2xl bg-[#111726]/80 backdrop-blur-md p-3.5 flex flex-col">
          <div className="flex items-center justify-between border-b border-white/[0.07] pb-2 mb-2.5">
            <span className="font-bold text-white flex items-center gap-2 font-sans">
              <Layers size={14} className="text-cyan-400" />
              Call Stack Frames ({callStack.length})
            </span>
            <span className="text-[10px] text-[#8b949e] font-mono">Stack: High → Low</span>
          </div>

          <div className="space-y-3 flex-1 overflow-y-auto custom-scrollbar">
            {callStack.length > 1 && (
              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-purple-500/10 border border-purple-500/25 text-[11px] text-purple-300 font-mono">
                <span className="flex items-center gap-1.5">
                  <Sparkles size={12} className="text-purple-400 animate-pulse" />
                  <span>Recursion Call Stack: Depth {callStack.length}</span>
                </span>
                <span className="text-[10px] text-[#94a3b8]">
                  {callStack.map((f) => f.functionName).join(' ➔ ')}
                </span>
              </div>
            )}
            {callStack.length === 0 ? (
              <div className="text-[#8b949e] italic text-[11px] p-2">No active stack frames.</div>
            ) : (
              callStack.map((frame, idx) => (
                <div
                  key={idx}
                  className="border border-white/[0.07] rounded-xl bg-[#090d16]/90 p-3 space-y-2 shadow-sm"
                >
                  <div className="flex items-center justify-between text-xs font-sans">
                    <span className="font-bold text-cyan-400 flex items-center gap-1.5">
                      <span>{frame.functionName}</span>
                      {idx === callStack.length - 1 && (
                        <span className="text-[9px] uppercase px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-300 font-mono">
                          Active Frame
                        </span>
                      )}
                    </span>
                    <span className="text-[10px] text-[#8b949e] font-mono bg-[#111726] px-1.5 py-0.5 rounded border border-white/[0.06]">
                      Line {frame.line}
                    </span>
                  </div>

                  {/* Variables in Frame */}
                  <div className="space-y-1.5">
                    {frame.variables.length === 0 ? (
                      <div className="text-[#64748b] text-[10px] italic">No local variables</div>
                    ) : (
                      frame.variables.map((v, vIdx) => (
                        <div
                          key={vIdx}
                          className="flex items-center justify-between text-[11px] bg-[#111726] px-2.5 py-1.5 rounded-lg border border-white/[0.06]"
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-white font-bold">{v.name}</span>
                            <span className="text-[#8b949e] text-[10px]">({v.type})</span>
                          </div>

                          <div className="flex items-center gap-2.5">
                            {v.isPointer ? (
                              <span className="text-amber-400 flex items-center gap-1">
                                <span>{String(v.value)}</span>
                                {v.pointsTo && (
                                  <span className="flex items-center text-cyan-300 text-[10px] font-bold">
                                    <ArrowRight size={10} />
                                    {v.pointsTo}
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-emerald-400 font-semibold font-mono">
                                {Array.isArray(v.value)
                                  ? `[${v.value.join(', ')}]`
                                  : String(v.value)}
                              </span>
                            )}
                            <span className="text-[10px] text-[#8b949e] opacity-75 font-mono">
                              {v.address}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* HEAP MEMORY */}
        <div
          className={`border rounded-2xl backdrop-blur-md p-3.5 flex flex-col transition ${
            unfreedCount > 0
              ? 'border-red-500/40 bg-red-950/15 shadow-glow'
              : 'border-white/[0.08] bg-[#111726]/80'
          }`}
        >
          <div className="flex items-center justify-between border-b border-white/[0.07] pb-2 mb-2.5">
            <span className="font-bold text-white flex items-center gap-2 font-sans">
              <Database size={14} className="text-amber-400" />
              Dynamic Heap Memory ({heap.length} blocks)
            </span>
            {unfreedCount > 0 ? (
              <span className="text-[10px] text-red-400 font-bold flex items-center gap-1 font-sans animate-pulse">
                <AlertCircle size={12} /> {unfreedCount} Unfreed Leaks
              </span>
            ) : heap.length > 0 ? (
              <span className="text-[10px] text-emerald-400 font-semibold flex items-center gap-1 font-sans">
                <CheckCircle size={12} /> All Freed
              </span>
            ) : null}
          </div>

          <div className="space-y-2.5 flex-1 overflow-y-auto custom-scrollbar">
            {heap.length === 0 ? (
              <div className="text-[#8b949e] italic text-[11px] p-2">
                No dynamic memory allocated via 'new' or 'malloc'.
              </div>
            ) : (
              heap.map((block, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-xl border text-[11px] space-y-1.5 transition ${
                    block.freed
                      ? 'bg-[#090d16]/70 border-white/[0.06] text-[#8b949e] opacity-60'
                      : 'bg-red-500/10 border-red-500/30 text-red-300 shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white font-mono">{block.address}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-sans font-bold ${
                        block.freed
                          ? 'bg-white/[0.08] text-[#8b949e]'
                          : 'bg-red-500/25 text-red-300 border border-red-500/30'
                      }`}
                    >
                      {block.freed ? 'FREED' : 'UNFREED LEAK'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[10px] opacity-80">
                    <span>Type: {block.type}</span>
                    <span>Size: {block.size} element(s)</span>
                    <span>Allocated Line: {block.allocatedAtLine}</span>
                  </div>

                  <div className="pt-1 text-[11px] text-[#c9d1d9]">
                    Value:{' '}
                    <span className="font-semibold text-white font-mono">
                      {Array.isArray(block.value)
                        ? `[${block.value.join(', ')}]`
                        : String(block.value)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

import React from 'react';
import { Layers, Database, ArrowRight, AlertCircle, CheckCircle } from 'lucide-react';
import { MemorySnapshot } from '../../types';

interface MemoryInspectorProps {
  memorySnapshot: MemorySnapshot | null;
}

export const MemoryInspector: React.FC<MemoryInspectorProps> = ({ memorySnapshot }) => {
  if (!memorySnapshot) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-[#8b949e] italic text-xs bg-[#090d16] p-4 space-y-1">
        <div>No active memory trace.</div>
        <div className="text-[11px] opacity-75">Click "Step Debug" to inspect live stack frames, variable addresses, and heap allocations.</div>
      </div>
    );
  }

  const { callStack, heap, errorMessage } = memorySnapshot;
  const unfreedCount = heap.filter((h) => !h.freed).length;

  return (
    <div className="flex flex-col h-full bg-[#090d16] select-none text-xs font-mono overflow-auto p-3.5 space-y-4">
      {errorMessage && (
        <div className="flex items-center gap-2.5 p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 font-sans shadow-lg shadow-red-950/40">
          <AlertCircle size={16} className="text-red-400 flex-shrink-0" />
          <span className="font-semibold text-xs">{errorMessage}</span>
        </div>
      )}

      {/* Grid: Call Stack & Heap Layout */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* CALL STACK */}
        <div className="border border-white/[0.08] rounded-xl bg-[#111726]/80 backdrop-blur-md p-3.5 flex flex-col">
          <div className="flex items-center justify-between border-b border-white/[0.07] pb-2 mb-2.5">
            <span className="font-bold text-white flex items-center gap-2 font-sans">
              <Layers size={14} className="text-ide-accent" />
              Call Stack Frames ({callStack.length})
            </span>
            <span className="text-[10px] text-[#8b949e] font-mono">Stack Growth: High → Low</span>
          </div>

          <div className="space-y-3 flex-1 overflow-y-auto">
            {callStack.length === 0 ? (
              <div className="text-[#8b949e] italic text-[11px] p-2">No active stack frames.</div>
            ) : (
              callStack.map((frame, idx) => (
                <div
                  key={idx}
                  className="border border-white/[0.07] rounded-xl bg-[#090d16]/90 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs font-sans">
                    <span className="font-bold text-ide-accent">
                      {frame.functionName}
                    </span>
                    <span className="text-[10px] text-[#8b949e] font-mono bg-[#111726] px-1.5 py-0.5 rounded border border-white/[0.06]">
                      Line {frame.line}
                    </span>
                  </div>

                  {/* Variables */}
                  <div className="space-y-1.5">
                    {frame.variables.map((v, vIdx) => (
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
                            <span className="text-ide-warning flex items-center gap-1">
                              <span>{String(v.value)}</span>
                              {v.pointsTo && (
                                <span className="flex items-center text-ide-accent text-[10px] font-bold">
                                  <ArrowRight size={10} />
                                  {v.pointsTo}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-emerald-400 font-semibold">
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
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* HEAP MEMORY (Pulses red when leak detected) */}
        <div
          className={`border rounded-xl backdrop-blur-md p-3.5 flex flex-col transition ${
            unfreedCount > 0
              ? 'border-red-500/40 bg-red-950/15 shadow-glow'
              : 'border-white/[0.08] bg-[#111726]/80'
          }`}
        >
          <div className="flex items-center justify-between border-b border-white/[0.07] pb-2 mb-2.5">
            <span className="font-bold text-white flex items-center gap-2 font-sans">
              <Database size={14} className="text-ide-warning" />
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

          <div className="space-y-2.5 flex-1 overflow-y-auto">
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
                      : 'bg-red-500/10 border-red-500/30 text-red-300 shadow-sm animate-pulse-subtle'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white">{block.address}</span>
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
                    <span className="font-semibold text-white">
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

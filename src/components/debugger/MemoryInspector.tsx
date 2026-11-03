import React from 'react';
import { Layers, Database, ArrowRight, AlertCircle, CheckCircle } from 'lucide-react';
import { MemorySnapshot } from '../../types';

interface MemoryInspectorProps {
  memorySnapshot: MemorySnapshot | null;
}

export const MemoryInspector: React.FC<MemoryInspectorProps> = ({ memorySnapshot }) => {
  if (!memorySnapshot) {
    return (
      <div className="flex items-center justify-center h-full text-ide-muted italic text-xs bg-ide-bg p-4">
        Execute your program in the Introspective Engine to visualize Call Stack and Memory State.
      </div>
    );
  }

  const { callStack, heap, errorMessage } = memorySnapshot;
  const unfreedCount = heap.filter((h) => !h.freed).length;

  return (
    <div className="flex flex-col h-full bg-ide-bg select-none text-xs font-mono overflow-auto p-3 space-y-4">
      {errorMessage && (
        <div className="flex items-center gap-2 p-2.5 rounded bg-red-500/15 border border-red-500/30 text-red-400">
          <AlertCircle size={15} className="flex-shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Grid: Call Stack & Heap Layout */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* CALL STACK SECTION */}
        <div className="border border-ide-border rounded bg-ide-surface/60 p-3 flex flex-col">
          <div className="flex items-center justify-between border-b border-ide-border pb-2 mb-2">
            <span className="font-semibold text-ide-text flex items-center gap-1.5 font-sans">
              <Layers size={14} className="text-ide-accent" />
              Call Stack Frames ({callStack.length})
            </span>
            <span className="text-[10px] text-ide-muted">Stack Growth: High → Low</span>
          </div>

          <div className="space-y-3 flex-1 overflow-y-auto">
            {callStack.length === 0 ? (
              <div className="text-ide-muted italic text-[11px]">No active stack frames.</div>
            ) : (
              callStack.map((frame, idx) => (
                <div
                  key={idx}
                  className="border border-ide-border/80 rounded bg-ide-bg/80 p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-ide-accent">
                      {frame.functionName}
                    </span>
                    <span className="text-[10px] text-ide-muted">
                      Line: {frame.line}
                    </span>
                  </div>

                  {/* Variables in Frame */}
                  <div className="space-y-1 mt-1">
                    {frame.variables.map((v, vIdx) => (
                      <div
                        key={vIdx}
                        className="flex items-center justify-between text-[11px] bg-ide-surface px-2 py-1 rounded border border-ide-border/40"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-ide-text font-semibold">{v.name}</span>
                          <span className="text-ide-muted text-[10px]">({v.type})</span>
                        </div>

                        <div className="flex items-center gap-2">
                          {v.isPointer ? (
                            <span className="text-ide-warning flex items-center gap-1">
                              <span>{String(v.value)}</span>
                              {v.pointsTo && (
                                <span className="flex items-center text-ide-accent text-[10px]">
                                  <ArrowRight size={10} />
                                  {v.pointsTo}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-ide-success">
                              {Array.isArray(v.value)
                                ? `[${v.value.join(', ')}]`
                                : String(v.value)}
                            </span>
                          )}
                          <span className="text-[10px] text-ide-muted opacity-70">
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

        {/* HEAP MEMORY SECTION */}
        <div className="border border-ide-border rounded bg-ide-surface/60 p-3 flex flex-col">
          <div className="flex items-center justify-between border-b border-ide-border pb-2 mb-2">
            <span className="font-semibold text-ide-text flex items-center gap-1.5 font-sans">
              <Database size={14} className="text-ide-warning" />
              Dynamic Heap Memory ({heap.length} blocks)
            </span>
            {unfreedCount > 0 ? (
              <span className="text-[10px] text-red-400 font-bold flex items-center gap-1">
                <AlertCircle size={11} /> {unfreedCount} Unfreed Leaks
              </span>
            ) : heap.length > 0 ? (
              <span className="text-[10px] text-ide-success flex items-center gap-1">
                <CheckCircle size={11} /> All Freed
              </span>
            ) : null}
          </div>

          <div className="space-y-2 flex-1 overflow-y-auto">
            {heap.length === 0 ? (
              <div className="text-ide-muted italic text-[11px] p-2">
                No dynamic memory allocated via 'new' or 'malloc'.
              </div>
            ) : (
              heap.map((block, idx) => (
                <div
                  key={idx}
                  className={`p-2.5 rounded border text-[11px] space-y-1 ${
                    block.freed
                      ? 'bg-ide-bg/60 border-ide-border/50 text-ide-muted opacity-70'
                      : 'bg-yellow-500/10 border-yellow-500/30 text-yellow-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold">{block.address}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-sans font-semibold ${
                        block.freed
                          ? 'bg-ide-hover text-ide-muted'
                          : 'bg-yellow-500/20 text-yellow-400'
                      }`}
                    >
                      {block.freed ? 'FREED (delete)' : 'ALLOCATED (in-use)'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[10px]">
                    <span>Type: {block.type}</span>
                    <span>Size: {block.size} element(s)</span>
                    <span>Allocated at Line: {block.allocatedAtLine}</span>
                  </div>

                  <div className="pt-1 text-[11px] text-ide-text">
                    Value:{' '}
                    <span className="font-semibold">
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

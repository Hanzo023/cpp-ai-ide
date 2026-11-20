import React, { useState, useRef } from 'react';
import {
  FilePlus,
  FolderOpen,
  FolderDown,
  Radio,
  Zap,
} from 'lucide-react';
import { BackgroundBeams } from '../effects/BackgroundBeams';
import { ProjectFile } from '../../types';
import { parseDropEvent } from '../../utils/fileSystem';
import { POLYGLOT_STARTERS } from '../../config/languages';

interface EmptyWorkspaceCardProps {
  onNewFile: () => void;
  onOpenFiles?: () => void;
  onOpenLocalFolder: () => void;
  onOpenBridge: () => void;
  onFilesDropped?: (files: ProjectFile[]) => void;
  onSelectTemplate?: (templateCode: string, name: string) => void;
  isAdmin?: boolean;
}

export const EmptyWorkspaceCard: React.FC<EmptyWorkspaceCardProps> = ({
  onNewFile,
  onOpenFiles,
  onOpenLocalFolder,
  onOpenBridge,
  onFilesDropped,
  onSelectTemplate,
  isAdmin = false,
}) => {
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounterRef = useRef(0);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      setIsDraggingOver(false);
      dragCounterRef.current = 0;
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingOver) {
      setIsDraggingOver(true);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    dragCounterRef.current = 0;

    if (onFilesDropped) {
      const droppedFiles = await parseDropEvent(e.dataTransfer);
      if (droppedFiles.length > 0) {
        onFilesDropped(droppedFiles);
      }
    }
  };

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className="h-full w-full flex items-center justify-center p-4 sm:p-6 bg-ide-bg relative overflow-hidden select-none"
    >
      {/* Drag & Drop Glowing Glass Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-6 z-50 rounded-2xl border border-dashed border-cyan-500/40 bg-ide-surface/95 backdrop-blur-md flex flex-col items-center justify-center gap-3 text-cyan-200 pointer-events-none shadow-xl animate-in fade-in zoom-in-95 duration-150">
          <div className="w-14 h-14 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shadow-sm animate-bounce">
            <FolderDown size={28} />
          </div>
          <div className="text-center px-4">
            <span className="text-sm font-bold text-ide-text block">Drop Files or Folder to Open</span>
            <span className="text-xs text-cyan-400/80 font-mono mt-0.5 block">
              Supports .cpp, .h, .c, .py, .pseudo, .txt
            </span>
          </div>
        </div>
      )}

      {/* Subtle Background Beams */}
      <BackgroundBeams className="opacity-20 dark:opacity-30 pointer-events-none" />

      {/* Minimalist Launcher Container */}
      <div className="relative z-10 w-full max-w-md flex flex-col items-center animate-in fade-in zoom-in-95 duration-200">
        {/* Subtle Watermark & Title */}
        <div className="text-center space-y-1.5 mb-6">
          <div className="w-11 h-11 rounded-2xl bg-ide-surface border border-ide-border flex items-center justify-center mx-auto shadow-sm text-cyan-400">
            <Zap size={20} className="text-cyan-400" />
          </div>
          <h2 className="text-base font-semibold tracking-tight text-ide-text">
            C++ AI Studio
          </h2>
          <p className="text-xs text-ide-muted max-w-xs mx-auto leading-relaxed">
            Distraction-free compiler environment. Open files or pair bridge to start coding.
          </p>
        </div>

        {/* 3 Sleek Horizontal Action Rows (Cursor / Zed Style) */}
        <div className="w-full space-y-2 mb-5">
          {/* Action 1: New Source File */}
          <button
            type="button"
            onClick={onNewFile}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg border border-ide-border bg-ide-surface/60 hover:bg-ide-hover hover:border-cyan-500/40 transition-colors text-left group"
          >
            <div className="flex items-center gap-3">
              <FilePlus size={15} className="text-cyan-500 group-hover:scale-105 transition-transform" />
              <span className="text-xs font-medium text-ide-text">New Source File</span>
            </div>
            <kbd className="hidden sm:inline-block text-[10px] font-mono text-ide-muted bg-ide-bg px-2 py-0.5 rounded border border-ide-border">
              Ctrl+N
            </kbd>
          </button>

          {/* Action 2: Open File or Folder */}
          <button
            type="button"
            onClick={onOpenLocalFolder || onOpenFiles}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg border border-ide-border bg-ide-surface/60 hover:bg-ide-hover hover:border-blue-500/40 transition-colors text-left group"
          >
            <div className="flex items-center gap-3">
              <FolderOpen size={15} className="text-blue-500 group-hover:scale-105 transition-transform" />
              <span className="text-xs font-medium text-ide-text">Open File or Folder</span>
            </div>
            <kbd className="hidden sm:inline-block text-[10px] font-mono text-ide-muted bg-ide-bg px-2 py-0.5 rounded border border-ide-border">
              Ctrl+O
            </kbd>
          </button>

          {/* Action 3: Pair Local PC Bridge (Admin Only) */}
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenBridge}
              className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg border border-ide-border bg-ide-surface/60 hover:bg-ide-hover hover:border-emerald-500/40 transition-colors text-left group"
            >
              <div className="flex items-center gap-3">
                <Radio size={15} className="text-emerald-500 group-hover:scale-105 transition-transform" />
                <span className="text-xs font-medium text-ide-text">Pair Local PC Bridge</span>
              </div>
              <kbd className="hidden sm:inline-block text-[10px] font-mono text-ide-muted bg-ide-bg px-2 py-0.5 rounded border border-ide-border">
                Ctrl+Shift+B
              </kbd>
            </button>
          )}
        </div>

        {/* Compact Starter Template Chips */}
        <div className="flex items-center justify-center gap-2 flex-wrap">
          <span className="text-[11px] text-ide-muted">Starters:</span>
          <button
            type="button"
            onClick={() => {
              if (onSelectTemplate && POLYGLOT_STARTERS?.cpp) {
                onSelectTemplate(POLYGLOT_STARTERS.cpp, 'main.cpp');
              } else {
                onNewFile();
              }
            }}
            className="px-2.5 py-1 rounded-full text-[11px] font-mono border border-ide-border bg-ide-surface/80 hover:bg-ide-hover hover:border-cyan-500/40 text-ide-muted hover:text-cyan-400 transition-colors"
          >
            C++20 Starter
          </button>

          <button
            type="button"
            onClick={() => {
              if (onSelectTemplate && POLYGLOT_STARTERS?.pseudocode) {
                onSelectTemplate(POLYGLOT_STARTERS.pseudocode, 'main.pseudo');
              } else {
                onNewFile();
              }
            }}
            className="px-2.5 py-1 rounded-full text-[11px] font-mono border border-ide-border bg-ide-surface/80 hover:bg-ide-hover hover:border-amber-500/40 text-ide-muted hover:text-amber-400 transition-colors"
          >
            Pseudocode Starter
          </button>

          <button
            type="button"
            onClick={() => {
              if (onSelectTemplate && POLYGLOT_STARTERS?.python) {
                onSelectTemplate(POLYGLOT_STARTERS.python, 'main.py');
              } else {
                onNewFile();
              }
            }}
            className="px-2.5 py-1 rounded-full text-[11px] font-mono border border-ide-border bg-ide-surface/80 hover:bg-ide-hover hover:border-purple-500/40 text-ide-muted hover:text-purple-400 transition-colors"
          >
            Python Script
          </button>
        </div>
      </div>
    </div>
  );
};

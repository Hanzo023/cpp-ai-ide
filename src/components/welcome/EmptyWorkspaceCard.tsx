import React, { useState, useRef } from 'react';
import {
  FilePlus,
  FileUp,
  FolderOpen,
  FolderDown,
  Radio,
  Sparkles,
  Cpu,
  ShieldCheck,
  Zap,
  ArrowRight,
} from 'lucide-react';
import { BackgroundCubesGrid } from '../effects/BackgroundCubesGrid';
import { CardContainer, CardBody, CardItem } from '../effects/Card3D';
import { ProjectFile } from '../../types';
import { parseDropEvent } from '../../utils/fileSystem';

interface EmptyWorkspaceCardProps {
  onNewFile: () => void;
  onOpenFiles?: () => void;
  onOpenLocalFolder: () => void;
  onOpenBridge: () => void;
  onFilesDropped?: (files: ProjectFile[]) => void;
}

export const EmptyWorkspaceCard: React.FC<EmptyWorkspaceCardProps> = ({
  onNewFile,
  onOpenFiles,
  onOpenLocalFolder,
  onOpenBridge,
  onFilesDropped,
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
      className="h-full w-full flex items-center justify-center p-6 bg-ide-bg relative overflow-hidden select-none"
    >
      {/* Drag & Drop Glowing Glass Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-6 z-50 rounded-3xl border-2 border-dashed border-cyan-400 bg-ide-surface/95 backdrop-blur-md flex flex-col items-center justify-center gap-3 text-cyan-200 pointer-events-none shadow-[0_0_50px_rgba(6,182,212,0.45)] animate-in fade-in zoom-in-95 duration-150">
          <div className="w-16 h-16 rounded-2xl bg-cyan-500/20 border border-cyan-400/50 flex items-center justify-center text-cyan-500 dark:text-cyan-300 shadow-[0_0_25px_rgba(6,182,212,0.5)] animate-bounce">
            <FolderDown size={32} />
          </div>
          <div className="text-center px-4">
            <span className="text-base font-bold text-ide-text block">Drop C/C++ Files or Folder to Open</span>
            <span className="text-xs text-cyan-600 dark:text-cyan-300/80 font-mono mt-1 block">
              Supports .cpp, .h, .hpp, .c, .txt, .json
            </span>
          </div>
        </div>
      )}

      {/* 1. 3D Isometric Cube Grid with Wave Physics */}
      <BackgroundCubesGrid
        cubeSpacing={46}
        cubeScale={0.88}
        className="opacity-75"
      />

      {/* 2. Ambient Refractive Glow Orbs */}
      <div className="absolute -top-20 left-1/4 w-[420px] h-[420px] bg-gradient-to-tr from-cyan-500/15 via-indigo-500/10 to-transparent rounded-full blur-[110px] pointer-events-none" />
      <div className="absolute -bottom-20 right-1/4 w-[400px] h-[400px] bg-gradient-to-br from-purple-500/10 via-blue-500/10 to-transparent rounded-full blur-[110px] pointer-events-none" />

      {/* 3. Liquid Glass Center Card */}
      <div className="relative z-10 max-w-2xl w-full rounded-3xl bg-white/85 dark:bg-[#090d1a]/85 border border-slate-200/80 dark:border-white/[0.12] backdrop-blur-2xl p-8 shadow-[0_24px_60px_rgba(15,23,42,0.12),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.18)]">
        {/* Glow corner accents */}
        <div className="absolute top-0 right-0 w-36 h-36 bg-cyan-400/10 rounded-full blur-2xl pointer-events-none" />

        <div className="text-center space-y-2 mb-8">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/25 text-cyan-600 dark:text-cyan-300 text-xs font-mono mb-2 shadow-[0_0_15px_rgba(6,182,212,0.15)]">
            <Sparkles size={12} className="animate-pulse" />
            <span>Clean Slate Workspace</span>
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Welcome to C++ AI Studio
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#94a3b8] max-w-md mx-auto leading-relaxed">
            Distraction-free compiler environment. Open files, mount a folder, or drop files anywhere to start coding.
          </p>
        </div>

        {/* 4. Action Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
          {/* Action 1: New Blank C++ File */}
          <CardContainer
            containerClassName="w-full"
            className="w-full cursor-pointer"
            onClick={onNewFile}
          >
            <CardBody className="w-full flex flex-col items-center text-center p-4 rounded-2xl bg-slate-50/80 dark:bg-white/[0.03] hover:bg-cyan-50 dark:hover:bg-cyan-500/[0.08] border border-slate-200 dark:border-white/[0.08] hover:border-cyan-400/40 transition duration-200 shadow-lg shadow-black/5 dark:shadow-black/40 group">
              <CardItem
                translateZ={35}
                className="w-12 h-12 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-600 dark:text-cyan-300 mb-3 group-hover:scale-110 transition duration-200"
              >
                <FilePlus size={22} />
              </CardItem>
              <CardItem translateZ={25} as="h3" className="text-sm font-semibold text-slate-800 dark:text-white mb-1 group-hover:text-cyan-600 dark:group-hover:text-cyan-200">
                New File
              </CardItem>
              <CardItem translateZ={15} as="p" className="text-[11px] text-slate-500 dark:text-[#94a3b8] leading-relaxed">
                Create a fresh empty file or minimal C++ skeleton.
              </CardItem>
              <CardItem translateZ={20} className="mt-3 text-[10px] text-cyan-600 dark:text-cyan-400 font-mono flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
                <span>Create</span>
                <ArrowRight size={10} />
              </CardItem>
            </CardBody>
          </CardContainer>

          {/* Action 2: Open Local File / Folder (Universal Native / Fallback) */}
          <CardContainer
            containerClassName="w-full"
            className="w-full cursor-pointer"
            onClick={onOpenLocalFolder}
          >
            <CardBody className="w-full flex flex-col items-center text-center p-4 rounded-2xl bg-slate-50/80 dark:bg-white/[0.03] hover:bg-blue-50 dark:hover:bg-blue-500/[0.08] border border-slate-200 dark:border-white/[0.08] hover:border-blue-400/40 transition duration-200 shadow-lg shadow-black/5 dark:shadow-black/40 group">
              <CardItem
                translateZ={35}
                className="w-12 h-12 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-600 dark:text-blue-300 mb-3 group-hover:scale-110 transition duration-200"
              >
                <FolderOpen size={22} />
              </CardItem>
              <CardItem translateZ={25} as="h3" className="text-sm font-semibold text-slate-800 dark:text-white mb-1 group-hover:text-blue-600 dark:group-hover:text-blue-200">
                Open Folder / File
              </CardItem>
              <CardItem translateZ={15} as="p" className="text-[11px] text-slate-500 dark:text-[#94a3b8] leading-relaxed">
                Mount local folder or files with universal cross-browser support.
              </CardItem>
              <CardItem translateZ={20} className="mt-3 text-[10px] text-blue-600 dark:text-blue-400 font-mono flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
                <span>Open</span>
                <ArrowRight size={10} />
              </CardItem>
            </CardBody>
          </CardContainer>

          {/* Action 3: Pair Reverse WebSocket Bridge */}
          <CardContainer
            containerClassName="w-full"
            className="w-full cursor-pointer"
            onClick={onOpenBridge}
          >
            <CardBody className="w-full flex flex-col items-center text-center p-4 rounded-2xl bg-slate-50/80 dark:bg-white/[0.03] hover:bg-emerald-50 dark:hover:bg-emerald-500/[0.08] border border-slate-200 dark:border-white/[0.08] hover:border-emerald-400/40 transition duration-200 shadow-lg shadow-black/5 dark:shadow-black/40 group">
              <CardItem
                translateZ={35}
                className="w-12 h-12 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-300 mb-3 group-hover:scale-110 transition duration-200"
              >
                <Radio size={22} />
              </CardItem>
              <CardItem translateZ={25} as="h3" className="text-sm font-semibold text-slate-800 dark:text-white mb-1 group-hover:text-emerald-600 dark:group-hover:text-emerald-200">
                Pair Bridge
              </CardItem>
              <CardItem translateZ={15} as="p" className="text-[11px] text-slate-500 dark:text-[#94a3b8] leading-relaxed">
                Connect your PC's compiler &amp; disk via reverse tunnel.
              </CardItem>
              <CardItem translateZ={20} className="mt-3 text-[10px] text-emerald-600 dark:text-emerald-400 font-mono flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
                <span>Pair</span>
                <ArrowRight size={10} />
              </CardItem>
            </CardBody>
          </CardContainer>
        </div>

        {/* Feature Highlights */}
        <div className="border-t border-slate-200 dark:border-white/[0.08] pt-4 grid grid-cols-3 gap-2 text-center text-[11px] text-slate-500 dark:text-[#64748b]">
          <div className="flex items-center justify-center gap-1.5">
            <Cpu size={13} className="text-purple-500 dark:text-purple-400" />
            <span>Introspective VM</span>
          </div>
          <div className="flex items-center justify-center gap-1.5">
            <Zap size={13} className="text-cyan-500 dark:text-cyan-400" />
            <span>Drag &amp; Drop Anywhere</span>
          </div>
          <div className="flex items-center justify-center gap-1.5">
            <ShieldCheck size={13} className="text-emerald-500 dark:text-emerald-400" />
            <span>Encrypted Vault</span>
          </div>
        </div>
      </div>
    </div>
  );
};

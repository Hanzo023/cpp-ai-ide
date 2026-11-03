import React from 'react';
import {
  FilePlus,
  FolderOpen,
  Radio,
  Sparkles,
  Terminal,
  Cpu,
  ShieldCheck,
  Zap,
} from 'lucide-react';

interface EmptyWorkspaceCardProps {
  onNewFile: () => void;
  onOpenLocalFolder: () => void;
  onOpenBridge: () => void;
}

export const EmptyWorkspaceCard: React.FC<EmptyWorkspaceCardProps> = ({
  onNewFile,
  onOpenLocalFolder,
  onOpenBridge,
}) => {
  return (
    <div className="h-full w-full flex items-center justify-center p-6 bg-[#050811] relative overflow-hidden select-none">
      {/* Background ambient lighting */}
      <div className="absolute top-1/4 left-1/3 w-96 h-96 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/3 w-96 h-96 bg-purple-500/10 rounded-full blur-3xl pointer-events-none" />

      {/* Liquid Glass Card */}
      <div className="relative z-10 max-w-xl w-full rounded-3xl bg-white/[0.03] border border-white/[0.1] backdrop-blur-2xl p-8 shadow-[0_20px_50px_rgba(0,0,0,0.6)]">
        {/* Glow corner accents */}
        <div className="absolute top-0 right-0 w-32 h-32 bg-cyan-400/10 rounded-full blur-2xl pointer-events-none" />

        <div className="text-center space-y-2 mb-8">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/20 text-cyan-300 text-xs font-mono mb-2">
            <Sparkles size={12} />
            <span>Clean Slate Workspace</span>
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-white">
            Welcome to C++ AI Studio
          </h2>
          <p className="text-sm text-[#94a3b8] max-w-md mx-auto">
            Zero preloaded clutter. Choose how you want to start your development session.
          </p>
        </div>

        {/* 3 Quick Start Action Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 mb-8">
          {/* Action 1: New Blank C++ File */}
          <button
            onClick={onNewFile}
            className="group flex flex-col items-center text-center p-4 rounded-2xl bg-white/[0.02] hover:bg-cyan-500/[0.08] border border-white/[0.08] hover:border-cyan-400/40 transition duration-200 cursor-pointer shadow-sm hover:shadow-[0_0_20px_rgba(6,182,212,0.15)] active:scale-98"
          >
            <div className="w-12 h-12 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-300 mb-3 group-hover:scale-110 transition duration-200">
              <FilePlus size={22} />
            </div>
            <h3 className="text-sm font-semibold text-white mb-1 group-hover:text-cyan-200">
              New File
            </h3>
            <p className="text-[11px] text-[#94a3b8] leading-relaxed">
              Create a fresh empty file or minimal C++ skeleton.
            </p>
          </button>

          {/* Action 2: Open Local File / Folder (Native Browser FSA API) */}
          <button
            onClick={onOpenLocalFolder}
            className="group flex flex-col items-center text-center p-4 rounded-2xl bg-white/[0.02] hover:bg-blue-500/[0.08] border border-white/[0.08] hover:border-blue-400/40 transition duration-200 cursor-pointer shadow-sm hover:shadow-[0_0_20px_rgba(59,130,246,0.15)] active:scale-98"
          >
            <div className="w-12 h-12 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-300 mb-3 group-hover:scale-110 transition duration-200">
              <FolderOpen size={22} />
            </div>
            <h3 className="text-sm font-semibold text-white mb-1 group-hover:text-blue-200">
              Open Local Folder
            </h3>
            <p className="text-[11px] text-[#94a3b8] leading-relaxed">
              Mount files directly from your PC with zero installs (FSA API).
            </p>
          </button>

          {/* Action 3: Pair Reverse WebSocket Bridge */}
          <button
            onClick={onOpenBridge}
            className="group flex flex-col items-center text-center p-4 rounded-2xl bg-white/[0.02] hover:bg-emerald-500/[0.08] border border-white/[0.08] hover:border-emerald-400/40 transition duration-200 cursor-pointer shadow-sm hover:shadow-[0_0_20px_rgba(16,185,129,0.15)] active:scale-98"
          >
            <div className="w-12 h-12 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-300 mb-3 group-hover:scale-110 transition duration-200">
              <Radio size={22} />
            </div>
            <h3 className="text-sm font-semibold text-white mb-1 group-hover:text-emerald-200">
              Pair Local Bridge
            </h3>
            <p className="text-[11px] text-[#94a3b8] leading-relaxed">
              Connect to your local machine compiler and file tree via WebSocket.
            </p>
          </button>
        </div>

        {/* Feature Highlights */}
        <div className="border-t border-white/[0.08] pt-4 grid grid-cols-3 gap-2 text-center text-[11px] text-[#64748b]">
          <div className="flex items-center justify-center gap-1.5">
            <Cpu size={13} className="text-purple-400" />
            <span>Introspective VM</span>
          </div>
          <div className="flex items-center justify-center gap-1.5">
            <Zap size={13} className="text-cyan-400" />
            <span>Warp Autocomplete</span>
          </div>
          <div className="flex items-center justify-center gap-1.5">
            <ShieldCheck size={13} className="text-emerald-400" />
            <span>Encrypted Vault</span>
          </div>
        </div>
      </div>
    </div>
  );
};
import React, { useState, useEffect } from 'react';
import {
  Terminal,
  Layers,
  Network,
  AlertTriangle,
  Copy,
  Check,
  RotateCcw,
  Clock,
  HardDrive,
  FileText,
  Terminal as CliIcon,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ExecutionResult } from '../../types';
import {
  LiquidGlassWaterline,
  NimbusIcons,
  LiquidNavItem,
  getBubbleSoundEnabled,
  setBubbleSoundEnabled,
} from '../navbar/LiquidNavbar';

export type DockTab = 'console' | 'visualize' | 'ast' | 'memory' | 'problems';

interface UnifiedDockHeaderProps {
  activeTab: DockTab;
  onChangeTab: (tab: DockTab) => void;
  isRunning: boolean;
  isWaitingForInput: boolean;
  errorCount: number;
  warningCount: number;
  hasMemorySteps: boolean;
  showStdinDrawer: boolean;
  onToggleStdinDrawer: () => void;
  hasStdinContent: boolean;
  showWarpCli: boolean;
  onToggleWarpCli: () => void;
  onCopyOutput: () => void;
  isCopied: boolean;
  onClear: () => void;
  executionResult: ExecutionResult | null;
}

const DOCK_TABS: DockTab[] = ['console', 'visualize', 'ast', 'memory', 'problems'];

export const UnifiedDockHeader: React.FC<UnifiedDockHeaderProps> = ({
  activeTab,
  onChangeTab,
  isRunning,
  isWaitingForInput,
  errorCount,
  warningCount,
  hasMemorySteps,
  showStdinDrawer,
  onToggleStdinDrawer,
  hasStdinContent,
  showWarpCli,
  onToggleWarpCli,
  onCopyOutput,
  isCopied,
  onClear,
  executionResult,
}) => {
  const [bubbleSound, setBubbleSound] = useState<boolean>(getBubbleSoundEnabled);

  useEffect(() => {
    const handleSfxChange = (e: any) => {
      if (typeof e.detail === 'boolean') {
        setBubbleSound(e.detail);
      } else {
        setBubbleSound(getBubbleSoundEnabled());
      }
    };
    window.addEventListener('cpp_ide_bubble_sfx_changed', handleSfxChange);
    return () => window.removeEventListener('cpp_ide_bubble_sfx_changed', handleSfxChange);
  }, []);

  const handleToggleBubbleSound = () => {
    const next = !bubbleSound;
    setBubbleSound(next);
    setBubbleSoundEnabled(next);
  };

  const activeIndex = Math.max(0, DOCK_TABS.indexOf(activeTab));

  const dockItems: LiquidNavItem[] = [
    {
      id: 'console',
      label: 'Terminal & stdin',
      icon: NimbusIcons.home,
      fx: 'wave',
    },
    {
      id: 'visualize',
      label: 'Visualize Execution',
      icon: NimbusIcons.drop,
      fx: 'glow',
    },
    {
      id: 'ast',
      label: 'Compiler AST & Tokens',
      icon: NimbusIcons.globe,
      fx: 'spin',
    },
    {
      id: 'memory',
      label: 'Memory Heap & Stack',
      icon: NimbusIcons.plane,
      fx: 'drop',
    },
    {
      id: 'problems',
      label:
        errorCount > 0
          ? `Problems (${errorCount})`
          : warningCount > 0
          ? `Problems (${warningCount})`
          : 'Problems',
      icon: NimbusIcons.user,
      fx: 'pop',
    },
  ];

  return (
    <div className="flex items-center justify-between px-3 py-1.5 bg-[#0b101b]/95 border-b border-white/[0.08] text-xs select-none relative z-10 overflow-x-auto">
      {/* 1. Liquid Glass Navigation Pill mounted directly in bottom dock */}
      <div className="flex items-center gap-2">
        <LiquidGlassWaterline
          items={dockItems}
          active={activeIndex}
          onChange={(index, item) => {
            const selectedTab = (item.id as DockTab) || DOCK_TABS[index] || 'console';
            onChangeTab(selectedTab);
          }}
          tone="dark"
          sound={bubbleSound}
        />

        {/* Compact 🔊 / 🔇 Bubble Sound Mute Button */}
        <button
          type="button"
          onClick={handleToggleBubbleSound}
          className={`p-1.5 rounded-xl border transition shadow-sm ${
            bubbleSound
              ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/20'
              : 'bg-white/[0.02] border-white/[0.06] text-[#64748b] hover:text-white'
          }`}
          title={
            bubbleSound
              ? 'Bubble sound effect enabled (click to mute)'
              : 'Bubble sound effect muted (click to enable)'
          }
        >
          {bubbleSound ? <Volume2 size={13} className="text-cyan-400" /> : <VolumeX size={13} />}
        </button>

        {/* Live waiting for input indicator */}
        {isWaitingForInput && (
          <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-amber-500/20 text-amber-300 border border-amber-400/40 animate-pulse font-mono font-bold">
            cin ↵
          </span>
        )}

        {/* Live running spinner indicator */}
        {isRunning && !isWaitingForInput && (
          <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping ml-0.5" />
        )}
      </div>

      {/* 2. Right-Aligned Utilities & Telemetry Pill */}
      <div className="flex items-center gap-2">
        {/* Execution Metric Pill */}
        {executionResult && (
          <div className="hidden sm:flex items-center gap-1.5 text-[10px] font-mono text-[#94a3b8]">
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06] text-[#e2e8f0]">
              <Clock size={10} className="text-cyan-400" />
              {executionResult.executionTimeMs}ms
            </span>
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06] text-[#e2e8f0]">
              <HardDrive size={10} className="text-indigo-400" />
              {executionResult.peakMemoryKb || 220} KB
            </span>
            <span
              className={`flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                executionResult.exitCode === 0
                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                  : 'bg-red-500/10 border-red-500/20 text-red-400'
              }`}
            >
              exit: {executionResult.exitCode}
            </span>
          </div>
        )}

        {/* Batch stdin Drawer Toggle */}
        <button
          type="button"
          onClick={onToggleStdinDrawer}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-mono transition border ${
            showStdinDrawer || hasStdinContent
              ? 'bg-purple-500/20 text-purple-300 border-purple-400/40'
              : 'bg-white/[0.02] border-white/[0.06] text-[#94a3b8] hover:text-white'
          }`}
          title="Toggle Pre-fill Batch stdin drawer"
        >
          <FileText size={11} />
          <span className="hidden md:inline">Batch stdin</span>
          {hasStdinContent && <span className="w-1.5 h-1.5 rounded-full bg-purple-400" />}
        </button>

        {/* Warp CLI Toggle */}
        <button
          type="button"
          onClick={onToggleWarpCli}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-mono transition border ${
            showWarpCli
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
              : 'bg-white/[0.02] border-white/[0.06] text-[#94a3b8] hover:text-white'
          }`}
          title="Toggle Warp CLI terminal input"
        >
          <CliIcon size={11} />
          <span className="hidden md:inline">Warp CLI</span>
        </button>

        {/* Copy Output Button */}
        <button
          type="button"
          onClick={onCopyOutput}
          className="flex items-center gap-1 p-1 px-2 rounded-lg hover:bg-white/[0.06] text-[#94a3b8] hover:text-white transition text-[11px] font-mono border border-transparent hover:border-white/[0.06]"
          title="Copy output"
        >
          {isCopied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
          <span className="hidden lg:inline">{isCopied ? 'Copied' : 'Copy'}</span>
        </button>

        {/* Clear Output Button */}
        <button
          type="button"
          onClick={onClear}
          className="flex items-center gap-1 p-1 px-2 rounded-lg hover:bg-white/[0.06] text-[#94a3b8] hover:text-white transition text-[11px] font-mono border border-transparent hover:border-white/[0.06]"
          title="Clear console output"
        >
          <RotateCcw size={12} />
          <span className="hidden lg:inline">Clear</span>
        </button>
      </div>
    </div>
  );
};

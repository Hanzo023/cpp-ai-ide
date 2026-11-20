import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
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
  NimbusIcons,
  LiquidNavItem,
  getBubbleSoundEnabled,
  setBubbleSoundEnabled,
  playBubblePop,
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
  theme?: 'dark' | 'light';
  language?: string;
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
  theme = 'dark',
  language,
}) => {
  const [bubbleSound, setBubbleSound] = useState<boolean>(getBubbleSoundEnabled);
  const [activeTheme, setActiveTheme] = useState<'dark' | 'light'>(theme);

  useEffect(() => {
    setActiveTheme(theme);
  }, [theme]);

  useEffect(() => {
    const handleThemeChange = (e: any) => {
      if (e.detail && (e.detail === 'dark' || e.detail === 'light')) {
        setActiveTheme(e.detail);
      }
    };
    window.addEventListener('cpp_studio_theme_changed', handleThemeChange);
    return () => window.removeEventListener('cpp_studio_theme_changed', handleThemeChange);
  }, []);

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

  const dockItems: { id: DockTab; label: string; shortLabel: string; icon: React.ReactNode; fx: string }[] = [
    {
      id: 'console',
      label: 'Terminal & stdin',
      shortLabel: 'Terminal',
      icon: NimbusIcons.home,
      fx: 'wave',
    },
    {
      id: 'visualize',
      label: 'Visualize',
      shortLabel: 'Visual',
      icon: NimbusIcons.drop,
      fx: 'glow',
    },
    {
      id: 'ast',
      label: 'AST',
      shortLabel: 'AST',
      icon: NimbusIcons.globe,
      fx: 'spin',
    },
    {
      id: 'memory',
      label: 'Memory',
      shortLabel: 'Memory',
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
      shortLabel:
        errorCount > 0
          ? `Err (${errorCount})`
          : warningCount > 0
          ? `Warn (${warningCount})`
          : 'Issues',
      icon: NimbusIcons.user,
      fx: 'pop',
    },
  ];

  return (
    <div className="flex items-center justify-between px-2 sm:px-3 py-1.5 bg-ide-header/95 dark:bg-[#0b101b]/95 border-b border-ide-border text-xs select-none relative z-10 overflow-x-auto custom-scrollbar touch-pan-x gap-1.5 sm:gap-2 min-w-0">
      {/* 1. Liquid Glass Sliding Capsule Dock Tabs (Framer Motion Spring Physics) */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <div className="relative flex items-center bg-ide-surface/90 border border-ide-border rounded-xl p-0.5 shadow-sm specular-rim">
          {dockItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChangeTab(item.id as DockTab);
                  playBubblePop();
                }}
                className={`relative z-10 flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 rounded-lg text-xs font-medium transition-colors shrink-0 ${
                  isActive ? 'text-ide-text font-semibold' : 'text-ide-muted hover:text-ide-text'
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="dock-capsule-active"
                    className="absolute inset-0 bg-ide-hover/90 dark:bg-white/[0.08] border border-ide-border rounded-lg shadow-sm"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-1 sm:gap-1.5">
                  <span className="text-ide-muted">{item.icon}</span>
                  <span className="hidden sm:inline">{item.label}</span>
                  <span className="sm:hidden">{item.shortLabel}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Compact Bubble Sound Mute Button */}
        <button
          type="button"
          onClick={handleToggleBubbleSound}
          className={`p-1.5 rounded-lg border transition shadow-sm ${
            bubbleSound
              ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/20'
              : 'bg-ide-surface/60 border-ide-border text-ide-muted hover:text-ide-text'
          }`}
          title={
            bubbleSound
              ? 'Bubble sound effect enabled (click to mute)'
              : 'Bubble sound effect muted (click to enable)'
          }
        >
          {bubbleSound ? <Volume2 size={13} className="text-cyan-500 dark:text-cyan-400" /> : <VolumeX size={13} />}
        </button>

        {/* Live waiting for input indicator */}
        {isWaitingForInput && (
          <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-400/40 animate-pulse font-mono font-bold">
            {language === 'pseudocode' ? 'INPUT ↵' : language === 'cpp' || language === 'c' ? 'cin ↵' : 'stdin ↵'}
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
          <div className="hidden sm:flex items-center gap-1.5 text-[10px] font-mono text-ide-muted">
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-ide-surface border border-ide-border text-ide-text">
              <Clock size={10} className="text-cyan-500 dark:text-cyan-400" />
              {executionResult.executionTimeMs}ms
            </span>
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-ide-surface border border-ide-border text-ide-text">
              <HardDrive size={10} className="text-indigo-500 dark:text-indigo-400" />
              {executionResult.peakMemoryKb || 220} KB
            </span>
            <span
              className={`flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                executionResult.exitCode === 0
                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                  : 'bg-red-500/10 border-red-500/20 text-red-600 dark:text-red-400'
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
          className={`flex items-center gap-1 p-1.5 sm:px-2 sm:py-1 rounded-lg text-[11px] font-mono transition border min-h-[30px] min-w-[30px] justify-center ${
            showStdinDrawer || hasStdinContent
              ? 'bg-purple-500/20 text-purple-700 dark:text-purple-300 border-purple-400/40'
              : 'bg-ide-surface/60 border-ide-border text-ide-muted hover:text-ide-text'
          }`}
          title="Toggle Pre-fill Batch stdin drawer"
        >
          <FileText size={12} />
          <span className="hidden md:inline">Batch stdin</span>
          {hasStdinContent && <span className="w-1.5 h-1.5 rounded-full bg-purple-400" />}
        </button>

        {/* Warp CLI Toggle */}
        <button
          type="button"
          onClick={onToggleWarpCli}
          className={`flex items-center gap-1 p-1.5 sm:px-2 sm:py-1 rounded-lg text-[11px] font-mono transition border min-h-[30px] min-w-[30px] justify-center ${
            showWarpCli
              ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border-cyan-400/40'
              : 'bg-ide-surface/60 border-ide-border text-ide-muted hover:text-ide-text'
          }`}
          title="Toggle Warp CLI terminal input"
        >
          <CliIcon size={12} />
          <span className="hidden md:inline">Warp CLI</span>
        </button>

        {/* Copy Output Button */}
        <button
          type="button"
          onClick={onCopyOutput}
          className="flex items-center gap-1 p-1.5 sm:px-2 rounded-lg hover:bg-ide-hover text-ide-muted hover:text-ide-text transition text-[11px] font-mono border border-transparent hover:border-ide-border min-h-[30px] min-w-[30px] justify-center"
          title="Copy output"
        >
          {isCopied ? <Check size={12} className="text-emerald-500 dark:text-emerald-400" /> : <Copy size={12} />}
          <span className="hidden lg:inline">{isCopied ? 'Copied' : 'Copy'}</span>
        </button>

        {/* Clear Output Button */}
        <button
          type="button"
          onClick={onClear}
          className="flex items-center gap-1 p-1.5 sm:px-2 rounded-lg hover:bg-ide-hover text-ide-muted hover:text-ide-text transition text-[11px] font-mono border border-transparent hover:border-ide-border min-h-[30px] min-w-[30px] justify-center"
          title="Clear console output"
        >
          <RotateCcw size={12} />
          <span className="hidden lg:inline">Clear</span>
        </button>
      </div>
    </div>
  );
};

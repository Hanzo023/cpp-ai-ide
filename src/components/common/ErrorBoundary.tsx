import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertOctagon, RotateCcw, RefreshCw, Wrench, ShieldCheck } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  repairedMessage?: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[C++ AI Studio Runtime Exception Caught]:', error, errorInfo);
    this.setState({ error, errorInfo });
  }

  private handleAutoRepairAndReset = () => {
    try {
      // Clear all potentially corrupted workspace state keys
      const keysToClean = [
        'cpp_ide_agent_settings',
        'cpp_ide_vault_key',
        'cpp_ide_vault_endpoint',
        'cpp_ide_files',
        'cpp_ide_active_file',
        'cpp_ide_chat_history',
        'cpp_ide_tunnel_completed'
      ];
      keysToClean.forEach((k) => localStorage.removeItem(k));
      sessionStorage.clear();
      this.setState({ repairedMessage: 'State repaired! Reloading workspace...' });
      setTimeout(() => {
        window.location.reload();
      }, 500);
    } catch {
      window.location.reload();
    }
  };

  private handleTryAgain = () => {
    this.setState({ hasError: false, error: null, errorInfo: null, repairedMessage: undefined });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-[100dvh] w-full max-w-[100vw] bg-[#060911] text-[#e2e8f0] p-6 font-sans">
          <div className="max-w-xl w-full liquid-glass border border-red-500/30 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 border-b border-white/[0.08] pb-4">
              <div className="w-11 h-11 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400 flex-shrink-0">
                <AlertOctagon size={24} />
              </div>
              <div>
                <h1 className="text-base font-bold text-white tracking-tight flex items-center gap-2">
                  Studio Runtime Exception Caught
                  <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30">
                    Safe Fallback
                  </span>
                </h1>
                <p className="text-xs text-[#94a3b8]">
                  The application caught an unexpected error during rendering. You can auto-repair state or inspect the trace below.
                </p>
              </div>
            </div>

            <div className="bg-[#0c121e] border border-white/[0.06] rounded-xl p-3.5 font-mono text-xs text-red-400 overflow-x-auto whitespace-pre-wrap select-text">
              {this.state.error?.toString() || 'Unknown runtime error'}
            </div>

            {this.state.repairedMessage && (
              <div className="flex items-center gap-2 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-2.5">
                <ShieldCheck size={16} />
                <span>{this.state.repairedMessage}</span>
              </div>
            )}

            {this.state.errorInfo && (
              <details className="text-[11px] text-[#94a3b8] font-mono cursor-pointer">
                <summary className="hover:text-white transition py-1">
                  View Component Stack Trace
                </summary>
                <div className="mt-2 p-3 bg-[#0c121e] border border-white/[0.05] rounded-lg max-h-48 overflow-y-auto whitespace-pre-wrap">
                  {this.state.errorInfo.componentStack}
                </div>
              </details>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/[0.08]">
              <button
                onClick={this.handleTryAgain}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs text-white font-medium transition"
              >
                <RefreshCw size={13} />
                Try Again
              </button>
              <button
                onClick={this.handleAutoRepairAndReset}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-xs text-white font-semibold transition shadow-lg shadow-red-900/30"
              >
                <Wrench size={13} />
                Auto-Repair &amp; Reset State
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

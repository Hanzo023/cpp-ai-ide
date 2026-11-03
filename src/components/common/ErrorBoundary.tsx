import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertOctagon, RotateCcw, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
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
    console.error('[C++ AI Studio Runtime Exception]:', error, errorInfo);
    this.setState({ error, errorInfo });
  }

  private handleResetAndReload = () => {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      // ignore
    }
    window.location.reload();
  };

  private handleTryAgain = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-screen w-screen bg-[#090d16] text-[#c9d1d9] p-6 font-sans">
          <div className="max-w-xl w-full bg-[#111726]/90 border border-red-500/30 rounded-xl p-6 shadow-2xl backdrop-blur-md space-y-4">
            <div className="flex items-center gap-3 border-b border-white/[0.08] pb-4">
              <div className="w-10 h-10 rounded-lg bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400 flex-shrink-0">
                <AlertOctagon size={22} />
              </div>
              <div>
                <h1 className="text-base font-bold text-white tracking-tight">
                  Studio Runtime Exception Caught
                </h1>
                <p className="text-xs text-[#8b949e]">
                  The application caught an unexpected error during rendering.
                </p>
              </div>
            </div>

            <div className="bg-[#090d16] border border-white/[0.06] rounded-lg p-3 font-mono text-xs text-red-400 overflow-x-auto whitespace-pre-wrap select-text">
              {this.state.error?.toString() || 'Unknown runtime error'}
            </div>

            {this.state.errorInfo && (
              <details className="text-[11px] text-[#8b949e] font-mono cursor-pointer">
                <summary className="hover:text-white transition py-1">
                  View Component Stack Trace
                </summary>
                <div className="mt-2 p-3 bg-[#090d16] border border-white/[0.05] rounded-md max-h-48 overflow-y-auto whitespace-pre-wrap">
                  {this.state.errorInfo.componentStack}
                </div>
              </details>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/[0.08]">
              <button
                onClick={this.handleTryAgain}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-white font-medium transition"
              >
                <RefreshCw size={13} />
                Try Again
              </button>
              <button
                onClick={this.handleResetAndReload}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs text-white font-medium transition shadow-lg shadow-red-900/30"
              >
                <RotateCcw size={13} />
                Reset Workspace &amp; Reload
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

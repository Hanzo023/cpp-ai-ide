import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  onResetLayout?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected rendering error occurred.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Workbench ErrorBoundary caught:', error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleResetLayout = (): void => {
    try {
      localStorage.removeItem('cpp_studio_layout');
    } catch {
      // Ignore storage access failures
    }
    this.props.onResetLayout?.();
    this.setState({ hasError: false, errorMessage: '' });
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        data-testid="error-boundary"
        className="v3-ambient-shell relative flex h-full min-h-[100dvh] w-full items-center justify-center overflow-hidden p-4 text-[var(--text-primary)]"
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 backdrop-blur-[2px]"
          style={{ backgroundColor: 'color-mix(in srgb, var(--ambient-base) 52%, transparent)' }}
        />
        <div className="v3-glass-chrome v3-panel-enter relative z-10 w-full max-w-md rounded-xl border border-[var(--glass-border)] p-5 shadow-overlay">
          <div className="mb-3 flex items-center gap-2.5 text-[var(--status-error)]">
            <AlertTriangle className="h-5 w-5 shrink-0" strokeWidth={1.75} />
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">
              Workbench Recovery Mode
            </h1>
          </div>
          <p className="mb-4 text-xs leading-5 text-[var(--text-secondary)]">
            A component failed to render cleanly. Your workspace files in IndexedDB or local disk
            were not discarded.
          </p>
          <pre className="mb-4 max-h-32 overflow-auto rounded-lg border border-[color-mix(in_srgb,var(--status-error)_30%,var(--border-subtle))] bg-[rgba(227,232,240,0.84)] p-2.5 font-mono text-[11px] text-[var(--status-error)] dark:bg-[rgba(9,16,28,0.55)]">
            {this.state.errorMessage}
          </pre>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="v3-run-btn inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
              Retry Render
            </button>
            <button
              type="button"
              onClick={this.handleResetLayout}
              className="v3-interactive inline-flex min-h-[44px] md:min-h-[36px] items-center rounded-lg border bg-[rgba(222,230,240,0.66)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--glass-hover-bg)] dark:bg-[rgba(210,232,255,0.06)]"
            >
              Reset Panel Layout
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="vesper-icon-ghost inline-flex min-h-[44px] md:min-h-[36px] items-center rounded-lg border border-transparent px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Reload Page
            </button>
          </div>
        </div>
      </div>
    );
  }
}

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
          className="v3-modal-backdrop absolute inset-0"
        />
        <div className="v3-glass-modal v3-panel-enter relative z-10 w-full max-w-[min(448px,calc(100vw-16px))] rounded-[14px] border border-[var(--border-raised)] bg-[var(--bg-surface)] p-6 shadow-overlay">
          <div className="mb-3 flex items-center gap-2.5 text-[var(--status-error)]">
            <AlertTriangle className="h-5 w-5 shrink-0" strokeWidth={1.75} />
            <h1 className="font-serif text-[20px] font-medium tracking-[-0.015em] text-[var(--text-primary)] md:text-[22px]">
              Workbench Recovery Mode
            </h1>
          </div>
          <p className="mb-4 text-xs leading-5 text-[var(--text-secondary)]">
            A component failed to render cleanly. Your workspace files in IndexedDB or local disk
            were not discarded.
          </p>
          <pre className="mb-4 max-h-32 overflow-auto rounded-[10px] border border-[color-mix(in_srgb,var(--status-error)_40%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-error)_8%,var(--bg-canvas))] p-2.5 font-mono text-[12px] text-[var(--status-error)]">
            {this.state.errorMessage}
          </pre>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="v3-glass-primary-btn inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-medium"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
              Retry Render
            </button>
            <button
              type="button"
              onClick={this.handleResetLayout}
              className="v3-glass-btn inline-flex min-h-[44px] md:min-h-[36px] items-center rounded-[6px] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)]"
            >
              Reset Panel Layout
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="vesper-icon-ghost inline-flex min-h-[44px] md:min-h-[36px] items-center rounded-[6px] border border-transparent px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Reload Page
            </button>
          </div>
        </div>
      </div>
    );
  }
}

import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (import.meta.env.DEV) {
      console.error("Unhandled UI error:", error, info);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12 text-ink">
          <div className="w-full max-w-md rounded-[6px] border border-rule-strong bg-surface p-6 text-center">
            <p className="text-[11.5px] font-semibold tracking-[0.05em] text-accent uppercase">
              CoRe Explorer
            </p>
            <h1 className="mt-2 font-display text-[22px] font-semibold text-ink">
              Something unexpected interrupted this view
            </h1>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ink-secondary">
              Your saved Option Form choices on this device are safe. Reload the page to continue
              browsing colleges.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 min-h-[44px] rounded-[4px] bg-accent px-5 py-2 text-[14px] font-semibold text-accent-ink hover:bg-accent-hover"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

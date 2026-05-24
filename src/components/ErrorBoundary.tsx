import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  info: ErrorInfo | null;
}

/**
 * Top-level React error boundary. Without this, an uncaught error in any
 * component crashes the entire render tree → blank screen with no recovery.
 * With this, we show the error inline so the user (or dev) can act on it.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, info: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("ErrorBoundary caught:", error, info);
    this.setState({ info });
  }

  reset = () => this.setState({ error: null, info: null });

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;

    const { error, info } = this.state;
    return (
      <div
        className="flex h-full w-full flex-col gap-3 overflow-auto bg-background p-6 font-mono text-xs text-foreground"
        style={{ colorScheme: "dark" }}
      >
        <div className="flex items-baseline gap-2">
          <span className="rounded bg-destructive/20 px-2 py-0.5 text-destructive font-semibold">
            wmux crashed
          </span>
          <span className="text-muted-foreground">
            React caught an uncaught exception. App tree was unmounted.
          </span>
        </div>

        <div className="rounded border border-destructive/30 bg-destructive/5 p-3">
          <div className="mb-1 text-destructive font-semibold">
            {error.name}: {error.message}
          </div>
          {error.stack && (
            <pre className="whitespace-pre-wrap text-[11px] text-muted-foreground leading-relaxed">
              {error.stack}
            </pre>
          )}
        </div>

        {info?.componentStack && (
          <details className="rounded border border-border bg-card/40 p-3">
            <summary className="cursor-pointer text-muted-foreground">
              Component stack
            </summary>
            <pre className="mt-2 whitespace-pre-wrap text-[11px] text-muted-foreground/80">
              {info.componentStack}
            </pre>
          </details>
        )}

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={this.reset}
            className="rounded bg-primary px-3 py-1.5 text-primary-foreground hover:bg-primary/90"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded border border-border bg-secondary px-3 py-1.5 hover:bg-accent"
          >
            Reload window
          </button>
        </div>

        <p className="mt-2 text-[10px] text-muted-foreground/70">
          Tip: press F12 → Console tab for the full error trace, then check
          %APPDATA%\wmux\state.json and config.toml for malformed data.
        </p>
      </div>
    );
  }
}

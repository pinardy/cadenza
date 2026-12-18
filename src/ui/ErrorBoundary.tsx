import { Component, Suspense, type ErrorInfo, type ReactNode } from "react";
import { undo } from "../state/commands";
import { saveCopy } from "../state/saveFile";
import { store, useEditor } from "../state/store";

interface Props {
  /** What shows instead of the children after they throw; `retry` draws them again. */
  fallback: (error: Error, retry: () => void) => ReactNode;
  /** When any of these change, a caught error is cleared and the children are drawn again. */
  resetKeys?: readonly unknown[];
  onError?: (error: Error) => void;
  children?: ReactNode;
}

interface State {
  error: Error | null;
}

const changed = (a: readonly unknown[] = [], b: readonly unknown[] = []) =>
  a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));

/** Catches an exception while drawing its children, so one broken part does not blank the app. Nothing is sent anywhere. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack);
    this.props.onError?.(error);
  }

  componentDidUpdate(prev: Props): void {
    if (this.state.error && changed(prev.resetKeys, this.props.resetKeys))
      this.setState({ error: null });
  }

  retry = () => this.setState({ error: null });

  render(): ReactNode {
    return this.state.error
      ? this.props.fallback(this.state.error, this.retry)
      : this.props.children;
  }
}

function ScoreFallback({ error, retry }: { error: Error; retry: () => void }) {
  const canUndo = useEditor((s) => s.past.length > 0);
  return (
    <div className="crash crash-score" role="alert">
      <p className="crash-title">This score could not be drawn</p>
      <p className="crash-detail">{error.message}</p>
      <div className="crash-actions">
        {canUndo && (
          <button type="button" className="btn btn-primary" onClick={undo}>
            Undo the last change
          </button>
        )}
        <button type="button" className="btn" onClick={retry}>
          Try again
        </button>
        <button type="button" className="btn" onClick={() => void saveCopy()}>
          Save a copy as a file
        </button>
      </div>
    </div>
  );
}

/** Around the score view: a calm message in the score area; drawing is tried again whenever the score changes (after an undo, say). */
export function ScoreBoundary({ children }: { children: ReactNode }) {
  const score = useEditor((s) => s.score);
  const zoom = useEditor((s) => s.zoom);
  const page = useEditor((s) => s.page);
  const concertPitch = useEditor((s) => s.concertPitch);
  return (
    <ErrorBoundary
      resetKeys={[score, zoom, page, concertPitch]}
      fallback={(error, retry) => <ScoreFallback error={error} retry={retry} />}
    >
      {children}
    </ErrorBoundary>
  );
}

/**
 * Around the lazily loaded dialogs and panels (in place of their Suspense): one that fails to load
 * or draw closes again with a notice, and the rest of the app carries on.
 */
export function OverlayBoundary({
  resetKey,
  onError,
  children,
}: {
  resetKey: unknown;
  onError: () => void;
  children: ReactNode;
}) {
  return (
    <ErrorBoundary
      resetKeys={[resetKey]}
      fallback={() => null}
      onError={(error) => {
        store.set({
          notice: {
            text: `That panel could not be opened: ${error.message}`,
            kind: "error",
          },
        });
        onError();
      }}
    >
      <Suspense fallback={null}>{children}</Suspense>
    </ErrorBoundary>
  );
}

/** Around everything: a last resort that still lets the score be saved. */
export function AppBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary
      fallback={(error) => (
        <div className="crash crash-app" role="alert">
          <p className="crash-title">Something went wrong</p>
          <p className="crash-detail">{error.message}</p>
          <div className="crash-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
            <button type="button" className="btn" onClick={() => void saveCopy()}>
              Save a copy as a file
            </button>
          </div>
        </div>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}

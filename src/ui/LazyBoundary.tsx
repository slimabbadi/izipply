import { Component, Suspense, useEffect } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface LazyBoundaryProps {
  children: ReactNode;
  /** What Suspense shows while the lazy chunk loads. */
  fallback?: ReactNode;
  /** Offers Close in the update notice, or dismisses the drawer overlay. */
  onClose?: () => void;
  /** Renders the update notice inside the dashboard drawer's scrim and drawer chrome. */
  drawer?: boolean;
  /** Use `li` inside the popup's readiness list so the notice stays valid list markup. */
  errorAs?: 'div' | 'li';
}

interface State {
  failed: boolean;
}

function LoadingFallback() {
  return (
    <div className="empty" role="status" aria-busy="true">
      <p className="muted">Loading…</p>
    </div>
  );
}

function LazyError({ onClose }: { onClose?: () => void }) {
  return (
    <div className="empty" role="alert">
      <p>This part of izipply was updated. Reload to continue.</p>
      <button className="btn primary" type="button" onClick={() => location.reload()}>
        Reload
      </button>
      {onClose && (
        <button className="btn" type="button" onClick={onClose}>
          Close
        </button>
      )}
    </div>
  );
}

function DrawerErrorOverlay({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-modal="true" aria-label="Updated">
        <div className="drawer-head">
          <h2>Updated</h2>
          <div className="drawer-head-actions">
            <button className="btn quiet" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <div className="drawer-body">
          <LazyError />
        </div>
      </div>
    </div>
  );
}

class LazyErrorBoundary extends Component<LazyBoundaryProps, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('izipply: could not load this part:', error, info.componentStack);
  }

  override render() {
    if (this.state.failed) {
      if (this.props.drawer && this.props.onClose) {
        return <DrawerErrorOverlay onClose={this.props.onClose} />;
      }
      const error = <LazyError onClose={this.props.onClose} />;
      return this.props.errorAs === 'li' ? <li>{error}</li> : error;
    }
    return <Suspense fallback={this.props.fallback ?? <LoadingFallback />}>{this.props.children}</Suspense>;
  }
}

/** Catches a failed lazy chunk (e.g. after an extension update) and keeps the surrounding page usable. */
export function LazyBoundary(props: LazyBoundaryProps) {
  return <LazyErrorBoundary {...props} />;
}

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '../components/Button';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Last-resort boundary so a rendering bug shows a recoverable screen instead of a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // eslint-disable-next-line no-console -- dev-only diagnostics; production builds stay silent
    if (import.meta.env.DEV) console.error('Unhandled UI error', error, info.componentStack);
  }

  private reset = () => this.setState({ error: null });

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-4 px-6 text-center">
        <div role="alert" className="flex flex-col gap-2">
          <h1 className="text-2xl font-bold text-ink">Something went wrong</h1>
          <p className="text-ink-muted">
            The app hit an unexpected problem. Your data on the server is safe. Try again, or reload the page.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="secondary" onClick={this.reset}>
            Try again
          </Button>
          <Button onClick={() => window.location.reload()}>Reload page</Button>
        </div>
      </main>
    );
  }
}

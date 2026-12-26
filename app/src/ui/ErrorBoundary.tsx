// The last line of defence for a failed render: without it, an error while drawing any part of
// the app leaves a blank page. It shows a plain message with a Reload button, reports the
// problem to the server's log and shows the report's reference when there is one. It uses no
// other part of the app, so it still works when the rest does not.
import { Component, type ReactNode } from 'react';
import { reportProblem } from '../logger';

type Props = { children: ReactNode };
type State = { failed: boolean; reference: string };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, reference: '' };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    void reportProblem('render', error).then((reference) => {
      if (reference) this.setState({ reference });
    });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="crash-screen" role="alert">
        <h1>Something went wrong</h1>
        <p>
          Ovi ran into a problem and had to stop this screen. Nothing you saved is lost. Reload to
          carry on.
        </p>
        <button type="button" className="primary" onClick={() => window.location.reload()}>
          Reload Ovi
        </button>
        {this.state.reference && (
          <p className="muted">
            If this keeps happening, quote reference <strong>{this.state.reference}</strong>.
          </p>
        )}
      </main>
    );
  }
}

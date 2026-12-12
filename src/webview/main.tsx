// Webview entry point: renders the view named in the initial payload.

import { StrictMode, Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { readInitialPayload, post } from './vscode';
import { ToastHost } from './components/ui';
import { RequestView } from './views/request/RequestView';
import { RunnerView } from './views/RunnerView';
import { CompareView } from './views/CompareView';
import { OpenApiDocView } from './views/OpenApiDocView';
import { BreakingView } from './views/BreakingView';
import { MonitorDashboard } from './views/MonitorView';

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override render() {
    if (this.state.error) {
      return (
        <div role="alert" className="flex flex-col gap-2 p-4">
          <div className="font-semibold text-error">Something went wrong in this panel.</div>
          <pre className="mono m-0 whitespace-pre-wrap text-muted">{this.state.error.message}</pre>
          <div className="flex gap-2">
            <button type="button" className="rounded-[2px] bg-btn px-2.5 py-1 text-btn-fg" onClick={() => this.setState({ error: null })}>
              Try Again
            </button>
            <button type="button" className="rounded-[2px] bg-btn2 px-2.5 py-1 text-btn2-fg" onClick={() => post({ type: 'showLogs' })}>
              Show Logs
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  const payload = readInitialPayload();
  switch (payload.view) {
    case 'request':
      return <RequestView />;
    case 'runner':
      return <RunnerView init={payload.init} />;
    case 'compare':
      return <CompareView init={payload.init} />;
    case 'openapiDoc':
      return <OpenApiDocView init={payload.init} />;
    case 'breaking':
      return <BreakingView init={payload.init} />;
    case 'monitor':
      return <MonitorDashboard initial={payload.monitors} />;
  }
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
      <ToastHost />
    </StrictMode>,
  );
}

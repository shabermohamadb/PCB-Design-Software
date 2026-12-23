/**
 * FLOZ ECA - Keeps a failure in one view from taking the whole program down
 */

import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface Props {
  /** What failed, in the message: "The PCB editor" */
  name: string;
  /** Changing this value tries again, for example when another view or project is opened */
  resetKey?: unknown;
  /** Further ways out, such as saving the project to a file */
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export class ErrorBoundary extends React.Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error(`${this.props.name} failed:`, error, info.componentStack);
  }

  componentDidUpdate(previous: Props) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="w-full h-full min-h-[240px] flex items-center justify-center bg-cad-bg text-cad-text p-6">
        <div className="max-w-md bg-cad-panel border border-cad-border rounded-sm shadow-xl p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-cad-textHeading">
            <AlertTriangle size={16} className="text-amber-500" />
            {this.props.name} stopped because of an error
          </div>
          <p className="text-cad-textMuted">Your project is not lost. Try again, or undo the last change if it happens every time.</p>
          <pre className="bg-cad-subpanel border border-cad-border rounded-xs p-2 whitespace-pre-wrap break-words font-mono text-[11px]">{error.message}</pre>
          <div className="flex gap-2">
            <button onClick={() => this.setState({ error: null })} className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-xs font-medium">
              Try again
            </button>
            {this.props.actions}
          </div>
        </div>
      </div>
    );
  }
}

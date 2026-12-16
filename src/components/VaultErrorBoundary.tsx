import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw, ShieldAlert } from 'lucide-react';

interface VaultErrorBoundaryProps {
  children: ReactNode;
}

interface VaultErrorBoundaryState {
  hasError: boolean;
}

export class VaultErrorBoundary extends Component<
  VaultErrorBoundaryProps,
  VaultErrorBoundaryState
> {
  state: VaultErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): VaultErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Intentionally do not log error payloads or component props/state to avoid leaking sensitive vault fields.
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#060B14] p-6 text-slate-100">
          <div
            role="alert"
            className="w-full max-w-md rounded-2xl border border-rose-500/35 bg-[#0B1220] p-6 text-center shadow-2xl"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="mt-4 text-lg font-semibold text-white">
              Vault View Interrupted
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              An unexpected display error occurred. For safety, error details are hidden so sensitive banking fields are never exposed. Reload the page to return to a locked vault state.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reload Vault</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

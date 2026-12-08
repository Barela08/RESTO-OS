import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { RestoLogo } from './RestoLogo';

interface RouteErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class RouteErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RouteErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): RouteErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unable to load this page.',
    };
  }

  handleReload = () => {
    this.setState({ hasError: false, errorMessage: '' });
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F7F8FC] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white rounded-3xl border border-slate-200 shadow-lg p-7 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Page Load Interrupted
              </h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {this.state.errorMessage.includes('dynamically imported module') ||
                this.state.errorMessage.includes('Loading chunk')
                  ? 'A newer version of RESTO OS was deployed. Reload to load the latest view.'
                  : this.state.errorMessage}
              </p>
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full py-2.5 px-4 rounded-xl bg-[#7047EB] hover:bg-[#5D36D6] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reload Application</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export const RouteLoadingFallback: React.FC<{ label?: string }> = ({
  label = 'Loading workspace...',
}) => (
  <div className="min-h-[60vh] flex flex-col items-center justify-center p-8 text-center">
    <RestoLogo size="lg" className="mb-3 shadow-md border border-slate-200" />
    <div className="w-8 h-8 rounded-full border-4 border-slate-200 border-t-[#7047EB] animate-spin mb-2.5" />
    <p className="text-xs font-semibold text-slate-500 tracking-wide">{label}</p>
  </div>
);

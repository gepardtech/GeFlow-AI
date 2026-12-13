import React, { Component, ErrorInfo, ReactNode } from "react";
import { AlertCircle, RefreshCw, Home, ArrowLeft } from "lucide-react";
import { reportClientError } from "@/lib/errorMonitoring";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error captured by ErrorBoundary:", error, errorInfo);
    if (this.isDynamicImportError(error) && typeof window !== "undefined") {
      try {
        const lastReloadRaw = sessionStorage.getItem("route_reload_flag");
        const lastReloadAt = lastReloadRaw ? Number(lastReloadRaw) : 0;
        const elapsed = Number.isFinite(lastReloadAt) ? Date.now() - lastReloadAt : Infinity;
        if (!lastReloadRaw || elapsed > 10000) {
          sessionStorage.setItem("route_reload_flag", String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {
        /* ignore */
      }
    }
    reportClientError({
      component: "React.ErrorBoundary",
      message: error?.message || "React render error",
      stack: error?.stack || errorInfo?.componentStack || undefined,
      severity: "CRITICAL",
    });
    this.setState({ errorInfo });
  }

  private isDynamicImportError = (error: Error | null): boolean => {
    const msg = String(error?.message || "");
    return (
      msg.includes("Failed to fetch dynamically imported module") ||
      msg.includes("Importing a module script failed") ||
      msg.includes("Loading chunk") ||
      msg.includes("Invalid hook call") ||
      /Cannot read properties of null \(reading '(useState|useEffect|useContext|useRef|useMemo|useCallback|useReducer|useLayoutEffect)'\)/.test(msg) ||
      error?.name === "ChunkLoadError"
    );
  };

  private handleReset = () => {
    if (this.isDynamicImportError(this.state.error)) {
      try {
        sessionStorage.removeItem("route_reload_flag");
      } catch {
        /* ignore */
      }
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  private handleHardReload = () => {
    try {
      sessionStorage.clear();
    } catch (e) {
      console.warn("Storage clear notice:", e);
    }
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
          <div className="max-w-md w-full glass-card card-glow-sky animate-enter rounded-2xl p-6 sm:p-8 space-y-6 text-center">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-destructive/15 text-destructive flex items-center justify-center">
              <AlertCircle className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Something went wrong</h1>
              <p className="text-sm text-muted-foreground leading-relaxed">
                An unexpected interface issue was caught safely without crashing your data. You can restore the session below.
              </p>
            </div>

            {this.state.error?.message && (
              <div className="p-3 bg-muted/60 border border-border/50 rounded-xl text-left text-xs font-mono text-muted-foreground overflow-x-auto max-h-32">
                {this.state.error.message}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={this.handleReset}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white font-semibold text-sm cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Retry
              </button>

              <button
                type="button"
                onClick={this.handleHardReload}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl cta-btn-outline border border-border bg-secondary text-secondary-foreground font-semibold text-sm hover:bg-secondary/80 cursor-pointer"
              >
                Reload App
              </button>
            </div>

            <div className="pt-2 border-t border-border/40 flex items-center justify-center gap-4 text-xs text-muted-foreground">
              <a href="/" className="inline-flex items-center gap-1 hover:text-foreground transition">
                <Home className="w-3.5 h-3.5" /> Home
              </a>
              <span>•</span>
              <a href="/dashboard" className="inline-flex items-center gap-1 hover:text-foreground transition">
                <ArrowLeft className="w-3.5 h-3.5" /> Dashboard
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;

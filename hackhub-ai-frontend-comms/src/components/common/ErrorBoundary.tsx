import React, { Component, ErrorInfo, ReactNode } from "react";
import { AlertCircle, RotateCcw, Home } from "lucide-react";
import { Button } from "@/components/ui/Button";

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackMessage?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("[ErrorBoundary caught an uncaught rendering error]:", error, errorInfo);
  }

  public handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[400px] flex items-center justify-center p-6 bg-[var(--hackhub-cream)]">
          <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-8 max-w-lg w-full text-center shadow-[4px_4px_0_var(--hackhub-ink)] space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-red-50 text-red-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
              <AlertCircle className="h-7 w-7" />
            </div>
            <h2 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              {this.props.fallbackTitle || "Something went wrong"}
            </h2>
            <p className="text-sm text-[--color-muted]">
              {this.props.fallbackMessage ||
                this.state.error?.message ||
                "An unexpected rendering error occurred while displaying this view."}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Button
                variant="outline"
                onClick={() => (window.location.href = "/student/my-hackathons")}
                className="gap-2"
              >
                <Home className="h-4 w-4" /> My Hackathons
              </Button>
              <Button onClick={this.handleReset} className="gap-2">
                <RotateCcw className="h-4 w-4" /> Retry View
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

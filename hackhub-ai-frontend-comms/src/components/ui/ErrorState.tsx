import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "./Button";

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] px-8 py-16 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--hackhub-red-soft)] text-[var(--hackhub-red)] border-2 border-[var(--hackhub-ink)]">
        <AlertCircle className="h-7 w-7" />
      </div>
      <h3 className="text-lg font-[var(--font-display)] font-bold text-[var(--hackhub-ink)]">Something went wrong</h3>
      <p className="mt-2 max-w-sm text-sm text-[var(--hackhub-ink-muted)] leading-relaxed">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-8" onClick={onRetry}>
          <RefreshCw className="h-4 w-4 mr-2" />
          Try again
        </Button>
      )}
    </div>
  );
}

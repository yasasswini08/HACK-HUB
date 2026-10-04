import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle2, XCircle, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type ToastTone = "success" | "error" | "info";

export interface ToastData {
  id: string;
  message: string;
  tone: ToastTone;
}

const icons: Record<ToastTone, React.ReactNode> = {
  success: <CheckCircle2 className="h-5 w-5 text-[var(--hackhub-green-dark)]" />,
  error: <XCircle className="h-5 w-5 text-[var(--hackhub-red)]" />,
  info: <Info className="h-5 w-5 text-[var(--hackhub-blue-dark)]" />,
};

const toneStyles: Record<ToastTone, string> = {
  success: "bg-[var(--hackhub-green-soft)]",
  error: "bg-[var(--hackhub-red-soft)]",
  info: "bg-[var(--hackhub-blue-soft)]",
};

interface ToastProps {
  toast: ToastData;
  onDismiss: (id: string) => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.97 }}
      transition={{ duration: 0.2, ease: [0.16, 0.84, 0.24, 1] }}
      className={cn(
        "flex items-start gap-3 border-2 border-[var(--hackhub-ink)] rounded-2xl px-4 py-3 shadow-[0_4px_0_var(--hackhub-ink)]",
        "min-w-[320px] max-w-[420px]",
        toneStyles[toast.tone]
      )}
    >
      <span className="mt-0.5 shrink-0">{icons[toast.tone]}</span>
      <p className="flex-1 text-sm font-bold text-[var(--hackhub-ink)]">{toast.message}</p>
      <button
        onClick={() => onDismiss(toast.id)}
        className="shrink-0 rounded-full p-1 text-[var(--hackhub-ink-muted)] hover:text-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] transition-all duration-200"
        aria-label="Dismiss"
      >
        <X className="h-4 w-4" />
      </button>
    </motion.div>
  );
}

interface ToastContainerProps {
  toasts: ToastData[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  return (
    <div className="fixed bottom-6 right-6 z-[100] flex flex-col-reverse gap-2">
      <AnimatePresence mode="popLayout">
        {toasts.map((t) => (
          <Toast key={t.id} toast={t} onDismiss={onDismiss} />
        ))}
      </AnimatePresence>
    </div>
  );
}

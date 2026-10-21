import { type ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  className,
  zIndex = 90,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  zIndex?: number;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      const otherOpenDialogs = document.querySelectorAll("[data-hackhub-dialog='true']");
      if (otherOpenDialogs.length <= 1) {
        document.body.style.overflow = "";
      }
    };
  }, [open, onClose]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 flex items-center justify-center p-4"
          style={{ zIndex }}
          data-hackhub-dialog="true"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="absolute inset-0 bg-[var(--hackhub-ink)]/30"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 8 }}
            transition={{ duration: 0.25, ease: [0.16, 0.84, 0.24, 1] }}
            className={cn(
              "relative z-10 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[28px] bg-white p-6 border-4 border-[var(--hackhub-ink)] shadow-[0_12px_0_var(--hackhub-ink)]",
              className
            )}
          >
            <div className="mb-5 flex items-start justify-between">
              <div>
                <h2 className="text-lg font-[var(--font-display)] font-bold text-[var(--hackhub-ink)]">{title}</h2>
                {description && <p className="mt-1 text-sm text-[var(--hackhub-ink-muted)]">{description}</p>}
              </div>
              <button
                onClick={onClose}
                className="rounded-full p-1.5 border-2 border-[var(--hackhub-ink)] text-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] transition-all duration-200"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

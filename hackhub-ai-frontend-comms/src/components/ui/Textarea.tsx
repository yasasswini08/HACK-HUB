import { type TextareaHTMLAttributes, forwardRef } from "react";
import { cn } from "@/lib/utils";

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, error, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        "flex min-h-[100px] w-full bg-white border-2 border-[var(--hackhub-ink)] rounded-2xl px-4 py-2.5 text-sm text-[var(--hackhub-ink)] placeholder:text-[var(--hackhub-ink-muted)] outline-none transition-all duration-200 focus:border-[var(--hackhub-orange)] focus:ring-4 focus:ring-[var(--hackhub-orange)]/15 disabled:bg-[var(--hackhub-cream)] disabled:opacity-60 disabled:cursor-not-allowed",
        error && "border-[var(--hackhub-red)] focus:border-[var(--hackhub-red)] focus:ring-[var(--hackhub-red)]/15",
        className
      )}
      {...props}
    />
  )
);
Textarea.displayName = "Textarea";

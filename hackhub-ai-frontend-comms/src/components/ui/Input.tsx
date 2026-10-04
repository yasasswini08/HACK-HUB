import { type InputHTMLAttributes, forwardRef } from "react";
import { cn } from "@/lib/utils";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, error, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "flex h-10 w-full bg-white border-2 border-[var(--hackhub-ink)] rounded-2xl px-4 py-2.5 text-sm text-[var(--hackhub-ink)] placeholder:text-[var(--hackhub-ink-muted)] outline-none transition-all duration-200 focus:border-[var(--hackhub-orange)] focus:ring-4 focus:ring-[var(--hackhub-orange)]/15 disabled:bg-[var(--hackhub-cream)] disabled:opacity-60 disabled:cursor-not-allowed",
        error && "border-[var(--hackhub-red)] focus:border-[var(--hackhub-red)] focus:ring-[var(--hackhub-red)]/15",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";

import { type SelectHTMLAttributes, forwardRef } from "react";
import { cn } from "@/lib/utils";
import { ChevronDown } from "lucide-react";

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  error?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, error, children, ...props }, ref) => (
    <div className="relative">
      <select
        ref={ref}
        className={cn(
          "flex h-10 w-full appearance-none bg-white border-2 border-[var(--hackhub-ink)] rounded-2xl px-4 pr-9 text-sm text-[var(--hackhub-ink)] outline-none transition-all duration-200 focus:border-[var(--hackhub-orange)] focus:ring-4 focus:ring-[var(--hackhub-orange)]/15 disabled:bg-[var(--hackhub-cream)] disabled:opacity-60 disabled:cursor-not-allowed",
          error && "border-[var(--hackhub-red)] focus:border-[var(--hackhub-red)] focus:ring-[var(--hackhub-red)]/15",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--hackhub-ink)]" />
    </div>
  )
);
Select.displayName = "Select";

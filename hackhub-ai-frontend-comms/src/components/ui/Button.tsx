import { type ButtonHTMLAttributes, forwardRef } from "react";
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";

type Variant = "primary" | "secondary" | "outline" | "ghost" | "danger" | "success" | "destructive";
type Size = "sm" | "md" | "lg" | "icon";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

const variantClasses: Record<Variant, string> = {
  primary:
    "bg-[var(--hackhub-orange)] text-white border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] hover:shadow-[0_8px_0_var(--hackhub-ink)]",
  secondary:
    "bg-white text-[var(--hackhub-ink)] border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] hover:shadow-[0_8px_0_var(--hackhub-ink)]",
  outline:
    "bg-white text-[var(--hackhub-ink)] border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] hover:shadow-[0_8px_0_var(--hackhub-ink)]",
  ghost:
    "bg-transparent text-[var(--hackhub-ink)] border-3 border-transparent shadow-none hover:bg-[var(--hackhub-cream)] hover:shadow-none",
  danger:
    "bg-[var(--hackhub-red)] text-white border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] hover:shadow-[0_8px_0_var(--hackhub-ink)]",
  destructive:
    "bg-[var(--hackhub-red)] text-white border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] hover:shadow-[0_8px_0_var(--hackhub-ink)]",
  success:
    "bg-[var(--hackhub-green-dark)] text-white border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] hover:shadow-[0_8px_0_var(--hackhub-ink)]",
};

const sizeClasses: Record<Size, string> = {
  sm: "h-8 px-3 text-sm rounded-2xl gap-1.5",
  md: "h-10 px-4 text-sm rounded-2xl gap-2",
  lg: "h-12 px-6 text-base rounded-2xl gap-2",
  icon: "h-10 w-10 rounded-2xl",
};

export function buttonVariants({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: Variant;
  size?: Size;
  className?: string;
} = {}) {
  return cn(
    "inline-flex items-center justify-center font-bold whitespace-nowrap",
    "transition-all duration-200",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hackhub-orange)] focus-visible:ring-offset-2",
    "disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:hover:shadow-none",
    "hover:-translate-y-0.5",
    "active:translate-y-[3px] active:shadow-[0_3px_0_var(--hackhub-ink)]",
    variantClasses[variant],
    sizeClasses[size],
    className
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", loading, disabled, children, ...props }, ref) => {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          buttonVariants({ variant, size, className }),
          loading && "opacity-80 cursor-wait transition-opacity hover:translate-y-0 hover:shadow-none"
        )}
        {...props}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";

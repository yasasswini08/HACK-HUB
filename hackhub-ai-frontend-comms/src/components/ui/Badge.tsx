import { type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type Tone = "default" | "primary" | "success" | "warning" | "danger" | "muted" | "info";

const toneClasses: Record<Tone, string> = {
  default: "bg-[var(--hackhub-orange)] text-white",
  primary: "bg-[var(--hackhub-orange)] text-white",
  success: "bg-[var(--hackhub-green)] text-[var(--hackhub-ink)]",
  warning: "bg-[var(--hackhub-yellow)] text-[var(--hackhub-ink)]",
  danger: "bg-[var(--hackhub-red)] text-white",
  muted: "bg-[var(--hackhub-cream)] text-[var(--hackhub-ink)]",
  info: "bg-[var(--hackhub-blue)] text-[var(--hackhub-ink)]",
};

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
}

export function Badge({ className, tone = "default", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 border-2 border-[var(--hackhub-ink)] rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap",
        toneClasses[tone],
        className
      )}
      {...props}
    />
  );
}

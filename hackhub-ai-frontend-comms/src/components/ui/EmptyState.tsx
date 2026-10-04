import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] px-8 py-12 text-center",
        className
      )}
    >
      <div className="mb-6 text-2xl text-[var(--hackhub-orange)]">✦</div>
      {icon && (
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--hackhub-orange-soft)] text-[var(--hackhub-orange)] border-2 border-[var(--hackhub-ink)]">
          {icon}
        </div>
      )}
      <h3 className="text-lg font-[var(--font-display)] font-bold text-[var(--hackhub-ink)]">{title}</h3>
      {description && <p className="mt-2 max-w-sm text-sm text-[var(--hackhub-ink-muted)] leading-relaxed">{description}</p>}
      {action && <div className="mt-8">{action}</div>}
      <div className="mt-8 text-[var(--hackhub-ink-muted)] tracking-[0.3em]">· · ·</div>
    </div>
  );
}

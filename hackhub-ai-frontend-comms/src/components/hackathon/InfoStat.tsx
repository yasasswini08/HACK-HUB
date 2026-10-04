import type { ReactNode } from "react";

export function InfoStat({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-[--color-border] bg-white p-3.5">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[--color-primary-light] text-[--color-primary]">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-xs text-[--color-muted]">{label}</p>
        <p className="truncate text-sm font-semibold text-[--color-text]">{value}</p>
      </div>
    </div>
  );
}

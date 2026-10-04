import { cn } from "@/lib/utils";

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-4 py-12", className)}>
      <div className="flex items-center gap-2">
        {["bg-[var(--hackhub-orange)]", "bg-[var(--hackhub-yellow)]", "bg-[var(--hackhub-blue)]"].map((color, i) => (
          <div
            key={i}
            className={cn("h-4 w-4 rounded-full border-2 border-[var(--hackhub-ink)]", color)}
            style={{ animation: `bounce-dot 1.2s ease-in-out ${i * 0.15}s infinite` }}
          />
        ))}
      </div>
      {label && <p className="text-sm font-bold text-[var(--hackhub-ink-muted)]">{label}</p>}
    </div>
  );
}

import { type LabelHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("font-[var(--font-display)] font-bold text-sm text-[var(--hackhub-ink)] mb-1.5 inline-block", className)} {...props} />;
}

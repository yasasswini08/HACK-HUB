import { Link } from "react-router-dom";
import { Home } from "lucide-react";
import { cn } from "@/lib/utils";

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-[var(--hackhub-cream)] px-4 text-center">
      {/* Floating decorations */}
      <div className="absolute top-20 left-1/4 text-[var(--hackhub-orange)]/20 text-4xl font-[var(--font-display)] select-none pointer-events-none animate-bounce" style={{ animationDuration: '3s' }}>✦</div>
      <div className="absolute top-32 right-1/3 text-[var(--hackhub-yellow)]/25 text-3xl font-[var(--font-display)] select-none pointer-events-none animate-bounce" style={{ animationDuration: '4s', animationDelay: '1s' }}>✦</div>
      <div className="absolute bottom-40 left-1/3 text-[var(--hackhub-blue)]/20 text-5xl font-[var(--font-display)] select-none pointer-events-none animate-bounce" style={{ animationDuration: '3.5s', animationDelay: '0.5s' }}>✦</div>

      <div className="relative">
        <h1 className="text-[120px] sm:text-[160px] font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)] leading-none tracking-tight">
          404
        </h1>
        {/* Decorative stars around the number */}
        <span className="absolute -top-4 -right-6 text-3xl text-[var(--hackhub-orange)]">✦</span>
        <span className="absolute -bottom-2 -left-8 text-2xl text-[var(--hackhub-yellow)]">✦</span>
        <span className="absolute top-1/2 -right-10 text-xl text-[var(--hackhub-blue)]">✦</span>
      </div>

      <div className="space-y-2">
        <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
          Oops! Page not found
        </h2>
        <p className="max-w-sm text-sm text-[var(--hackhub-ink)]/60">
          The page you're looking for doesn't exist or has wandered off. Let's get you back on track!
        </p>
      </div>

      <Link
        to="/"
        className={cn(
          "inline-flex items-center gap-2 rounded-2xl bg-[var(--hackhub-orange)] px-6 py-3",
          "text-sm font-bold text-white",
          "border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)]",
          "transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_8px_0_var(--hackhub-ink)]",
          "active:translate-y-[2px] active:shadow-[0_2px_0_var(--hackhub-ink)]"
        )}
      >
        <Home className="h-4 w-4" />
        Back to home
      </Link>
    </div>
  );
}

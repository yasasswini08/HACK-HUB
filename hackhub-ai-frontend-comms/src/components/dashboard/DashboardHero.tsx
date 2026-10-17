import { Link } from "react-router-dom";
import { ArrowRight, Trophy, Users, FileText, Clock, Gavel } from "lucide-react";
import { RoleBackground } from "@/components/backgrounds/RoleBackground";
import { cn } from "@/lib/utils";
import type { Role, Hackathon } from "@/types";

interface DashboardHeroProps {
  role: Role;
  userName: string;
  /** Key stats to display in the hero */
  stats?: Array<{ label: string; value: string | number; icon?: React.ReactNode }>;
  /** Primary CTA */
  cta?: { label: string; to: string };
  /** Optional subtitle/tagline */
  subtitle?: string;
}

const roleLabels: Record<Role, { title: string; defaultSubtitle: string }> = {
  organizer: {
    title: "Command Center",
    defaultSubtitle: "Manage your hackathons, teams, and results.",
  },
  student: {
    title: "Your Journey",
    defaultSubtitle: "Discover hackathons, build with your team, and compete.",
  },
  judge: {
    title: "Evaluation Center",
    defaultSubtitle: "Review submissions and make informed decisions.",
  },
  admin: {
    title: "Platform Overview",
    defaultSubtitle: "Manage the platform, users, and system settings.",
  },
};

export function DashboardHero({ role, userName, stats, cta, subtitle }: DashboardHeroProps) {
  const config = roleLabels[role];
  const firstName = userName.split(" ")[0];

  return (
    <div className="relative overflow-hidden bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)]">
      {/* Animated background */}
      <RoleBackground role={role} />

      {/* Content */}
      <div className="relative z-10 px-8 py-10 sm:px-10 sm:py-12">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm font-medium text-[var(--hackhub-ink)]/60">
              Welcome back, {firstName}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-[var(--hackhub-ink)] sm:text-3xl font-[var(--font-display)]">
              {config.title}
            </h1>
            <p className="mt-2 max-w-md text-sm text-[var(--hackhub-ink)]/70">
              {subtitle || config.defaultSubtitle}
            </p>
          </div>

          {cta && (
            <Link
              to={cta.to}
              className={cn(
                "inline-flex items-center gap-2 rounded-2xl px-5 py-2.5",
                "text-sm font-bold text-white",
                "border-3 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)]",
                "transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_6px_0_var(--hackhub-ink)]",
                "active:translate-y-[2px] active:shadow-[0_2px_0_var(--hackhub-ink)]",
                role === "organizer"
                  ? "bg-[#0284C7] hover:bg-[#075985]"
                  : role === "judge"
                  ? "bg-[var(--hackhub-purple,#7C3AED)] hover:bg-[#6D28D9]"
                  : "bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90"
              )}
            >
              {cta.label}
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}
        </div>

        {/* Stats Row */}
        {stats && stats.length > 0 && (
          <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {stats.map((stat) => (
              <div
                key={stat.label}
                className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white shadow-[0_4px_0_var(--hackhub-ink)] px-4 py-3"
              >
                <div className="flex items-center gap-2">
                  {stat.icon && (
                    <span
                      className={
                        role === "organizer"
                          ? "text-[#0284C7]"
                          : role === "judge"
                          ? "text-[var(--hackhub-purple,#7C3AED)]"
                          : "text-[var(--hackhub-orange)]"
                      }
                    >
                      {stat.icon}
                    </span>
                  )}
                  <span className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">{stat.value}</span>
                </div>
                <p className="mt-0.5 text-xs font-medium text-[var(--hackhub-ink)]/60">{stat.label}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

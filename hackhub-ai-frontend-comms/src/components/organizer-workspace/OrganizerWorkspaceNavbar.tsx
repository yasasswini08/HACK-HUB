import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Menu,
  Shield,
} from "lucide-react";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ProfileDropdown } from "@/components/layout/ProfileDropdown";
import { StatusBadge } from "@/components/common/StatusBadge";
import { HackathonStatusTimer } from "@/components/common/HackathonStatusTimer";
import type { Hackathon, ReviewRound } from "@/types";

interface OrganizerWorkspaceNavbarProps {
  hackathon: Hackathon;
  activeRound?: ReviewRound | null;
  reviewRounds?: ReviewRound[];
  onOpenMobileMenu: () => void;
}

export function OrganizerWorkspaceNavbar({
  hackathon,
  activeRound,
  reviewRounds,
  onOpenMobileMenu,
}: OrganizerWorkspaceNavbarProps) {
  return (
    <header className="sticky top-0 z-40 flex h-16 w-full items-center justify-between border-b-3 border-[var(--hackhub-ink)] bg-white px-4 sm:px-6 shadow-[0_2px_0_var(--hackhub-ink)]">
      {/* Left: Mobile Menu + Back + Hackathon Info */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden flex h-9 w-9 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#F0F9FF] text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] active:translate-y-0.5"
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5 text-[var(--hackhub-ink)]" />
        </button>

        <Link
          to="/organizer/hackathons"
          className="hidden sm:flex items-center gap-1.5 text-xs font-bold text-[var(--hackhub-ink)]/70 hover:text-[#0284C7] rounded-lg px-2.5 py-1.5 border-2 border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)] hover:bg-[#F0F9FF] transition-colors"
          title="Exit Workspace"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>My Hackathons</span>
        </Link>

        <div className="h-6 w-px bg-[var(--hackhub-ink)]/20 hidden sm:block" />

        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#E0F2FE] text-[#0284C7] font-bold shadow-[2px_2px_0_var(--hackhub-ink)]">
            <Shield className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm sm:text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                {hackathon.title}
              </h1>
              <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/30">
                Organizer Workspace
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[var(--hackhub-ink)]/60">
              <StatusBadge status={hackathon.status} />
              <span className="hidden sm:inline font-mono text-[11px] text-[#0284C7] font-semibold capitalize">
                · {hackathon.lifecycleStage?.replace(/_/g, " ") || hackathon.status}
              </span>
              <span className="hidden md:inline text-[11px]">
                · {hackathon.numberOfRounds} round{hackathon.numberOfRounds > 1 ? "s" : ""}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Right: Timer + Actions + User Profile */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Global Navbar Status + Countdown System */}
        <HackathonStatusTimer
          hackathon={hackathon}
          activeRound={activeRound}
          reviewRounds={reviewRounds}
          role="organizer"
        />

        {/* Notifications */}
        <NotificationBell />

        {/* User Profile */}
        <ProfileDropdown variant="avatar" />
      </div>
    </header>
  );
}

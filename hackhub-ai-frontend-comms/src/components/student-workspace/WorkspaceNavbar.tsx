import { Link } from "react-router-dom";
import {
  ArrowLeft,
  MessageSquare,
  Menu,
} from "lucide-react";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ProfileDropdown } from "@/components/layout/ProfileDropdown";
import type { WorkspaceDeadline } from "@/api/studentWorkspace";
import { HackathonStatusTimer } from "@/components/common/HackathonStatusTimer";
import type { Hackathon, ReviewRound } from "@/types";

interface WorkspaceNavbarProps {
  hackathonId: string;
  hackathonTitle: string;
  hackathon?: Hackathon | any;
  reviewRounds?: ReviewRound[];
  deadline?: WorkspaceDeadline;
  onOpenMobileMenu: () => void;
}

export function WorkspaceNavbar({
  hackathonId,
  hackathonTitle,
  hackathon,
  reviewRounds,
  deadline,
  onOpenMobileMenu,
}: WorkspaceNavbarProps) {
  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-white)] px-4 sm:px-6 shadow-[0_4px_0_rgba(0,0,0,0.04)]">
      {/* LEFT: Mobile Toggle + Logo + Hackathon Name */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onOpenMobileMenu}
          className="rounded-xl border-2 border-[var(--hackhub-ink)] p-1.5 text-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] lg:hidden"
          aria-label="Open workspace navigation"
        >
          <Menu className="h-5 w-5" />
        </button>

        <Link
          to="/student/my-hackathons"
          title="Return to My Hackathons"
          className="hidden sm:flex items-center gap-1.5 rounded-full border-2 border-[var(--hackhub-ink)] bg-white px-3.5 py-1.5 text-xs font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] transition-all"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>My Hackathons</span>
        </Link>

        <div className="h-5 w-px bg-[var(--hackhub-ink-muted)] opacity-30 hidden sm:block" />

        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[var(--hackhub-orange)] text-xl font-bold font-[var(--font-display)] select-none">
            ✦
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-orange)] hidden md:inline">
                HackHub AI
              </span>
              <span className="text-xs text-[--color-muted] hidden md:inline">/</span>
              <h1 className="truncate text-sm sm:text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                {hackathonTitle || "Hackathon Workspace"}
              </h1>
            </div>
          </div>
        </div>
      </div>

      {/* CENTER & RIGHT: Dynamic Deadline + Messages + Notifications + Profile */}
      <div className="flex items-center gap-2 sm:gap-4">
        {/* Global Navbar Status + Countdown System */}
        <HackathonStatusTimer
          hackathon={hackathon || { _id: hackathonId, title: hackathonTitle }}
          reviewRounds={reviewRounds}
          deadline={deadline}
          role="student"
        />

        {/* Messages */}
        <Link
          to="/student/messages"
          title="Direct Messages & Announcements"
          className="relative rounded-xl border-2 border-[var(--hackhub-ink)] bg-white p-2 text-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] shadow-[2px_2px_0_var(--hackhub-ink)] transition-transform active:translate-y-0.5"
        >
          <MessageSquare className="h-4 w-4" />
        </Link>

        {/* Notifications */}
        <div className="shrink-0">
          <NotificationBell />
        </div>

        {/* Profile */}
        <ProfileDropdown variant="avatar" />
      </div>
    </header>
  );
}

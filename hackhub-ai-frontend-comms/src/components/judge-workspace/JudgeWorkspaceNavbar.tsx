import { Link } from "react-router-dom";
import {
  BookOpen,
  Menu,
  Gavel,
  Sparkles,
} from "lucide-react";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ProfileDropdown } from "@/components/layout/ProfileDropdown";
import { Button } from "@/components/ui/Button";
import { HackathonStatusTimer } from "@/components/common/HackathonStatusTimer";
import { normalizeRoundTitleForDisplay } from "@/lib/utils";
import type { Hackathon, ReviewRound } from "@/types";

interface JudgeWorkspaceNavbarProps {
  hackathon: Hackathon;
  activeRound?: ReviewRound | null;
  reviewRounds?: ReviewRound[];
  roundRole?: "mentor" | "judge" | "jury";
  onOpenMobileMenu: () => void;
  onMessageOrganizer: () => void;
  isMessagingOrganizer?: boolean;
}

export function JudgeWorkspaceNavbar({
  hackathon,
  activeRound,
  reviewRounds,
  roundRole = "judge",
  onOpenMobileMenu,
  onMessageOrganizer,
  isMessagingOrganizer = false,
}: JudgeWorkspaceNavbarProps) {
  return (
    <header className="sticky top-0 z-40 flex h-16 w-full items-center justify-between border-b border-slate-200/90 bg-white px-4 sm:px-6 shadow-2xs">
      {/* Left: Brand Logo + Problem Info + Breadcrumb */}
      <div className="flex items-center gap-3.5 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 active:bg-slate-100"
          aria-label="Open navigation menu"
        >
          <Menu className="h-4 w-4" />
        </button>

        {/* HackHub AI Logo */}
        <Link to="/" className="flex items-center gap-2 shrink-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-tr from-purple-700 via-indigo-600 to-purple-500 text-white shadow-xs">
            <Sparkles className="h-4 w-4" />
          </div>
          <span className="font-bold text-base text-slate-900 tracking-tight hidden sm:inline">
            HackHub AI
          </span>
        </Link>

        <div className="h-5 w-px bg-slate-200 hidden md:block" />

        {/* Problem context & round indicator */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="hidden sm:flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-purple-50 text-purple-600 border border-purple-200">
            <Gavel className="h-4 w-4" />
          </div>

          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-900 shrink-0">
              {hackathon.title}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                roundRole === "mentor"
                  ? "bg-sky-100 text-sky-800 border-sky-200"
                  : roundRole === "jury"
                  ? "bg-orange-100 text-orange-800 border-orange-200"
                  : "bg-purple-100 text-purple-800 border-purple-200"
              }`}
            >
              {roundRole === "mentor"
                ? "Mentor Workspace"
                : roundRole === "jury"
                ? "Independent Jury"
                : "Judge Workspace"}
            </span>
            <span className="text-xs text-slate-400 font-medium truncate hidden md:inline">
              › Round {activeRound?.roundNumber || 1} ({normalizeRoundTitleForDisplay(activeRound?.title, activeRound?.roundNumber || 1, hackathon?.hackathonType) || "Idea Submission"})
            </span>
          </div>
        </div>
      </div>

      {/* Right: Global Status Badge + Countdown Timer, Organizer Button, Notifications, Profile */}
      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
        {/* Global Navbar Status + Countdown System */}
        <HackathonStatusTimer
          hackathon={hackathon}
          activeRound={activeRound}
          reviewRounds={reviewRounds}
          role="judge"
        />

        {/* Message Organizer CTA */}
        <Button
          size="sm"
          variant="outline"
          onClick={onMessageOrganizer}
          loading={isMessagingOrganizer}
          className="hidden sm:flex items-center gap-1.5 text-xs font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shadow-2xs rounded-lg px-3 py-1.5"
        >
          <BookOpen className="h-3.5 w-3.5 text-slate-500" />
          <span>Organizer</span>
        </Button>

        {/* Notification Bell */}
        <NotificationBell />

        {/* User Profile */}
        <ProfileDropdown variant="judge-pill" />
      </div>
    </header>
  );
}

import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  Clock,
  BookOpen,
  Menu,
  Gavel,
  ChevronDown,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { initials } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import type { Hackathon, ReviewRound } from "@/types";

interface JudgeWorkspaceNavbarProps {
  hackathon: Hackathon;
  activeRound?: ReviewRound | null;
  onOpenMobileMenu: () => void;
  onMessageOrganizer: () => void;
  isMessagingOrganizer?: boolean;
}

export function JudgeWorkspaceNavbar({
  hackathon,
  activeRound,
  onOpenMobileMenu,
  onMessageOrganizer,
  isMessagingOrganizer = false,
}: JudgeWorkspaceNavbarProps) {
  const { user } = useAuth();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const computeDeadlineStatus = () => {
    const deadlineStr = activeRound?.deadline || hackathon.submissionDeadline;
    if (!deadlineStr) {
      return {
        text: activeRound ? `Round ${activeRound.roundNumber} Active` : "Evaluation Active",
        isUrgent: false,
      };
    }

    const target = new Date(deadlineStr).getTime();
    if (isNaN(target)) {
      return {
        text: "Evaluation Active",
        isUrgent: false,
      };
    }

    const diff = target - now;
    if (diff <= 0) {
      return {
        text: activeRound ? `Round ${activeRound.roundNumber} Deadline Passed` : "Deadline Passed",
        isUrgent: false,
      };
    }

    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    return {
      text: `${hours}h ${minutes}m ${seconds}s remaining`,
      isUrgent: hours < 6,
    };
  };

  const deadlineInfo = computeDeadlineStatus();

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
              PROBLEM
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200 shrink-0">
              Judge Workspace
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500 text-white shrink-0">
              Ongoing
            </span>
            <span className="text-xs text-slate-400 font-medium truncate hidden md:inline">
              › Round {activeRound?.roundNumber || 1} ({activeRound?.title || "Idea Submission"})
            </span>
          </div>
        </div>
      </div>

      {/* Right: Round Countdown, Organizer Button, Notifications, Profile */}
      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
        {/* Deadline countdown badge */}
        <div className="hidden md:flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50/70 text-amber-900 px-3 py-1 text-xs font-mono font-semibold shadow-2xs">
          <Clock className="h-3.5 w-3.5 text-amber-600 animate-pulse" />
          <span>{deadlineInfo.text}</span>
        </div>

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
        <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-500 text-white text-xs font-bold shadow-2xs">
            {initials(user?.name || "SA")}
          </div>
          <div className="hidden lg:flex flex-col text-left">
            <span className="text-xs font-bold text-slate-900 leading-tight">
              {user?.name || "Judge"}
            </span>
            <span className="text-[10px] font-medium text-slate-400 leading-tight">
              Judge
            </span>
          </div>
          <ChevronDown className="h-3.5 w-3.5 text-slate-400 hidden lg:block" />
        </div>
      </div>
    </header>
  );
}

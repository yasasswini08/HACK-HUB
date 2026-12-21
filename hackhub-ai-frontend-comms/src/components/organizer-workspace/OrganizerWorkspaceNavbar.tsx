import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  Clock,
  ArrowLeft,
  Menu,
  Shield,
  Layers,
  Sparkles,
  Check,
  Lock,
  Unlock,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ProfileDropdown } from "@/components/layout/ProfileDropdown";
import { initials } from "@/lib/utils";
import { StatusBadge } from "@/components/common/StatusBadge";
import { HackathonStatusTimer } from "@/components/common/HackathonStatusTimer";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import type { Hackathon, ReviewRound } from "@/types";

interface OrganizerWorkspaceNavbarProps {
  hackathon: Hackathon;
  activeRound?: ReviewRound | null;
  onOpenMobileMenu: () => void;
}

export function OrganizerWorkspaceNavbar({
  hackathon,
  activeRound,
  onOpenMobileMenu,
}: OrganizerWorkspaceNavbarProps) {
  const { user } = useAuth();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const computeDeadlineStatus = () => {
    if (activeRound) {
      if (activeRound.status === "completed") {
        return {
          text: `Round ${activeRound.roundNumber} Completed`,
          icon: <Check className="h-4 w-4 text-emerald-500" />,
          isUrgent: false,
        };
      }
      const roundStartMs = activeRound.startAt ? new Date(activeRound.startAt).getTime() : null;
      const roundEndMs = activeRound.deadline || activeRound.endAt ? new Date(activeRound.deadline || activeRound.endAt!).getTime() : null;
      const isManuallyOpened = Boolean((activeRound as any).manualOpenOverride);
      const isFutureOpening = roundStartMs !== null && now < roundStartMs && !isManuallyOpened;
      const isPassedDeadline = roundEndMs !== null && now >= roundEndMs;

      if (isFutureOpening) {
        return {
          text: `Round ${activeRound.roundNumber} Submissions Scheduled`,
          icon: <Clock className="h-4 w-4 text-amber-500" />,
          isUrgent: false,
        };
      }

      if (isPassedDeadline || activeRound.submissionStatus === "closed") {
        return {
          text: `Round ${activeRound.roundNumber} Submissions Closed`,
          icon: <Lock className="h-4 w-4 text-slate-500" />,
          isUrgent: false,
        };
      }

      if (activeRound.submissionStatus === "open") {
        return {
          text: `Round ${activeRound.roundNumber} Submissions Open`,
          icon: <Unlock className="h-4 w-4 text-emerald-500" />,
          isUrgent: false,
        };
      }
    }

    const deadlineStr =
      activeRound?.endAt ||
      activeRound?.deadline ||
      hackathon.submissionDeadline ||
      hackathon.registrationDeadline;
      
    if (!deadlineStr) {
      return {
        text: `Lifecycle: ${hackathon.lifecycleStage || hackathon.status}`,
        icon: <Clock className="h-4 w-4 text-[--color-muted]" />,
        isUrgent: false,
      };
    }

    const target = new Date(deadlineStr).getTime();
    if (isNaN(target)) {
      return {
        text: `Stage: ${hackathon.lifecycleStage || hackathon.status}`,
        icon: <Clock className="h-4 w-4 text-[--color-muted]" />,
        isUrgent: false,
      };
    }

    const diff = target - now;
    if (diff <= 0) {
      return {
        text: "Expired",
        icon: <Clock className="h-4 w-4 text-rose-500" />,
        isUrgent: false,
      };
    }

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    const timeStr =
      days > 0
        ? `${days}d ${hours}h remaining`
        : `${hours}h ${minutes}m ${seconds}s remaining`;

    return {
      text: timeStr,
      icon: <Clock className="h-4 w-4 text-[#0284C7] animate-pulse" />,
      isUrgent: days === 0 && hours < 6,
    };
  };

  const deadlineInfo = computeDeadlineStatus();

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

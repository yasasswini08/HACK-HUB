import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Clock,
  Trophy,
  ArrowLeft,
  MessageSquare,
  Menu,
  Gavel,
  ShieldAlert,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { initials } from "@/lib/utils";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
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
        icon: <Clock className="h-4 w-4 text-[--color-muted]" />,
        isUrgent: false,
      };
    }

    const target = new Date(deadlineStr).getTime();
    if (isNaN(target)) {
      return {
        text: "Evaluation Active",
        icon: <Clock className="h-4 w-4 text-[--color-muted]" />,
        isUrgent: false,
      };
    }

    const diff = target - now;
    if (diff <= 0) {
      return {
        text: activeRound ? `Round ${activeRound.roundNumber} Deadline Passed` : "Deadline Passed",
        icon: <Clock className="h-4 w-4 text-red-500" />,
        isUrgent: false,
      };
    }

    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    return {
      text: `${hours}h ${minutes}m ${seconds}s remaining`,
      icon: <Clock className="h-4 w-4 text-[var(--hackhub-orange)] animate-pulse" />,
      isUrgent: hours < 6,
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
          className="lg:hidden flex h-9 w-9 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] active:translate-y-0.5"
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" />
        </button>

        <Link
          to="/judge/hackathons"
          className="hidden sm:flex items-center gap-1.5 text-xs font-bold text-[var(--hackhub-ink)]/70 hover:text-[var(--hackhub-ink)] rounded-lg px-2.5 py-1.5 border-2 border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)] transition-colors"
          title="Exit Workspace"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Assigned Hackathons</span>
        </Link>

        <div className="h-6 w-px bg-[var(--hackhub-ink)]/20 hidden sm:block" />

        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-purple-100 text-purple-700 font-bold shadow-[2px_2px_0_var(--hackhub-ink)]">
            <Gavel className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm sm:text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                {hackathon.title}
              </h1>
              <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-300">
                Judge Workspace
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[var(--hackhub-ink)]/60">
              <StatusBadge status={hackathon.status} />
              {activeRound && (
                <span className="hidden sm:inline font-mono text-[11px]">
                  · Round {activeRound.roundNumber} ({activeRound.title})
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Right: Round Countdown, Message Organizer, Notifications, Profile */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Deadline countdown badge */}
        <div
          className={`hidden md:flex items-center gap-1.5 rounded-full border-2 border-[var(--hackhub-ink)] px-3 py-1 text-xs font-mono font-bold shadow-[2px_2px_0_var(--hackhub-ink)] ${
            deadlineInfo.isUrgent ? "bg-amber-100 text-amber-900" : "bg-[var(--hackhub-cream)] text-[var(--hackhub-ink)]"
          }`}
        >
          {deadlineInfo.icon}
          <span>{deadlineInfo.text}</span>
        </div>

        {/* Message Organizer CTA */}
        <Button
          size="sm"
          variant="outline"
          onClick={onMessageOrganizer}
          loading={isMessagingOrganizer}
          className="hidden sm:flex items-center gap-1.5 text-xs font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)]"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          <span>Organizer</span>
        </Button>

        {/* Notification Bell */}
        <NotificationBell />

        {/* User Avatar */}
        <div className="flex items-center gap-2 pl-1 sm:pl-2 border-l-2 border-[var(--hackhub-ink)]/15">
          <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-orange)] text-white text-xs font-bold shadow-[1px_1px_0_var(--hackhub-ink)]">
            {initials(user?.name || "Judge")}
          </div>
          <span className="hidden lg:inline text-xs font-bold text-[var(--hackhub-ink)]">
            {user?.name || "Judge"}
          </span>
        </div>
      </div>
    </header>
  );
}

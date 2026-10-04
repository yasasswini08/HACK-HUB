import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Clock,
  AlertTriangle,
  Trophy,
  ArrowLeft,
  Bell,
  MessageSquare,
  User,
  Menu,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { initials } from "@/lib/utils";
import type { WorkspaceDeadline } from "@/api/studentWorkspace";

interface WorkspaceNavbarProps {
  hackathonId: string;
  hackathonTitle: string;
  deadline?: WorkspaceDeadline;
  onOpenMobileMenu: () => void;
}

export function WorkspaceNavbar({
  hackathonId,
  hackathonTitle,
  deadline,
  onOpenMobileMenu,
}: WorkspaceNavbarProps) {
  const { user } = useAuth();
  const navigate = useNavigate();

  // Local tick for live countdown updates every second based on backend deadline
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Compute live remaining string from backend deadline ISO
  const computeLiveDeadline = () => {
    if (!deadline || !deadline.deadline) {
      if (deadline?.isResultsPublishingSoon) {
        return {
          text: "Results publishing soon",
          icon: <Trophy className="h-4 w-4 text-[var(--hackhub-orange)]" />,
          isUrgent: false,
          isExpired: false,
        };
      }
      return {
        text: deadline?.message || "No active deadline",
        icon: <Clock className="h-4 w-4 text-[--color-muted]" />,
        isUrgent: false,
        isExpired: false,
      };
    }

    const target = new Date(deadline.deadline).getTime();
    if (isNaN(target)) {
      return {
        text: deadline.message || "Active stage",
        icon: <Clock className="h-4 w-4 text-[--color-muted]" />,
        isUrgent: false,
        isExpired: false,
      };
    }

    const diff = target - now;

    if (diff <= 0) {
      return {
        text: `${deadline.stageName || "Stage"} closed`,
        icon: <Clock className="h-4 w-4 text-red-500" />,
        isUrgent: false,
        isExpired: true,
      };
    }

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    const isUrgent = diff < 6 * 60 * 60 * 1000; // < 6 hours

    let timeStr = "";
    if (days > 0) {
      timeStr = `${days}d ${hours}h ${minutes}m`;
    } else if (hours > 0) {
      timeStr = `${hours}h ${minutes}m ${seconds}s`;
    } else {
      timeStr = `${minutes}m ${seconds}s`;
    }

    const stageLabel = deadline.stageName || "Stage";

    return {
      text: `${stageLabel} closes in ${timeStr}`,
      icon: isUrgent ? (
        <AlertTriangle className="h-4 w-4 text-amber-500 animate-pulse" />
      ) : (
        <Clock className="h-4 w-4 text-[var(--hackhub-orange)]" />
      ),
      isUrgent,
      isExpired: false,
    };
  };

  const currentDeadlineInfo = computeLiveDeadline();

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
          className="hidden sm:flex items-center gap-1.5 rounded-xl border-2 border-transparent px-2.5 py-1 text-xs font-semibold text-[--color-muted] hover:border-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] hover:text-[var(--hackhub-ink)] transition-all"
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
        {/* Dynamic Deadline Indicator */}
        <div
          className={`flex items-center gap-2 rounded-full border-2 px-3 py-1 text-xs sm:text-sm font-semibold transition-colors ${
            currentDeadlineInfo.isUrgent
              ? "border-amber-500 bg-amber-50 text-amber-900 shadow-[0_2px_0_rgba(245,158,11,0.3)] animate-pulse"
              : currentDeadlineInfo.isExpired
              ? "border-red-400 bg-red-50 text-red-800"
              : "border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
          }`}
          title={
            deadline?.deadline
              ? `Deadline: ${new Date(deadline.deadline).toLocaleString()}`
              : "Current Stage Status"
          }
        >
          {currentDeadlineInfo.icon}
          <span className="truncate max-w-[150px] sm:max-w-[280px]">
            {currentDeadlineInfo.text}
          </span>
        </div>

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
        <div
          onClick={() => navigate("/student/settings")}
          title={user?.name || "Profile"}
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-orange)] font-bold text-white shadow-[2px_2px_0_var(--hackhub-ink)] hover:opacity-90"
        >
          {user?.name ? initials(user.name) : <User className="h-4 w-4" />}
        </div>
      </div>
    </header>
  );
}

import { useState, useEffect, useRef, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  LayoutDashboard,
  Trophy,
  ClipboardList,
  Plus,
  GraduationCap,
  ShieldCheck,
  BarChart3,
  MessageSquare,
  Settings,
  LogOut,
  User as UserIcon,
  ChevronDown,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { RoleBadge } from "@/components/common/RoleBadge";
import { initials, cn } from "@/lib/utils";
import type { Role } from "@/types";

interface ProfileMenuItem {
  to: string;
  label: string;
  icon: ReactNode;
  badge?: string;
}

const roleNavLinks: Record<Role, ProfileMenuItem[]> = {
  student: [
    { to: "/student", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
    { to: "/student/hackathons", label: "Explore Hackathons", icon: <Trophy className="h-4 w-4" /> },
    { to: "/student/my-hackathons", label: "My Hackathons & Teams", icon: <ClipboardList className="h-4 w-4" /> },
    { to: "/student/originality-precheck", label: "Originality Pre-Check", icon: <ShieldCheck className="h-4 w-4" /> },
    { to: "/student/messages", label: "Messages", icon: <MessageSquare className="h-4 w-4" /> },
  ],
  organizer: [
    { to: "/organizer", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
    { to: "/organizer/hackathons", label: "My Hackathons", icon: <Trophy className="h-4 w-4" /> },
    { to: "/organizer/hackathons/new", label: "Create Hackathon", icon: <Plus className="h-4 w-4" /> },
    { to: "/organizer/messages", label: "Messages", icon: <MessageSquare className="h-4 w-4" /> },
  ],
  judge: [
    { to: "/judge", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
    { to: "/judge/hackathons", label: "Assigned Hackathons", icon: <GraduationCap className="h-4 w-4" /> },
    { to: "/judge/messages", label: "Messages", icon: <MessageSquare className="h-4 w-4" /> },
  ],
  admin: [
    { to: "/admin", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
    { to: "/admin/users", label: "User Management", icon: <ShieldCheck className="h-4 w-4" /> },
    { to: "/admin/analytics", label: "Platform Analytics", icon: <BarChart3 className="h-4 w-4" /> },
  ],
};

export interface ProfileDropdownProps {
  variant?: "pill" | "avatar" | "judge-pill";
  className?: string;
}

export function ProfileDropdown({ variant = "pill", className }: ProfileDropdownProps) {
  const [open, setOpen] = useState(false);
  const [imgError, setImgError] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { user, role, logout } = useAuth();
  const navigate = useNavigate();

  // Close dropdown on click outside
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  // Close dropdown on Escape key and return focus
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    if (open) {
      document.addEventListener("keydown", handleKeyDown);
      return () => document.removeEventListener("keydown", handleKeyDown);
    }
  }, [open]);

  const handleLogout = () => {
    setOpen(false);
    logout();
    navigate("/login");
  };

  const roleColor =
    role === "organizer"
      ? "bg-[#0284C7]"
      : role === "judge"
      ? "bg-[#8B5CF6]"
      : role === "admin"
      ? "bg-[#1F2937]"
      : "bg-[var(--hackhub-orange)]";

  const navItems = role ? roleNavLinks[role] || [] : [];

  return (
    <div className={cn("relative inline-block text-left", className)} ref={containerRef}>
      {/* ── Trigger: Pill variant (Dashboard Layout) ── */}
      {variant === "pill" && (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="User profile menu"
          className={cn(
            "flex items-center gap-2.5 rounded-full border-2 border-[var(--hackhub-ink)] py-1 pl-1.5 pr-3 transition-all duration-150 cursor-pointer select-none",
            open
              ? "bg-[var(--hackhub-cream)] shadow-[2px_2px_0_var(--hackhub-ink)] translate-y-0.5"
              : "hover:bg-[var(--hackhub-cream)] shadow-[2px_2px_0_var(--hackhub-ink)]"
          )}
        >
          <div
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-white border-2 border-[var(--hackhub-ink)] overflow-hidden shrink-0",
              roleColor
            )}
          >
            {user?.githubAvatarUrl && !imgError ? (
              <img
                src={user.githubAvatarUrl}
                alt={user.name}
                onError={() => setImgError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              initials(user?.name || "?")
            )}
          </div>
          <div className="hidden sm:block leading-tight text-left min-w-0 max-w-[120px] md:max-w-[160px]">
            <p className="text-xs font-bold text-[var(--hackhub-ink)] truncate">
              {user?.name || "User"}
            </p>
          </div>
          {role && <RoleBadge role={role} />}
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 text-[var(--hackhub-ink)]/70 transition-transform duration-200 shrink-0",
              open && "rotate-180"
            )}
          />
        </button>
      )}

      {/* ── Trigger: Avatar variant (Workspace Navbar & Hackathon Base) ── */}
      {variant === "avatar" && (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="User profile menu"
          title={`Signed in as ${user?.name || "User"}`}
          className={cn(
            "flex h-9 w-9 items-center justify-center rounded-full border-2 border-[var(--hackhub-ink)] font-bold text-white shadow-[2px_2px_0_var(--hackhub-ink)] text-xs cursor-pointer transition-all duration-150 select-none overflow-hidden",
            roleColor,
            open
              ? "translate-y-0.5 shadow-none ring-2 ring-[var(--hackhub-ink)]"
              : "hover:opacity-90 active:translate-y-0.5"
          )}
        >
          {user?.githubAvatarUrl && !imgError ? (
            <img
              src={user.githubAvatarUrl}
              alt={user?.name || "User"}
              onError={() => setImgError(true)}
              className="h-full w-full object-cover"
            />
          ) : user?.name ? (
            initials(user.name)
          ) : (
            <UserIcon className="h-4 w-4" />
          )}
        </button>
      )}

      {/* ── Trigger: Judge Pill variant (Judge Workspace) ── */}
      {variant === "judge-pill" && (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Judge profile menu"
          className={cn(
            "flex items-center gap-2 pl-2 border-l border-slate-200 cursor-pointer transition-all duration-150 rounded-lg p-1 hover:bg-slate-50",
            open && "bg-slate-100"
          )}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-500 text-white text-xs font-bold shadow-2xs shrink-0 overflow-hidden">
            {user?.githubAvatarUrl && !imgError ? (
              <img
                src={user.githubAvatarUrl}
                alt={user.name}
                onError={() => setImgError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              initials(user?.name || "SA")
            )}
          </div>
          <div className="hidden lg:flex flex-col text-left min-w-0 max-w-[120px]">
            <span className="text-xs font-bold text-slate-900 leading-tight truncate">
              {user?.name || "Judge"}
            </span>
            <span className="text-[10px] font-medium text-slate-400 leading-tight">
              Judge
            </span>
          </div>
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 text-slate-400 hidden lg:block transition-transform duration-200",
              open && "rotate-180"
            )}
          />
        </button>
      )}

      {/* ── Animated Dropdown Popup ── */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8 }}
            transition={{ duration: 0.15, ease: [0.16, 0.84, 0.24, 1] }}
            role="menu"
            aria-orientation="vertical"
            aria-labelledby="user-menu-button"
            className="absolute right-0 top-full mt-2 z-50 w-72 sm:w-80 rounded-[20px] border-3 border-[var(--hackhub-ink)] bg-white shadow-[0_8px_0_var(--hackhub-ink)] overflow-hidden max-w-[calc(100vw-2rem)]"
          >
            {/* 1. User Identity Header */}
            <div className="bg-[var(--hackhub-cream)] p-4 border-b-2 border-[var(--hackhub-ink)]/10">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={cn(
                    "flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white border-2 border-[var(--hackhub-ink)] overflow-hidden shadow-[2px_2px_0_var(--hackhub-ink)]",
                    roleColor
                  )}
                >
                  {user?.githubAvatarUrl && !imgError ? (
                    <img
                      src={user.githubAvatarUrl}
                      alt={user?.name || "User"}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    initials(user?.name || "?")
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] truncate">
                      {user?.name || "Participant"}
                    </p>
                    {role && <RoleBadge role={role} />}
                  </div>
                  <p className="text-xs text-[var(--hackhub-ink-muted)] truncate mt-0.5">
                    {user?.email || "Signed in"}
                  </p>
                  {user?.githubUsername && (
                    <p className="text-[10px] font-mono text-[var(--hackhub-ink-muted)] flex items-center gap-1 mt-1">
                      <span className="font-bold text-[var(--hackhub-orange)]">GitHub:</span>
                      @{user.githubUsername}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* 2. Role-Specific Navigation Menu */}
            <div className="p-2 space-y-0.5">
              <p className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--hackhub-ink-muted)]">
                Navigation
              </p>
              {navItems.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setOpen(false)}
                  role="menuitem"
                  tabIndex={0}
                  className="flex items-center gap-3 rounded-xl px-3 py-2 text-xs font-bold text-[var(--hackhub-ink)] transition-colors hover:bg-[var(--hackhub-cream)] hover:text-[var(--hackhub-orange)]"
                >
                  <span className="text-[var(--hackhub-ink-muted)]">{item.icon}</span>
                  <span className="flex-1">{item.label}</span>
                  {item.badge && (
                    <span className="rounded-full bg-[var(--hackhub-orange-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--hackhub-orange)]">
                      {item.badge}
                    </span>
                  )}
                </Link>
              ))}
            </div>

            <div className="h-px bg-[var(--hackhub-ink)]/10 mx-2" />

            {/* 3. Account Settings & Sign Out */}
            <div className="p-2 space-y-0.5">
              <Link
                to={`/${role || "student"}/settings`}
                onClick={() => setOpen(false)}
                role="menuitem"
                tabIndex={0}
                className="flex items-center gap-3 rounded-xl px-3 py-2 text-xs font-bold text-[var(--hackhub-ink)] transition-colors hover:bg-[var(--hackhub-cream)] hover:text-[#0284C7]"
              >
                <Settings className="h-4 w-4 text-[var(--hackhub-ink-muted)]" />
                <span>Account Settings</span>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                role="menuitem"
                tabIndex={0}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-xs font-bold text-[var(--hackhub-red-dark)] transition-colors hover:bg-[var(--hackhub-red-soft)]"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign out</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

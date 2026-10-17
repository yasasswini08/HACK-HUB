import { type ReactNode, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  LayoutDashboard,
  Trophy,
  Users,
  FileText,
  Gavel,
  BarChart3,
  Sparkles,
  Settings,
  LogOut,
  Menu,
  X,
  GraduationCap,
  ClipboardList,
  ShieldCheck,
  Award,
  MessageSquare,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { RoleBadge } from "@/components/common/RoleBadge";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { PageTransition } from "@/components/motion/PageTransition";
import { initials, cn } from "@/lib/utils";
import type { Role } from "@/types";

/* ─── Navigation Items ─── */

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
  comingSoon?: boolean;
}

const navByRole: Record<Role, NavItem[]> = {
  student: [
    { to: "/student", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" />, end: true },
    { to: "/student/hackathons", label: "Explore Hackathons", icon: <Trophy className="h-4 w-4" /> },
    { to: "/student/my-hackathons", label: "My Hackathons & Teams", icon: <ClipboardList className="h-4 w-4" /> },
    { to: "/student/originality-precheck", label: "Originality Pre-Check", icon: <ShieldCheck className="h-4 w-4" /> },
    { to: "/student/messages", label: "Messages", icon: <MessageSquare className="h-4 w-4" /> },
    { to: "/student/certificates", label: "Certificates", icon: <Award className="h-4 w-4" />, comingSoon: true },
    { to: "/student/mentor", label: "AI Mentor Chat", icon: <Sparkles className="h-4 w-4" />, comingSoon: true },
  ],
  organizer: [
    { to: "/organizer", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" />, end: true },
    { to: "/organizer/hackathons", label: "My Hackathons", icon: <Trophy className="h-4 w-4" /> },
    { to: "/organizer/hackathons/new", label: "Create Hackathon", icon: <FileText className="h-4 w-4" /> },
    { to: "/organizer/messages", label: "Messages", icon: <MessageSquare className="h-4 w-4" /> },
  ],
  judge: [
    { to: "/judge", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" />, end: true },
    { to: "/judge/hackathons", label: "Assigned Hackathons", icon: <GraduationCap className="h-4 w-4" /> },
    { to: "/judge/messages", label: "Messages", icon: <MessageSquare className="h-4 w-4" /> },
  ],
  admin: [
    { to: "/admin", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" />, end: true },
    { to: "/admin/users", label: "User Management", icon: <ShieldCheck className="h-4 w-4" /> },
    { to: "/admin/analytics", label: "Platform Analytics", icon: <BarChart3 className="h-4 w-4" /> },
  ],
};

/* ─── Component ─── */

export function DashboardLayout() {
  const { user, role, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  if (!role) return null;
  const items = navByRole[role];

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  return (
    <div className="flex min-h-screen bg-[var(--hackhub-cream)]">
      {/* ── Sidebar ── */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-[var(--hackhub-white)] border-r-3 border-[var(--hackhub-ink)]",
          "transition-transform duration-250 ease-[cubic-bezier(0.25,0.46,0.45,0.94)]",
          "lg:static lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        {/* Logo */}
        <div className="flex h-16 shrink-0 items-center gap-2.5 border-b-3 border-[var(--hackhub-ink)] px-5">
          <span className="text-[var(--hackhub-orange)] text-xl font-bold font-[var(--font-display)]">✦</span>
          <span className="text-[15px] font-bold tracking-tight text-[var(--hackhub-ink)] font-[var(--font-display)]">
            HackHub AI
          </span>
          <button
            className="ml-auto rounded-2xl p-1 text-[var(--hackhub-ink-muted)] hover:bg-[var(--hackhub-cream)] hover:text-[var(--hackhub-ink)] transition-colors lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto p-3 scrollbar-thin">
          <div className="flex flex-col gap-0.5">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  cn(
                    "group relative flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-bold transition-all duration-200",
                    role === "organizer"
                      ? isActive
                        ? "bg-[#E0F2FE] text-[#0284C7] border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] -translate-y-0.5"
                        : "text-[var(--hackhub-ink)] hover:bg-[#F0F9FF] hover:text-[#0284C7]"
                      : role === "judge"
                        ? isActive
                          ? "bg-purple-100 text-purple-900 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] -translate-y-0.5"
                          : "text-[var(--hackhub-ink)] hover:bg-purple-50 hover:text-purple-700"
                        : isActive
                          ? "bg-[var(--hackhub-orange-soft)] text-[var(--hackhub-orange)]"
                          : "text-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)]"
                  )
                }
              >
                {item.icon}
                <span className="flex-1">{item.label}</span>
                {item.comingSoon && (
                  <span className="rounded-full bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--hackhub-ink-muted)]">
                    SOON
                  </span>
                )}
              </NavLink>
            ))}
          </div>
        </nav>

        {/* Sidebar Footer */}
        <div className="shrink-0 border-t-3 border-[var(--hackhub-ink)] p-3">
          <NavLink
            to={`/${role}/settings`}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              cn(
                "flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-bold transition-all duration-200",
                role === "organizer"
                  ? isActive
                    ? "bg-[#E0F2FE] text-[#0284C7] border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] -translate-y-0.5"
                    : "text-[var(--hackhub-ink)] hover:bg-[#F0F9FF] hover:text-[#0284C7]"
                  : role === "judge"
                    ? isActive
                      ? "bg-purple-100 text-purple-900 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] -translate-y-0.5"
                      : "text-[var(--hackhub-ink)] hover:bg-purple-50 hover:text-purple-700"
                    : isActive
                      ? "bg-[var(--hackhub-orange-soft)] text-[var(--hackhub-orange)]"
                      : "text-[var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)]"
              )
            }
          >
            <Settings className="h-4 w-4" />
            Settings
          </NavLink>
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-bold text-[var(--hackhub-red-dark)] transition-all duration-200 hover:bg-[var(--hackhub-red-soft)]"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      </aside>

      {/* ── Mobile Backdrop ── */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-30 bg-[var(--hackhub-ink)]/30 lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* ── Main Column ── */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Header */}
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-white)] px-4 lg:px-8">
          <button
            className="rounded-2xl p-1.5 text-[var(--hackhub-ink-muted)] hover:bg-[var(--hackhub-cream)] hover:text-[var(--hackhub-ink)] transition-colors lg:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="Open sidebar"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="flex-1" />

          <NotificationBell />

          <div className="flex items-center gap-2.5 rounded-full border-2 border-[var(--hackhub-ink)] py-1.5 pl-1.5 pr-3 transition-colors hover:bg-[var(--hackhub-cream)]">
            <div
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold text-white border-2 border-[var(--hackhub-ink)]",
                role === "organizer" ? "bg-[#0284C7]" : "bg-[var(--hackhub-orange)]"
              )}
            >
              {user ? initials(user.name) : "?"}
            </div>
            <div className="hidden sm:block leading-tight">
              <p className="text-sm font-bold text-[var(--hackhub-ink)]">{user?.name}</p>
            </div>
            {role && <RoleBadge role={role} />}
          </div>
        </header>

        {/* Page Content with Transition */}
        <main className="flex-1 p-4 lg:p-8">
          <PageTransition>
            <Outlet />
          </PageTransition>
        </main>
      </div>
    </div>
  );
}

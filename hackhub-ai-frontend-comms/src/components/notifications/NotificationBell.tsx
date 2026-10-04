import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, Check, CheckCheck, Info, Sparkles } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useNotifications, useMarkNotificationRead, useMarkAllNotificationsRead } from "@/hooks/useNotifications";
import { useAuth } from "@/hooks/useAuth";
import { formatDate } from "@/lib/utils";
import { EmptyState } from "@/components/ui/EmptyState";
import type { AppNotification } from "@/types";

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { user } = useAuth();
  
  const { data } = useNotifications();
  const markReadMut = useMarkNotificationRead();
  const markAllReadMut = useMarkAllNotificationsRead();
  
  const notifications = data?.notifications ?? [];
  const unreadCount = data?.unreadCount ?? 0;
  
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);
  
  const handleClick = (n: AppNotification) => {
    if (!n.read) markReadMut.mutate(n._id);
    if (n.actionUrl) {
      navigate(n.actionUrl);
      setOpen(false);
    }
  };
  
  return (
    <div className="relative" ref={ref}>
      <button
        className="relative flex h-9 w-9 items-center justify-center rounded-full text-[var(--hackhub-ink)] transition-all duration-200 hover:bg-[var(--hackhub-cream)] hover:scale-105"
        onClick={() => setOpen((v) => !v)}
        aria-label="Notifications"
      >
        <Bell className="h-5 w-5" />
        <AnimatePresence>
          {unreadCount > 0 && (
            <motion.span
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              className="absolute right-0 top-0 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--hackhub-orange)] px-1 text-[10px] font-bold text-white border-2 border-[var(--hackhub-ink)]"
            >
              {unreadCount > 9 ? "9+" : unreadCount}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: 0.2, ease: [0.16, 0.84, 0.24, 1] }}
            className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-[24px] border-3 border-[var(--hackhub-ink)] bg-white shadow-[0_8px_0_var(--hackhub-ink)]"
          >
            <div className="flex items-center justify-between border-b-2 border-[var(--hackhub-ink)]/10 bg-[var(--hackhub-cream)] px-4 py-3">
              <p className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Notifications {unreadCount > 0 && <span className="ml-1 rounded-full bg-[var(--hackhub-orange)] px-2 py-0.5 text-xs text-white border border-[var(--hackhub-ink)]">{unreadCount}</span>}
              </p>
              {unreadCount > 0 && (
                <button
                  className="flex items-center gap-1 text-xs font-bold text-[var(--hackhub-orange)] transition-colors hover:text-[var(--hackhub-ink)]"
                  onClick={() => markAllReadMut.mutate()}
                >
                  <CheckCheck className="h-3.5 w-3.5" /> Mark all read
                </button>
              )}
            </div>

            <div className="max-h-[360px] overflow-y-auto">
              {notifications.length === 0 ? (
                <div className="p-6">
                  <EmptyState icon={<Bell className="h-5 w-5" />} title="All caught up" description="You have no notifications." />
                </div>
              ) : (
                <div className="flex flex-col">
                  {notifications.slice(0, 5).map((n) => (
                    <button
                      key={n._id}
                      onClick={() => handleClick(n)}
                      className="group flex w-full items-start gap-3 border-b border-[var(--hackhub-ink)]/10 p-4 text-left last:border-0 hover:bg-[var(--hackhub-cream)] transition-colors"
                    >
                      <div className="mt-0.5 rounded-full bg-[var(--hackhub-blue)]/20 border-2 border-[var(--hackhub-ink)] p-1.5 text-[var(--hackhub-ink)]">
                        {n.title.toLowerCase().includes("success") ? <Sparkles className="h-4 w-4" /> : <Info className="h-4 w-4" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-[var(--hackhub-ink)] group-hover:text-[var(--hackhub-orange)] transition-colors">{n.title}</p>
                        {n.body && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--hackhub-ink)]/60">{n.body}</p>}
                        <p className="mt-1.5 text-[11px] font-medium text-[var(--hackhub-ink)]/40">{formatDate(n.createdAt)}</p>
                      </div>
                      {!n.read && (
                        <div className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--hackhub-orange)] border border-[var(--hackhub-ink)]" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
            
            <Link
              to={`/${user?.role || "student"}/notifications`}
              onClick={() => setOpen(false)}
              className="block border-t-2 border-[var(--hackhub-ink)]/10 bg-[var(--hackhub-cream)] p-2.5 text-center text-xs font-bold text-[var(--hackhub-ink)]/60 transition-colors hover:bg-[var(--hackhub-orange)]/10 hover:text-[var(--hackhub-ink)]"
            >
              View all notifications →
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

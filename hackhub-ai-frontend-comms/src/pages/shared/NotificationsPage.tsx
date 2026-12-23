import { Bell, CheckCheck } from "lucide-react";
import { useNotifications, useMarkAllNotificationsRead, useMarkNotificationRead } from "@/hooks/useNotifications";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";

const typeIcons: Record<string, string> = {
  registration_confirmed: "✓",
  registration_confirmation: "✓",
  payment_verified: "💳",
  payment_verification: "💳",
  team_formed: "👥",
  problem_allocated: "🧩",
  problem_allocation: "🧩",
  round_started: "🏁",
  round_closed: "🔒",
  round_unlocked: "🔓",
  schedule_updated: "🗓️",
  evaluation_assigned: "📋",
  evaluation_started: "⚙️",
  evaluation_completed: "✅",
  ai_evaluation_completed: "🤖",
  judgment_needed: "⚖️",
  results_published: "🏆",
  results_corrected: "📝",
  announcement: "📢",
  deadline_reminder: "⏰",
  round_deadline_reminder: "⏰",
  message_received: "💬",
  team_disqualified: "⛔",
  system: "🔔",
};

export function NotificationsPage() {
  const { data, isLoading } = useNotifications();
  const markAllRead = useMarkAllNotificationsRead();
  const markRead = useMarkNotificationRead();

  const notifications = data?.notifications || [];
  const unreadCount = notifications.filter((n: any) => !n.read).length;

  if (isLoading) return <Spinner label="Loading notifications..." />;

  return (
    <div className="mx-auto max-w-3xl py-8">
      {/* Header */}
      <div className="mb-6 flex items-center justify-between px-4 sm:px-0">
        <div>
          <h1 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Notifications</h1>
          <p className="mt-1 text-sm text-[var(--hackhub-ink)]/60">
            {unreadCount > 0 ? `${unreadCount} unread` : "All caught up ✦"}
          </p>
        </div>
        {unreadCount > 0 && (
          <button
            onClick={() => markAllRead.mutate()}
            disabled={markAllRead.isPending}
            className={cn(
              "inline-flex items-center gap-2 rounded-2xl border-2 border-[var(--hackhub-ink)]",
              "px-3 py-2 text-sm font-bold text-[var(--hackhub-ink)]",
              "bg-white shadow-[0_3px_0_var(--hackhub-ink)]",
              "transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_5px_0_var(--hackhub-ink)]",
              "active:translate-y-[1px] active:shadow-[0_1px_0_var(--hackhub-ink)]",
              "disabled:opacity-50"
            )}
          >
            <CheckCheck className="h-4 w-4" />
            Mark all read
          </button>
        )}
      </div>

      {/* Notification List */}
      {notifications.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-6 w-6" />}
          title="No notifications"
          description="You're all caught up. Notifications will appear here."
        />
      ) : (
        <div className="space-y-2 px-4 sm:px-0">
          {notifications.map((notif: any) => (
            <button
              key={notif._id}
              onClick={() => {
                if (!notif.read) markRead.mutate(notif._id);
                if (notif.actionUrl) window.location.href = notif.actionUrl;
              }}
              className={cn(
                "w-full text-left rounded-2xl border-2 border-[var(--hackhub-ink)] p-4 transition-all duration-200",
                notif.read
                  ? "bg-white"
                  : "bg-[var(--hackhub-orange)]/8",
                "hover:-translate-y-0.5 hover:shadow-[0_4px_0_var(--hackhub-ink)]"
              )}
            >
              <div className="flex items-start gap-3">
                <span className="mt-0.5 text-lg shrink-0">
                  {typeIcons[notif.type] || "📌"}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className={cn(
                      "text-sm truncate",
                      notif.read ? "font-medium text-[var(--hackhub-ink)]/70" : "font-bold text-[var(--hackhub-ink)]"
                    )}>
                      {notif.title}
                    </h3>
                    {!notif.read && (
                      <div className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--hackhub-orange)] border border-[var(--hackhub-ink)]" />
                    )}
                  </div>
                  {notif.body && (
                    <p className="mt-0.5 text-xs text-[var(--hackhub-ink)]/50 line-clamp-2">{notif.body}</p>
                  )}
                  <p className="mt-1 text-[10px] font-medium text-[var(--hackhub-ink)]/40">
                    {notif.createdAt ? formatDistanceToNow(new Date(notif.createdAt), { addSuffix: true }) : ""}
                  </p>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

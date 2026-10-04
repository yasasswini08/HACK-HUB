import { Link } from "react-router-dom";
import {
  Megaphone,
  AlertTriangle,
  Clock,
  User,
  MessageSquare,
  ShieldAlert,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";

interface AnnouncementsSectionProps {
  data: StudentWorkspaceData;
}

export function AnnouncementsSection({ data }: AnnouncementsSectionProps) {
  const { announcements, hackathon } = data;

  const getPriorityBadge = (priority: string) => {
    switch (priority) {
      case "critical":
        return <Badge tone="danger">Critical</Badge>;
      case "urgent":
        return <Badge tone="warning">Urgent</Badge>;
      default:
        return <Badge tone="muted">Announcement</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Header Banner */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <Badge tone="primary">Organizer Broadcasts</Badge>
            <h2 className="text-2xl sm:text-3xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              Announcements
            </h2>
            <p className="text-xs sm:text-sm text-[--color-muted]">
              Official updates, schedule revisions, and broadcasts from {hackathon.title} organizers.
            </p>
          </div>
          <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3.5 py-2 text-xs font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]">
            {announcements.length} Total Announcements
          </div>
        </div>
      </div>

      {/* 2. Announcements List */}
      {announcements.length === 0 ? (
        <Card className="p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-slate-100 text-slate-500 shadow-[2px_2px_0_var(--hackhub-ink)]">
            <Megaphone className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            No announcements yet
          </h3>
          <p className="mt-1 text-xs text-[--color-muted] max-w-sm mx-auto">
            When organizers publish important updates or deadline revisions, they will appear here and trigger in-app & email notifications.
          </p>
        </Card>
      ) : (
        <div className="space-y-4">
          {announcements.map((ann) => (
            <Card
              key={ann._id}
              className={`p-6 transition-all ${
                ann.priority === "critical"
                  ? "border-red-400 bg-red-50/20"
                  : ann.priority === "urgent"
                  ? "border-amber-300 bg-amber-50/20"
                  : ""
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {getPriorityBadge(ann.priority)}
                  <span className="text-xs text-[--color-muted] flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {new Date(ann.createdAt).toLocaleDateString([], {
                      dateStyle: "medium",
                    })}{" "}
                    •{" "}
                    {new Date(ann.createdAt).toLocaleTimeString([], {
                      timeStyle: "short",
                    })}
                  </span>
                </div>

                <span className="text-xs font-semibold text-[--color-muted] flex items-center gap-1">
                  <User className="h-3 w-3" />
                  {ann.senderName || "Hackathon Organizer"}
                </span>
              </div>

              <h3 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
                {ann.title}
              </h3>

              <div className="mt-2 text-xs sm:text-sm text-slate-700 whitespace-pre-line leading-relaxed">
                {ann.message}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

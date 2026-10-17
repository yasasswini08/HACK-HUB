import { Link } from "react-router-dom";
import {
  Calendar,
  Users,
  Layers,
  ArrowRight,
  Gavel,
  CheckCircle2,
  Clock,
  ExternalLink,
} from "lucide-react";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/Button";
import { formatDate } from "@/lib/utils";
import type { Hackathon } from "@/types";

export function JudgeHackathonCard({ hackathon }: { hackathon: Hackathon }) {
  const organizerName =
    typeof hackathon.organizer === "string"
      ? "Organizer"
      : hackathon.organizer?.name || "Organizer";

  const stats = hackathon.evaluationStats || {
    assignedTeamsCount: 0,
    completedEvaluationsCount: 0,
    draftEvaluationsCount: 0,
    pendingEvaluationsCount: 0,
    progressPercentage: 0,
  };

  return (
    <div className="flex flex-col justify-between p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_10px_0_var(--hackhub-ink)]">
      <div>
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[var(--hackhub-ink)] line-clamp-1 font-[var(--font-display)]">
              {hackathon.title}
            </h3>
            <p className="text-xs text-[var(--hackhub-ink)]/60">by {organizerName}</p>
          </div>
          <StatusBadge status={hackathon.status} />
        </div>

        {/* Description */}
        <p className="mt-2 text-sm text-[var(--hackhub-ink)]/70 line-clamp-2">
          {hackathon.description || "No description provided."}
        </p>

        {/* Evaluation Progress Metric */}
        <div className="mt-4 rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50 p-3 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--hackhub-ink)]">
            <span className="flex items-center gap-1.5">
              <Gavel className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" /> Evaluation Progress
            </span>
            <span className="font-mono text-emerald-700">{stats.progressPercentage}%</span>
          </div>

          {/* Progress Bar */}
          <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, Math.max(0, stats.progressPercentage))}%` }}
            />
          </div>

          <div className="grid grid-cols-3 gap-1 pt-1 text-[11px] text-[var(--hackhub-ink)]/70">
            <div>
              <span className="block font-bold text-[var(--hackhub-ink)]">{stats.assignedTeamsCount}</span>
              <span>Assigned</span>
            </div>
            <div>
              <span className="block font-bold text-emerald-600">{stats.completedEvaluationsCount}</span>
              <span>Completed</span>
            </div>
            <div>
              <span className="block font-bold text-amber-600">{stats.pendingEvaluationsCount}</span>
              <span>Pending</span>
            </div>
          </div>
        </div>

        {/* Hackathon Details */}
        <div className="mt-3 space-y-1.5 text-xs text-[var(--hackhub-ink)]/60">
          <div className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            <span>
              {hackathon.submissionDeadline
                ? `Submission deadline: ${formatDate(hackathon.submissionDeadline, false)}`
                : `Created: ${formatDate(hackathon.createdAt, false)}`}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 shrink-0" />
            <span>
              {hackathon.numberOfRounds} round{hackathon.numberOfRounds > 1 ? "s" : ""}
              {hackathon.reviewRoundsCreated > 0
                ? ` (${hackathon.reviewRoundsCreated} configured)`
                : ""}
            </span>
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="mt-5 pt-3 border-t-2 border-[var(--hackhub-ink)]/10">
        <Link to={`/judge/hackathons/${hackathon._id}`} className="block">
          <Button className="w-full gap-2 font-bold justify-center bg-[var(--hackhub-ink)] hover:bg-[var(--hackhub-ink)]/90 text-white shadow-[0_3px_0_var(--hackhub-ink)]">
            Open Workspace <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>
    </div>
  );
}

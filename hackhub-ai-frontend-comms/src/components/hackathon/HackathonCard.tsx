import { Link } from "react-router-dom";
import {
  Calendar,
  Users,
  Layers,
  ArrowRight,
  ArrowUpRight,
  Clock,
  ShieldCheck,
  Trophy,
} from "lucide-react";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/Button";
import { formatDate, timeRemaining, computeRegistrationStatus, resolveHackathonTimezone } from "@/lib/utils";
import type { Hackathon } from "@/types";

interface HackathonCardProps {
  hackathon: Hackathon;
  basePath: string;
  variant?: "default" | "organizer";
}

/**
 * Dedicated Organizer Hackathon Card matching the Judge Dashboard's dimensional
 * visual construction (3px dark border, 6px bottom-offset shadow, rounded-24px,
 * capacity progress bar, metadata, divider, and full-width action button).
 */
export function OrganizerHackathonCard({
  hackathon,
  basePath = "/organizer/hackathons",
}: {
  hackathon: Hackathon;
  basePath?: string;
}) {
  const organizerName =
    typeof hackathon.organizer === "string"
      ? "Organizer"
      : hackathon.organizer?.name || "Organizer";

  const regCount = hackathon.registrationCount || 0;
  const maxReg = hackathon.maxRegistrations || 0;
  const capacityPercent =
    maxReg > 0 ? Math.min(100, Math.round((regCount / maxReg) * 100)) : 0;
  const judgeCount = (hackathon.assignedJudges || []).length;
  const effectiveTz = resolveHackathonTimezone((hackathon as any)?.timezone);

  return (
    <div className="flex flex-col justify-between h-full p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_10px_0_var(--hackhub-ink)]">
      <div>
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3
              className="text-lg font-bold text-[var(--hackhub-ink)] line-clamp-1 font-[var(--font-display)]"
              title={hackathon.title}
            >
              {hackathon.title}
            </h3>
            <p className="text-xs text-[var(--hackhub-ink)]/60 font-medium">by {organizerName}</p>
          </div>
          <div className="shrink-0 flex items-center gap-1.5">
            <StatusBadge status={hackathon.status} />
          </div>
        </div>

        {/* Description */}
        <p className="mt-2 text-sm text-[var(--hackhub-ink)]/70 line-clamp-2 min-h-[2.5rem]">
          {hackathon.description || hackathon.problemStatement || "No description provided."}
        </p>

        {/* Organizer Capacity & Metrics Box (mirrors Judge Card evaluation box) */}
        <div className="mt-4 rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-[#F0F9FF] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--hackhub-ink)]">
            <span className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-[#0284C7]" /> Registration Capacity
            </span>
            <span className="font-mono text-[#0284C7] font-bold">
              {maxReg > 0 ? `${capacityPercent}%` : `${regCount} registered`}
            </span>
          </div>

          {/* Progress Bar */}
          <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full bg-[#0284C7] rounded-full transition-all duration-500"
              style={{ width: `${maxReg > 0 ? capacityPercent : Math.min(100, regCount * 10)}%` }}
            />
          </div>

          <div className="grid grid-cols-3 gap-1 pt-1 text-[11px] text-[var(--hackhub-ink)]/70">
            <div>
              <span className="block font-bold text-[var(--hackhub-ink)]">{regCount}</span>
              <span>Registered</span>
            </div>
            <div>
              <span className="block font-bold text-[#0284C7]">{maxReg > 0 ? maxReg : "∞"}</span>
              <span>Capacity</span>
            </div>
            <div>
              <span className="block font-bold text-[#0369A1]">{judgeCount}</span>
              <span>Judges</span>
            </div>
          </div>
        </div>

        {/* Hackathon Details / Metadata */}
        <div className="mt-3 space-y-1.5 text-xs text-[var(--hackhub-ink)]/60">
          <div className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {hackathon.registrationDeadline
                ? `Registration closes: ${formatDate(hackathon.registrationDeadline, true, effectiveTz)} · ${timeRemaining(hackathon.registrationDeadline)}`
                : `Created: ${formatDate(hackathon.createdAt, false, effectiveTz)}`}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 shrink-0" />
            <span>
              {hackathon.numberOfRounds} round{hackathon.numberOfRounds > 1 ? "s" : ""}
              {hackathon.minTeamSize && hackathon.maxTeamSize
                ? ` · Teams of ${hackathon.minTeamSize}-${hackathon.maxTeamSize}`
                : ""}
            </span>
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="mt-5 pt-3 border-t-2 border-[var(--hackhub-ink)]/10">
        <Link to={`${basePath}/${hackathon._id}`} className="block">
          <Button className="w-full gap-2 font-bold justify-center bg-[#0284C7] hover:bg-[#075985] text-white border-2 border-[var(--hackhub-ink)] shadow-[0_3px_0_var(--hackhub-ink)] active:translate-y-[2px] active:shadow-[0_1px_0_var(--hackhub-ink)] transition-all">
            Open Workspace <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>
    </div>
  );
}

export function HackathonCard({
  hackathon,
  basePath,
  variant,
}: HackathonCardProps) {
  const isOrganizer = variant === "organizer" || basePath?.startsWith("/organizer");

  if (isOrganizer) {
    return <OrganizerHackathonCard hackathon={hackathon} basePath={basePath} />;
  }

  // Student / Default Hackathon Card
  const organizerName =
    typeof hackathon.organizer === "string" ? "Organizer" : hackathon.organizer.name;
  const effectiveTz = resolveHackathonTimezone((hackathon as any)?.timezone);
  const liveRegStatus = computeRegistrationStatus(hackathon);

  return (
    <Link to={`${basePath}/${hackathon._id}`}>
      <div className="group h-full p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_10px_0_var(--hackhub-ink)] active:translate-y-[2px] active:shadow-[0_3px_0_var(--hackhub-ink)]">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-bold text-[var(--hackhub-ink)] line-clamp-1 font-[var(--font-display)]">
            {hackathon.title}
          </h3>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-[var(--hackhub-ink)]/40 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </div>
        <p className="mt-1.5 text-sm text-[var(--hackhub-ink)]/60 line-clamp-2">
          {hackathon.description || hackathon.problemStatement}
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <StatusBadge status={hackathon.status} />
          <StatusBadge status={liveRegStatus} />
        </div>

        <div className="mt-4 space-y-2 border-t-2 border-[var(--hackhub-ink)]/10 pt-3 text-xs text-[var(--hackhub-ink)]/60">
          <div className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5" />
            Registration closes {formatDate(hackathon.registrationDeadline, true, effectiveTz)} · {timeRemaining(hackathon.registrationDeadline)}
          </div>
          <div className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" />
            {hackathon.registrationCount}/{hackathon.maxRegistrations} registered · Teams of {hackathon.minTeamSize}-{hackathon.maxTeamSize}
          </div>
          <div className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5" />
            {hackathon.numberOfRounds} round{hackathon.numberOfRounds > 1 ? "s" : ""} · by {organizerName}
          </div>
        </div>
      </div>
    </Link>
  );
}

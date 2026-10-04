import { Link } from "react-router-dom";
import { Calendar, Users, Layers, ArrowUpRight } from "lucide-react";
import { StatusBadge } from "@/components/common/StatusBadge";
import { formatDate, timeRemaining } from "@/lib/utils";
import type { Hackathon } from "@/types";

export function HackathonCard({ hackathon, basePath }: { hackathon: Hackathon; basePath: string }) {
  const organizerName = typeof hackathon.organizer === "string" ? "Organizer" : hackathon.organizer.name;
  return (
    <Link to={`${basePath}/${hackathon._id}`}>
      <div className="group h-full p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_10px_0_var(--hackhub-ink)] active:translate-y-[2px] active:shadow-[0_3px_0_var(--hackhub-ink)]">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-bold text-[var(--hackhub-ink)] line-clamp-1 font-[var(--font-display)]">{hackathon.title}</h3>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-[var(--hackhub-ink)]/40 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </div>
        <p className="mt-1.5 text-sm text-[var(--hackhub-ink)]/60 line-clamp-2">{hackathon.description || hackathon.problemStatement}</p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <StatusBadge status={hackathon.status} />
          <StatusBadge status={hackathon.registrationStatus} />
        </div>

        <div className="mt-4 space-y-2 border-t-2 border-[var(--hackhub-ink)]/10 pt-3 text-xs text-[var(--hackhub-ink)]/60">
          <div className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5" />
            Registration closes {formatDate(hackathon.registrationDeadline, false)} · {timeRemaining(hackathon.registrationDeadline)}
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

import { useState } from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { ChevronDown, ChevronUp, BookOpen, Calendar, Layers, Award, Info } from "lucide-react";
import { cn, formatDate, resolveHackathonTimezone } from "@/lib/utils";
import type { Hackathon, ReviewRound } from "@/types";

interface HackathonGuideProps {
  hackathon: Hackathon;
  reviewRounds: ReviewRound[];
  className?: string;
}

export function HackathonGuide({ hackathon, reviewRounds, className }: HackathonGuideProps) {
  const [expanded, setExpanded] = useState(false);
  const effectiveTz = resolveHackathonTimezone((hackathon as any)?.timezone);

  return (
    <Card className={cn("overflow-hidden transition-all duration-300", className)}>
      <CardHeader 
        className="cursor-pointer bg-white hover:bg-gray-50 flex flex-row items-center justify-between"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2">
          <Info className="h-5 w-5 text-[var(--hackhub-orange)]" />
          <CardTitle className="font-[var(--font-display)] text-xl m-0">Hackathon Guide</CardTitle>
        </div>
        {expanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
      </CardHeader>
      
      {expanded && (
        <CardContent className="space-y-8 pt-4 bg-[var(--hackhub-cream)]/20">
          
          {/* 1. Rules & Regulations */}
          <section>
            <h3 className="mb-3 flex items-center gap-2 font-[var(--font-display)] text-lg font-bold">
              <BookOpen className="h-5 w-5 text-[var(--hackhub-orange)]" /> Rules & Regulations
            </h3>
            {hackathon.rules && hackathon.rules.length > 0 ? (
              <ol className="list-decimal space-y-2 pl-5 text-sm text-[var(--hackhub-ink)]">
                {hackathon.rules.map((rule, idx) => (
                  <li key={idx}>{rule}</li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-gray-500 italic">No specific rules configured.</p>
            )}
          </section>

          {/* 2. Schedule */}
          <section>
            <h3 className="mb-3 flex items-center gap-2 font-[var(--font-display)] text-lg font-bold">
              <Calendar className="h-5 w-5 text-[var(--hackhub-orange)]" /> Schedule
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white p-3 shadow-[0_4px_0_var(--hackhub-ink)]">
                <p className="text-xs font-bold text-gray-500 uppercase">Registration Start</p>
                <p className="font-medium mt-1">{hackathon.registrationStartAt ? formatDate(hackathon.registrationStartAt, true, effectiveTz) : "N/A"}</p>
              </div>
              <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white p-3 shadow-[0_4px_0_var(--hackhub-ink)]">
                <p className="text-xs font-bold text-gray-500 uppercase">Registration End</p>
                <p className="font-medium mt-1">{hackathon.registrationDeadline ? formatDate(hackathon.registrationDeadline, true, effectiveTz) : "N/A"}</p>
              </div>
              <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white p-3 shadow-[0_4px_0_var(--hackhub-ink)]">
                <p className="text-xs font-bold text-gray-500 uppercase">Hackathon Start</p>
                <p className="font-medium mt-1">{hackathon.hackathonStart ? formatDate(hackathon.hackathonStart, true, effectiveTz) : "N/A"}</p>
              </div>
              <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white p-3 shadow-[0_4px_0_var(--hackhub-ink)]">
                <p className="text-xs font-bold text-gray-500 uppercase">Submission End</p>
                <p className="font-medium mt-1">{hackathon.submissionDeadline ? formatDate(hackathon.submissionDeadline, true, effectiveTz) : "N/A"}</p>
              </div>
            </div>
          </section>

          {/* 3. Rounds */}
          <section>
            <h3 className="mb-3 flex items-center gap-2 font-[var(--font-display)] text-lg font-bold">
              <Layers className="h-5 w-5 text-[var(--hackhub-orange)]" /> Rounds
            </h3>
            <div className="space-y-4">
              {reviewRounds && reviewRounds.length > 0 ? (
                reviewRounds.map((round) => (
                  <div key={round._id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[0_4px_0_var(--hackhub-ink)]">
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--hackhub-ink)] font-bold text-white">
                        {round.roundNumber}
                      </div>
                      <div>
                        <h4 className="font-bold">{round.title}</h4>
                        <div className="mt-1 flex flex-wrap gap-2 text-xs">
                          <Badge tone="muted" className="border-2 border-[var(--hackhub-ink)]">{round.roundType}</Badge>
                          <Badge tone="muted" className="border-2 border-[var(--hackhub-ink)]">{round.submissionType}</Badge>
                          <span className="text-gray-500 flex items-center">{round.evaluationCriteria?.length || 0} evaluation criteria</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge 
                        tone={round.status === "completed" ? "success" : round.status === "active" ? "primary" : "muted"}
                        className="border-2 border-[var(--hackhub-ink)]"
                      >
                        {round.status}
                      </Badge>
                      {round.deadline && (
                        <span className="text-xs text-gray-500 bg-gray-100 px-2 py-1 rounded-full border border-gray-300">
                          Due: {formatDate(round.deadline, true, round.timezone || effectiveTz)}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-gray-500 italic">No rounds configured yet.</p>
              )}
            </div>
          </section>

          {/* 4. How Evaluation Works */}
          <section>
            <h3 className="mb-3 flex items-center gap-2 font-[var(--font-display)] text-lg font-bold">
              <Award className="h-5 w-5 text-[var(--hackhub-orange)]" /> How Evaluation Works
            </h3>
            <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[0_4px_0_var(--hackhub-ink)]">
              <p className="text-sm leading-relaxed text-[var(--hackhub-ink)]">
                Your submissions are evaluated through a combination of AI analysis and human judge review. Results are published by the organizer after each round's evaluation is complete.
              </p>
            </div>
          </section>

        </CardContent>
      )}
    </Card>
  );
}

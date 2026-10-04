import {
  Trophy,
  Award,
  Crown,
  Medal,
  Clock,
  Download,
  FileCheck,
  Star,
  CheckCircle2,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";

interface ResultsSectionProps {
  data: StudentWorkspaceData;
}

export function ResultsSection({ data }: ResultsSectionProps) {
  const { results, hackathon, team } = data;

  if (!results || !results.published) {
    return (
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-12 text-center shadow-[4px_4px_0_var(--hackhub-ink)] max-w-2xl mx-auto space-y-4 my-8">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-amber-50 text-amber-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
          <Clock className="h-8 w-8" />
        </div>
        <h3 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
          Results have not been published yet
        </h3>
        <p className="text-sm text-[--color-muted] max-w-md mx-auto">
          Judging and evaluation rounds are still in progress for {hackathon.title}. Once results are finalized and published by the organizers, your team's rank, score, feedback, and certificates will appear here.
        </p>
      </div>
    );
  }

  const isWinner = results.winner === team?.teamName || results.rank === 1;
  const isRunnerUp = results.runnerUp === team?.teamName || results.rank === 2;

  return (
    <div className="space-y-6">
      {/* 1. Header Banner */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-gradient-to-r from-amber-50 via-orange-50 to-amber-100 p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge tone="success">Official Results Published</Badge>
              {isWinner && <Badge tone="primary">🏆 1st Place Winner</Badge>}
              {isRunnerUp && <Badge tone="primary">🥈 Runner Up</Badge>}
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              Hackathon Results & Standing
            </h2>
            <p className="text-xs sm:text-sm text-[--color-muted]">
              Final outcomes and verified achievements for {hackathon.title}.
            </p>
          </div>

          {results.rank && (
            <div className="flex items-center gap-3 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white px-5 py-3 shadow-[3px_3px_0_var(--hackhub-ink)]">
              <Medal className="h-8 w-8 text-[var(--hackhub-orange)]" />
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[--color-muted]">
                  Team Standing
                </span>
                <p className="text-2xl font-bold text-[var(--hackhub-ink)] leading-none">
                  Rank #{results.rank}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. Score & Feedback Grid */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Score Breakdown */}
        <Card className="p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Final Evaluation Score
            </h3>
            <Trophy className="h-5 w-5 text-amber-500" />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center">
            <span className="text-xs font-bold uppercase tracking-wider text-[--color-muted]">
              Total Normalized Score
            </span>
            <div className="text-5xl font-black text-[var(--hackhub-ink)] font-[var(--font-display)] mt-1">
              {results.finalScore != null ? `${results.finalScore}` : "N/A"}
              <span className="text-lg font-bold text-[--color-muted] font-sans">/100</span>
            </div>
          </div>
        </Card>

        {/* Permitted Judge Feedback */}
        <Card className="p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Judge Remarks & Feedback
            </h3>
            <Star className="h-5 w-5 text-[var(--hackhub-orange)]" />
          </div>

          {results.feedback && results.feedback.length > 0 ? (
            <div className="space-y-3">
              {results.feedback.map((fb, i) => (
                <div
                  key={i}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-700 italic shadow-sm"
                >
                  "{fb}"
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-[--color-muted]">
              No individual commentary was published for this submission.
            </div>
          )}
        </Card>
      </div>

      {/* 3. Official Certificates */}
      {results.certificates && results.certificates.length > 0 && (
        <Card className="p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Verified Certificates
              </h3>
              <p className="text-xs text-[--color-muted]">
                Digitally authenticated completion and merit credentials
              </p>
            </div>
            <Award className="h-5 w-5 text-emerald-600" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {results.certificates.map((cert, i) => (
              <div
                key={i}
                className="flex items-center justify-between rounded-xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-4 shadow-[2px_2px_0_var(--hackhub-ink)]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="rounded-xl bg-white border border-[var(--hackhub-ink)] p-2 text-emerald-600 shrink-0">
                    <FileCheck className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-bold text-sm text-[var(--hackhub-ink)] truncate">
                      {cert.title}
                    </h4>
                    <p className="text-[11px] text-[--color-muted]">
                      ID: {cert.certificateId}
                    </p>
                  </div>
                </div>

                {cert.url && (
                  <a
                    href={cert.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0"
                  >
                    <Button size="sm" variant="outline" className="gap-1 text-xs">
                      <Download className="h-3 w-3" /> View
                    </Button>
                  </a>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

import { useState, useEffect } from "react";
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
  ShieldAlert,
  Bot,
  Gavel,
  FileText,
  X,
  Layers,
  GitBranch,
  ExternalLink,
  Terminal,
  MessageSquareText,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { cn, formatDate } from "@/lib/utils";
import { useStudentRoundResults } from "@/hooks/useResults";
import { mentorshipApi } from "@/api/mentorship";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";

interface ResultsSectionProps {
  data: StudentWorkspaceData;
}

export function ResultsSection({ data }: ResultsSectionProps) {
  const { results, hackathon, team } = data;
  const { data: studentRoundsData, isLoading: roundsLoading } = useStudentRoundResults(hackathon._id);

  const rounds = studentRoundsData?.rounds || [];
  const [selectedRoundIndex, setSelectedRoundIndex] = useState<number>(0);
  const [initializedRound, setInitializedRound] = useState(false);

  useEffect(() => {
    if (!initializedRound && rounds.length > 0) {
      let latestPublishedIdx = -1;
      for (let i = rounds.length - 1; i >= 0; i--) {
        if (rounds[i].isPublished) {
          latestPublishedIdx = i;
          break;
        }
      }
      if (latestPublishedIdx >= 0) {
        setSelectedRoundIndex(latestPublishedIdx);
      }
      setInitializedRound(true);
    }
  }, [rounds, initializedRound]);

  const activeRound = rounds[selectedRoundIndex] || rounds[0];

  const hasAnyPublishedRound = rounds.some((r) => r.isPublished);
  const isOverallPublished = results && results.published;

  if (roundsLoading) {
    return <Spinner label="Loading round results and standing..." />;
  }

  // If no round results published yet and no overall results
  if (!hasAnyPublishedRound && !isOverallPublished) {
    return (
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-12 text-center shadow-[4px_4px_0_var(--hackhub-ink)] max-w-2xl mx-auto space-y-4 my-8">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-amber-50 text-amber-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
          <Clock className="h-8 w-8" />
        </div>
        <h3 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
          Evaluation & Deliberation In Progress
        </h3>
        <p className="text-sm text-[--color-muted] max-w-md mx-auto">
          Judging and evaluation rounds are actively underway for {hackathon.title}. Once results are finalized and published by the organizers, your team's round qualification, judge scores, AI findings, and certificates will appear here.
        </p>
      </div>
    );
  }

  const isWinner = results?.winner === team?.teamName || results?.rank === 1;
  const isRunnerUp = results?.runnerUp === team?.teamName || results?.rank === 2;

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
              Hackathon Results & Round Progression
            </h2>
            <p className="text-xs sm:text-sm text-[--color-muted]">
              Verified round qualification outcomes, human judge feedback, and advisory evaluations for {hackathon.title}.
            </p>
          </div>

          {activeRound?.isPublished && activeRound.rank && (
            <div className="flex items-center gap-3 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white px-5 py-3 shadow-[3px_3px_0_var(--hackhub-ink)]">
              <Medal className="h-8 w-8 text-[var(--hackhub-orange)]" />
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[--color-muted]">
                  Round {activeRound.roundNumber} Standing
                </span>
                <p className="text-2xl font-bold text-[var(--hackhub-ink)] leading-none">
                  Rank #{activeRound.rank}
                  <span className="text-xs font-normal text-[--color-muted] ml-1">of {activeRound.totalTeams}</span>
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. Round Tabs (Multi-Round Support) */}
      {rounds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b-2 border-[var(--hackhub-ink)] pb-3">
          {rounds.map((round, idx) => {
            const isSelected = idx === selectedRoundIndex;
            return (
              <button
                key={round.roundId}
                onClick={() => setSelectedRoundIndex(idx)}
                className={cn(
                  "flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all border-2",
                  isSelected
                    ? "border-[var(--hackhub-ink)] bg-[var(--hackhub-ink)] text-white shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "border-slate-300 bg-white text-[var(--hackhub-ink)] hover:border-[var(--hackhub-ink)] hover:bg-slate-50"
                )}
              >
                <span>Round {round.roundNumber}: {round.title}</span>
                {round.isPublished ? (
                  round.decision === "disqualify" ? (
                    <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[10px] text-red-300">
                      Disqualified
                    </span>
                  ) : round.decision === "advance" ? (
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300">
                      Qualified
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-500/20 px-2 py-0.5 text-[10px] text-slate-300">
                      Completed
                    </span>
                  )
                ) : (
                  <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] text-amber-300">
                    In Review
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* 3. Selected Round Details */}
      {activeRound && (
        <div className="space-y-6">
          {/* Standing / Disqualification Alert Card */}
          {activeRound.isPublished ? (
            activeRound.decision === "disqualify" || activeRound.disqualification ? (
              <div className="rounded-2xl border-3 border-red-600 bg-red-50 p-6 shadow-[4px_4px_0_var(--hackhub-ink)] space-y-3">
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-red-600 text-white p-2">
                    <ShieldAlert className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-red-950 font-[var(--font-display)]">
                      Disqualified by Organizer — Round {activeRound.roundNumber}
                    </h3>
                    <p className="text-xs text-red-800">
                      An authorized organizer has recorded a formal disqualification decision for your team.
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-red-200 bg-white p-4 space-y-2 text-xs">
                  <div>
                    <span className="font-bold text-red-950 uppercase text-[10px] tracking-wider">
                      Violated Requirement / Rubric Rule:
                    </span>
                    <p className="font-semibold text-slate-800 mt-0.5">
                      {activeRound.disqualification?.violatedRule || "General Competition Rules"}
                    </p>
                  </div>
                  <div>
                    <span className="font-bold text-red-950 uppercase text-[10px] tracking-wider">
                      Official Organizer Explanation:
                    </span>
                    <p className="text-slate-700 mt-0.5">
                      {activeRound.disqualification?.explanation || activeRound.organizerReason || "Disqualified based on deliverable evaluation."}
                    </p>
                  </div>
                  {activeRound.disqualification?.evidence && (
                    <div>
                      <span className="font-bold text-red-950 uppercase text-[10px] tracking-wider">
                        Supporting Evidence:
                      </span>
                      <p className="text-slate-600 text-[11px] mt-0.5">
                        {activeRound.disqualification.evidence}
                      </p>
                    </div>
                  )}
                  {activeRound.disqualification?.decidedAt && (
                    <p className="text-[10px] text-slate-400 pt-1">
                      Recorded on {formatDate(activeRound.disqualification.decidedAt)}
                    </p>
                  )}
                </div>
              </div>
            ) : activeRound.decision === "advance" ? (
              <div className="rounded-2xl border-3 border-emerald-600 bg-emerald-50 p-5 shadow-[4px_4px_0_var(--hackhub-ink)] flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-emerald-600 text-white p-2">
                    <CheckCircle2 className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-emerald-950 font-[var(--font-display)]">
                      {(activeRound as any).displayStatus || `Qualified for Round ${activeRound.roundNumber + 1}!`}
                    </h3>
                    <p className="text-xs text-emerald-800">
                      {(activeRound as any).organizerReason ||
                        "Congratulations! Your team has qualified to advance to the next round."}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {(activeRound as any).isWildcard && (
                    <Badge tone="info" className="text-xs px-3 py-1">
                      Wildcard Selection
                    </Badge>
                  )}
                  <Badge tone="success" className="text-xs px-3 py-1">
                    Advancing
                  </Badge>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border-3 border-slate-300 bg-slate-50 p-5 shadow-[4px_4px_0_var(--hackhub-ink)] flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-slate-400 text-white p-2">
                    <X className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-slate-800 font-[var(--font-display)]">
                      Not Advanced in Round {activeRound.roundNumber}
                    </h3>
                    <p className="text-xs text-slate-600">
                      {activeRound.organizerReason || "Your team has concluded its run for this hackathon. Thank you for your participation!"}
                    </p>
                  </div>
                </div>
                <Badge tone="default" className="shrink-0 text-xs px-3 py-1">
                  Not Advanced
                </Badge>
              </div>
            )
          ) : (
            <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-amber-50 p-5 shadow-[4px_4px_0_var(--hackhub-ink)] flex items-center gap-3">
              <Clock className="h-6 w-6 text-amber-600 shrink-0" />
              <div>
                <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  Round {activeRound.roundNumber} Evaluation in Progress
                </h3>
                <p className="text-xs text-[--color-muted]">
                  {activeRound.message || "Your submission is undergoing evaluation. Official qualification results will be announced once published by the organizer."}
                </p>
              </div>
            </div>
          )}

          {/* Scores & Feedback Grid */}
          {activeRound.isPublished && (
            <div className="grid gap-6 md:grid-cols-3">
              {/* Official Final Score */}
              <Card className="p-5 border-2 border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-ink)]">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-bold uppercase text-[--color-muted]">Official Final Score</h4>
                  <Trophy className="h-4 w-4 text-amber-500" />
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
                  <div className="text-4xl font-black text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    {activeRound.finalScore != null ? activeRound.finalScore : "—"}
                    {(activeRound as any).scoredMax &&
                    (["partial_unverified_execution", "insufficient_evidence"].includes((activeRound as any).evaluationCompleteness) ||
                      Number((activeRound as any).unverifiedMax || 0) > 0) ? (
                      <span className="text-sm font-bold text-amber-700 font-sans">/{(activeRound as any).scoredMax} (Partial)</span>
                    ) : (
                      <span className="text-sm font-bold text-[--color-muted] font-sans">/100</span>
                    )}
                  </div>
                  <p className="text-[11px] text-[--color-muted] mt-1">
                    {activeRound.rank ? `Rank #${activeRound.rank} of ${activeRound.totalTeams} teams` : "Unranked"}
                  </p>
                </div>
              </Card>

              {/* Human Judge Score */}
              <Card className="p-5 border-2 border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-ink)]">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-bold uppercase text-emerald-700">Human Judge Score</h4>
                  <Gavel className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
                  <div className="text-4xl font-black text-emerald-700 font-[var(--font-display)]">
                    {activeRound.judgeScore != null ? activeRound.judgeScore : "—"}
                    <span className="text-sm font-bold text-[--color-muted] font-sans">/100</span>
                  </div>
                  <p className="text-[11px] text-[--color-muted] mt-1">Authoritative Judge Evaluation</p>
                </div>
              </Card>

              {/* Advisory AI Score */}
              <Card className="p-5 border-2 border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-ink)]">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-bold uppercase text-indigo-700">AI Advisory Score</h4>
                  <Bot className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
                  <div className="text-4xl font-black text-indigo-700 font-[var(--font-display)]">
                    {activeRound.aiScore != null ? activeRound.aiScore : "—"}
                    <span className="text-sm font-bold text-[--color-muted] font-sans">/100</span>
                  </div>
                  <p className="text-[11px] text-[--color-muted] mt-1">Advisory Rubric Screening</p>
                </div>
              </Card>
            </div>
          )}

          {/* Feedback & Criterion Breakdown Section (always shown when criteria/suggestions exist!) */}
          {activeRound.isPublished && (
            activeRound.feedback ||
            activeRound.organizerReason ||
            (Array.isArray((activeRound as any).criterionBreakdown) && (activeRound as any).criterionBreakdown.length > 0) ||
            (Array.isArray((activeRound as any).improvementSuggestions) && (activeRound as any).improvementSuggestions.length > 0)
          ) && (
            <Card className="p-5 border-2 border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-ink)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Star className="h-4 w-4 text-[var(--hackhub-orange)]" />
                  <h4 className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    Evaluation Commentary &amp; Selection Rationale
                  </h4>
                </div>
                {(activeRound as any).reasonCategory && (
                  <Badge tone="info">{String((activeRound as any).reasonCategory).replace(/_/g, " ")}</Badge>
                )}
              </div>
              {(activeRound.feedback || activeRound.organizerReason) && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                  {activeRound.feedback || activeRound.organizerReason}
                </div>
              )}

              {Array.isArray((activeRound as any).criterionBreakdown) && (activeRound as any).criterionBreakdown.length > 0 && (
                <div className="space-y-2 pt-2">
                  <p className="text-[11px] font-bold uppercase text-slate-500">Criterion Breakdown &amp; Evidence</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {(activeRound as any).criterionBreakdown.map((cb: any, idx: number) => {
                      const isUnverified = cb.score === null || cb.score === undefined || cb.verified === false;
                      return (
                        <div key={cb.key || cb.criterionKey || idx} className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-1">
                          <div className="flex justify-between items-center gap-2 font-bold text-[#1F2937]">
                            <span>{(cb.criterionName || cb.name || cb.key || "Criterion").replace(/_/g, " ")}</span>
                            {isUnverified ? (
                              <Badge tone="warning" className="text-[10px]">Unverified</Badge>
                            ) : (
                              <span className="text-[#FF6534]">{cb.score}/{cb.maxScore ?? 10}</span>
                            )}
                          </div>
                          {cb.feedback && <p className="text-[11px] text-slate-600">{cb.feedback}</p>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {Array.isArray((activeRound as any).improvementSuggestions) && (activeRound as any).improvementSuggestions.length > 0 && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 text-xs space-y-1">
                  <p className="font-bold text-blue-950">Actionable Improvement Suggestions</p>
                  <ul className="list-disc pl-4 text-blue-900 space-y-0.5">
                    {(activeRound as any).improvementSuggestions.map((sg: any, idx: number) => (
                      <li key={idx}>{typeof sg === "string" ? sg : sg?.detail || sg?.title || String(sg)}</li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          )}

          {/* Published Round 2+ Technical Evidence, Provenance & Mentor Observations */}
          {activeRound.isPublished && activeRound.roundNumber >= 2 && (
            <div className="space-y-4">
              {(activeRound as any).repoProvenance?.githubLink && (
                <Card className="p-5 border-2 border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-ink)] space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-[var(--hackhub-ink)] flex items-center gap-2 font-[var(--font-display)]">
                      <GitBranch className="h-4 w-4 text-[#FF6534]" />
                      Evaluated Repository Provenance
                    </h4>
                    {(activeRound as any).evaluationCompleteness && (
                      <Badge
                        tone={
                          (activeRound as any).evaluationCompleteness === "full"
                            ? "success"
                            : "warning"
                        }
                      >
                        {(activeRound as any).evaluationCompleteness === "partial_unverified_execution"
                          ? `Partial (${(activeRound as any).unverifiedMax || 0} pts unverified)`
                          : String((activeRound as any).evaluationCompleteness).replace(/_/g, " ")}
                      </Badge>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                    <a
                      href={(activeRound as any).repoProvenance.githubLink}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[#0284C7] hover:underline flex items-center gap-1 break-all"
                    >
                      {(activeRound as any).repoProvenance.githubLink.replace(/^https?:\/\/github\.com\//, "")}
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                    <span className="font-mono text-slate-700">
                      Branch: <strong>{(activeRound as any).repoProvenance.branch || "default"}</strong>
                    </span>
                    <span className="font-mono text-slate-700">
                      Commit:{" "}
                      <strong>
                        {(activeRound as any).repoProvenance.commitSha
                          ? String((activeRound as any).repoProvenance.commitSha).slice(0, 10)
                          : "HEAD"}
                      </strong>
                    </span>
                  </div>
                </Card>
              )}

              {(activeRound as any).executionSummary && (
                <Card className="p-5 border-2 border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-ink)] space-y-3 text-xs">
                  <h4 className="text-sm font-bold text-[var(--hackhub-ink)] flex items-center gap-2 font-[var(--font-display)]">
                    <Terminal className="h-4 w-4 text-[#0284C7]" />
                    Build, Execution &amp; Automated Testing Summary
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {[
                      { label: "Execution", val: (activeRound as any).executionSummary.status },
                      { label: "Install", val: (activeRound as any).executionSummary.installStatus || "—" },
                      { label: "Build", val: (activeRound as any).executionSummary.buildResult?.status },
                      { label: "Runtime Health", val: (activeRound as any).executionSummary.runtimeResult?.status },
                      {
                        label: "Team Tests",
                        val: (() => {
                          const tr = (activeRound as any).executionSummary.testResult;
                          if (!tr) return "none";
                          const tot = tr.totalTests ?? tr.total ?? 0;
                          const pass = tr.passedTests ?? tr.passed ?? 0;
                          return tot > 0 ? `${tr.status} (${pass}/${tot})` : (tr.status || "none");
                        })(),
                      },
                    ].map((s) => (
                      <div key={s.label} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                        <p className="text-[10px] font-bold uppercase text-slate-500">{s.label}</p>
                        <p className="font-bold text-[#1F2937] capitalize mt-0.5">{s.val || "—"}</p>
                      </div>
                    ))}
                  </div>
                  {(activeRound as any).executionSummary.smokeTestResult?.status && (
                    <p className="text-[11px] text-slate-600">
                      <strong>HackHub Safe Smoke Probes (separate from team tests):</strong>{" "}
                      {(activeRound as any).executionSummary.smokeTestResult.status}
                      {typeof (activeRound as any).executionSummary.smokeTestResult.passed === "number"
                        ? ` (${(activeRound as any).executionSummary.smokeTestResult.passed}/${(activeRound as any).executionSummary.smokeTestResult.total ?? (activeRound as any).executionSummary.smokeTestResult.passed})`
                        : ""}
                    </p>
                  )}
                  {(activeRound as any).problemAlignment?.summary && (
                    <div className="rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-[11px] text-sky-950">
                      <strong>Problem Alignment:</strong> {(activeRound as any).problemAlignment.summary}
                    </div>
                  )}
                  {((activeRound as any).strengths?.length > 0 || (activeRound as any).weaknesses?.length > 0) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      {(activeRound as any).strengths?.length > 0 && (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                          <p className="font-bold text-emerald-900 mb-1">Strengths</p>
                          <ul className="list-disc pl-4 space-y-0.5 text-emerald-900">
                            {(activeRound as any).strengths.map((s: any, i: number) => (
                              <li key={i}>{typeof s === "string" ? s : s.title || s.detail}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {(activeRound as any).weaknesses?.length > 0 && (
                        <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-2.5">
                          <p className="font-bold text-rose-900 mb-1">Gaps &amp; Weaknesses</p>
                          <ul className="list-disc pl-4 space-y-0.5 text-rose-900">
                            {(activeRound as any).weaknesses.map((w: any, i: number) => (
                              <li key={i}>{typeof w === "string" ? w : w.title || w.detail}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                  {Array.isArray((activeRound as any).executionSummary.limitations) &&
                    (activeRound as any).executionSummary.limitations.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                        <strong>Environment Limitations:</strong>{" "}
                        {(activeRound as any).executionSummary.limitations.join("; ")}
                      </div>
                    )}
                </Card>
              )}

              {Array.isArray((activeRound as any).claimedVsImplementedMatrix) &&
                (activeRound as any).claimedVsImplementedMatrix.length > 0 && (
                  <Card className="p-5 border-2 border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-ink)] space-y-3 text-xs">
                    <h4 className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                      Feature Implementation Verification
                    </h4>
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-slate-50 border-b border-slate-200 uppercase text-[10px] font-bold text-slate-500">
                          <tr>
                            <th className="py-1.5 px-2.5">Feature</th>
                            <th className="py-1.5 px-2.5">Implemented</th>
                            <th className="py-1.5 px-2.5">Executed</th>
                            <th className="py-1.5 px-2.5">Tested</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {(activeRound as any).claimedVsImplementedMatrix.map((m: any, i: number) => (
                            <tr key={i}>
                              <td className="py-1.5 px-2.5 font-semibold text-[#1F2937]">{m.feature}</td>
                              <td className="py-1.5 px-2.5 capitalize">{m.implementedInCode}</td>
                              <td className="py-1.5 px-2.5 capitalize">
                                {String(m.executedInRuntime || "not_verified").replace(/_/g, " ")}
                              </td>
                              <td className="py-1.5 px-2.5 capitalize">{m.coveredByTests || "none"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                )}

              {Array.isArray((activeRound as any).mentorObservations) &&
                (activeRound as any).mentorObservations.length > 0 && (
                  <Card className="p-5 border-2 border-amber-400 bg-amber-50/40 shadow-[3px_3px_0_var(--hackhub-ink)] space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-[var(--hackhub-ink)] flex items-center gap-2 font-[var(--font-display)]">
                        <MessageSquareText className="h-4 w-4 text-amber-600" />
                        Mentor Observations
                      </h4>
                      <Badge tone="warning">Mentor Observation (Non-Scoring)</Badge>
                    </div>
                    <div className="space-y-2.5">
                      {(activeRound as any).mentorObservations.map((mo: any) => (
                        <div key={mo.feedbackId} className="rounded-xl border border-amber-200 bg-white p-3 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-[#1F2937]">{mo.mentorName}</span>
                            <Badge tone="info" className="text-[10px]">
                              {String(mo.category || "observation").replace(/_/g, " ")}
                            </Badge>
                          </div>
                          {mo.overallGuidanceNote && <p className="text-slate-700">{mo.overallGuidanceNote}</p>}
                          {Array.isArray(mo.concernsRaised) && mo.concernsRaised.length > 0 && (
                            <p className="text-rose-800">
                              <strong>Concerns:</strong> {mo.concernsRaised.join("; ")}
                            </p>
                          )}
                          {Array.isArray(mo.technicalSuggestions) && mo.technicalSuggestions.length > 0 && (
                            <ul className="list-disc pl-4 text-slate-600">
                              {mo.technicalSuggestions.map((s: string, i: number) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ul>
                          )}
                          {Array.isArray(mo.attachments) && mo.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {mo.attachments.map((att: any) => (
                                <button
                                  key={att.attachmentId}
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const blob = await mentorshipApi.downloadMentorAttachmentBlob(
                                        mo.feedbackId,
                                        att.attachmentId
                                      );
                                      const url = URL.createObjectURL(blob);
                                      const a = document.createElement("a");
                                      a.href = url;
                                      a.download = att.fileName || "mentor-observation";
                                      document.body.appendChild(a);
                                      a.click();
                                      a.remove();
                                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                                    } catch (dlErr) {
                                      console.warn("Mentor attachment download failed:", dlErr);
                                      window.alert(`Unable to download "${att.fileName || "attachment"}". Please retry or contact the organizer.`);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 rounded-full bg-slate-50 border border-slate-300 px-2.5 py-0.5 text-[10px] font-bold text-[#0284C7] hover:bg-sky-50"
                                >
                                  <Download className="h-3 w-3" /> {att.fileName}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
            </div>
          )}
        </div>
      )}

      {/* 4. Official Certificates (Overall Hackathon — shown only once round results are published) */}
      {results?.certificates && results.certificates.length > 0 && Boolean(activeRound?.isPublished) && (
        <Card className="p-6 border-2 border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-ink)]">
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
            {results.certificates.map((cert: any, i: number) => (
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

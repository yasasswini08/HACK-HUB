import {
  Sparkles,
  ArrowRight,
  CheckCircle2,
  Clock,
  Circle,
  Users,
  Target,
  Rocket,
  ShieldCheck,
  Bot,
  Trophy,
  Activity,
  AlertCircle,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/common/StatusBadge";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type { WorkspaceSection } from "./WorkspaceSidebar";

interface OverviewSectionProps {
  data: StudentWorkspaceData;
  onNavigateSection: (section: WorkspaceSection) => void;
}

export function OverviewSection({ data, onNavigateSection }: OverviewSectionProps) {
  const hackathon = data?.hackathon || ({} as any);
  const registration = data?.registration;
  const team = data?.team;
  const problem = data?.problem;
  const submission = data?.submission;
  const originalityPreCheck = data?.originalityPreCheck;
  const originalityReport = data?.originalityReport;
  const aiScreening = data?.aiScreening;
  const nextAction = data?.nextAction;
  const readinessChecklist = data?.readinessChecklist || {
    completedCount: 0,
    totalCount: 10,
    isReady: false,
    items: [],
  };
  const activityStream = data?.activityStream || [];
  const lifecycleStages = data?.lifecycleStages || [];

  const handleNextActionClick = () => {
    if (nextAction?.actionSection) {
      onNavigateSection(nextAction.actionSection as WorkspaceSection);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Header Banner */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={hackathon?.status || "upcoming"} />
              <Badge tone="primary" className="capitalize">
                Stage: {hackathon?.lifecycleStage?.replace(/_/g, " ") || "Active"}
              </Badge>
              <Badge tone="success">Registered</Badge>
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              {hackathon.title}
            </h2>
            {hackathon.tagline && (
              <p className="text-sm font-medium text-[--color-muted]">
                {hackathon.tagline}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3">
            <Button
              onClick={() => onNavigateSection("base")}
              className="gap-2"
            >
              <Rocket className="h-4 w-4" /> Go to Hackathon Base
            </Button>
          </div>
        </div>
      </div>

      {/* 2. YOUR NEXT ACTION (High Priority Callout) */}
      {nextAction && (
        <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-gradient-to-r from-orange-50 via-amber-50 to-orange-100 p-6 shadow-[4px_4px_0_var(--hackhub-ink)] relative overflow-hidden">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--hackhub-orange)]">
                <Sparkles className="h-4 w-4 animate-spin text-[var(--hackhub-orange)]" style={{ animationDuration: "6s" }} />
                <span>Recommended Action</span>
              </div>
              <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                {nextAction.title}
              </h3>
              <p className="text-xs sm:text-sm text-[var(--hackhub-ink-muted)]">
                {nextAction.description}
              </p>
            </div>

            <Button
              onClick={handleNextActionClick}
              size="lg"
              className="shrink-0 gap-2 font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              <span>{nextAction.actionText}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* 3. Core Status Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Team Card */}
        <Card
          className="p-5 cursor-pointer hover:border-[var(--hackhub-orange)] transition-all hover:-translate-y-0.5"
          onClick={() => onNavigateSection("team")}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[--color-muted]">
              Team
            </span>
            <Users className="h-4 w-4 text-[var(--hackhub-orange)]" />
          </div>
          <p className="mt-2 text-lg font-bold text-[var(--hackhub-ink)] truncate">
            {team?.teamName || "No Team Formed"}
          </p>
          <p className="mt-1 text-xs text-[--color-muted]">
            {team ? `${(team.members?.length || 0) + (team.leader ? 1 : 0)} Members` : "Team formation pending"}
          </p>
        </Card>

        {/* Problem Card */}
        <Card
          className="p-5 cursor-pointer hover:border-[var(--hackhub-orange)] transition-all hover:-translate-y-0.5"
          onClick={() => onNavigateSection("problem")}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[--color-muted]">
              Problem Statement
            </span>
            <Target className="h-4 w-4 text-blue-500" />
          </div>
          <p className="mt-2 text-lg font-bold text-[var(--hackhub-ink)] truncate">
            {problem?.title || "Pending Allocation"}
          </p>
          <p className="mt-1 text-xs text-[--color-muted]">
            {problem?.organization ? `By ${problem.organization}` : "Awaiting organizer assignment"}
          </p>
        </Card>

        {/* Submission Card */}
        <Card
          className="p-5 cursor-pointer hover:border-[var(--hackhub-orange)] transition-all hover:-translate-y-0.5"
          onClick={() => onNavigateSection("base")}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[--color-muted]">
              Project Submission
            </span>
            <Rocket className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-lg font-bold capitalize text-[var(--hackhub-ink)]">
              {submission?.status || "Draft"}
            </span>
          </div>
          <p className="mt-1 text-xs text-[--color-muted]">
            {readinessChecklist.completedCount}/{readinessChecklist.totalCount} readiness checks complete
          </p>
        </Card>

        {/* AI Screening / Originality */}
        <Card
          className="p-5 cursor-pointer hover:border-[var(--hackhub-orange)] transition-all hover:-translate-y-0.5"
          onClick={() => onNavigateSection("base")}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[--color-muted]">
              AI Screening
            </span>
            <Bot className="h-4 w-4 text-purple-500" />
          </div>
          <p className="mt-2 text-lg font-bold text-[var(--hackhub-ink)] truncate">
            {aiScreening?.status === "completed"
              ? `Score: ${aiScreening.technicalScore ?? "N/A"}/100`
              : originalityReport?.riskLevel
              ? `Originality: ${originalityReport.originalityScore}%`
              : "Pre-check Ready"}
          </p>
          <p className="mt-1 text-xs text-[--color-muted]">
            {aiScreening?.status === "completed"
              ? "Technical review finished"
              : originalityReport
              ? `Risk: ${originalityReport.riskLevel}`
              : "Run pre-check anytime"}
          </p>
        </Card>
      </div>

      {/* 4. Lifecycle Progress Journey */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Hackathon Journey
            </h3>
            <p className="text-xs text-[--color-muted]">
              Official stage progression for {hackathon.title}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onNavigateSection("timeline")}
          >
            View Full Timeline
          </Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 pt-2">
          {lifecycleStages.map((stage) => {
            const isCompleted = stage.status === "completed";
            const isCurrent = stage.status === "current";
            const isBlocked = stage.status === "blocked";

            return (
              <div
                key={stage.key}
                onClick={() => {
                  if (stage.actionSection && !isBlocked) {
                    onNavigateSection(stage.actionSection as WorkspaceSection);
                  }
                }}
                className={`flex flex-col items-center text-center p-3 rounded-xl border-2 transition-all ${
                  isCurrent
                    ? "border-[var(--hackhub-orange)] bg-orange-50 shadow-[2px_2px_0_var(--hackhub-orange)] cursor-pointer"
                    : isCompleted
                    ? "border-emerald-300 bg-emerald-50/60 cursor-pointer"
                    : isBlocked
                    ? "border-slate-300 bg-slate-100/80 opacity-75"
                    : "border-slate-200 bg-slate-50 opacity-70 hover:opacity-100 cursor-pointer"
                }`}
              >
                <div className="mb-1.5">
                  {isCompleted ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  ) : isCurrent ? (
                    <div className="relative">
                      <Circle className="h-5 w-5 text-[var(--hackhub-orange)] fill-[var(--hackhub-orange)]" />
                      <span className="absolute inset-0 animate-ping rounded-full bg-[var(--hackhub-orange)] opacity-40" />
                    </div>
                  ) : (
                    <Circle className="h-5 w-5 text-slate-300" />
                  )}
                </div>
                <span className="text-xs font-bold text-[var(--hackhub-ink)] leading-tight">
                  {stage.name}
                </span>
                <span className="mt-1 text-[10px] font-semibold uppercase text-[--color-muted]">
                  {stage.stateLabel ? stage.stateLabel.replace(/_/g, " ") : stage.status}
                </span>
                {stage.resultsPublicationLabel && (
                  <span className="mt-1 rounded-full bg-white/90 border border-slate-200 px-2 py-0.5 text-[9.5px] font-bold text-slate-700">
                    Results: {stage.resultsPublicationLabel}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* 5. Split Bottom Row: Submission Readiness & Recent Activity Stream */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Submission Readiness Checklist */}
        <Card className="p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Submission Readiness
              </h3>
              <p className="text-xs text-[--color-muted]">
                {readinessChecklist.completedCount} of {readinessChecklist.totalCount} verification items ready
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onNavigateSection("base")}
            >
              Fix Issues
            </Button>
          </div>

          {/* Progress bar */}
          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden mb-5 border border-slate-200">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                readinessChecklist.isReady ? "bg-emerald-500" : "bg-[var(--hackhub-orange)]"
              }`}
              style={{
                width: `${Math.round(
                  (readinessChecklist.completedCount / readinessChecklist.totalCount) * 100
                )}%`,
              }}
            />
          </div>

          <div className="space-y-2.5">
            {readinessChecklist.items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between rounded-xl border border-[--color-border] bg-white p-2.5 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {item.completed ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  ) : item.required ? (
                    <AlertCircle className="h-4 w-4 text-amber-500 shrink-0" />
                  ) : (
                    <Circle className="h-4 w-4 text-slate-300 shrink-0" />
                  )}
                  <span className={`font-semibold truncate ${item.completed ? "text-slate-800" : "text-slate-500"}`}>
                    {item.label}
                  </span>
                </div>
                <span className="text-[11px] text-[--color-muted] shrink-0 ml-2">
                  {item.hint}
                </span>
              </div>
            ))}
          </div>
        </Card>

        {/* Recent Real Activity Stream */}
        <Card className="p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Recent Activity
              </h3>
              <p className="text-xs text-[--color-muted]">
                Real lifecycle and team milestones
              </p>
            </div>
            <Activity className="h-4 w-4 text-[--color-muted]" />
          </div>

          {activityStream.length === 0 ? (
            <div className="py-8 text-center text-xs text-[--color-muted]">
              No activity recorded yet. As your team makes progress, updates will appear here.
            </div>
          ) : (
            <div className="space-y-3">
              {activityStream.map((act) => (
                <div
                  key={act.id}
                  className="flex items-start gap-3 rounded-xl border border-[--color-border] bg-white p-3 text-xs"
                >
                  <div className="rounded-lg bg-[var(--hackhub-cream)] border border-[var(--hackhub-ink)] p-1.5 shrink-0 text-[var(--hackhub-orange)]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-[var(--hackhub-ink)]">
                      {act.title}
                    </p>
                    <p className="text-[11px] text-[--color-muted] mt-0.5">
                      {act.description}
                    </p>
                  </div>
                  <span className="text-[10px] text-[--color-muted] shrink-0 font-medium">
                    {new Date(act.timestamp).toLocaleDateString([], { month: "short", day: "numeric" })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

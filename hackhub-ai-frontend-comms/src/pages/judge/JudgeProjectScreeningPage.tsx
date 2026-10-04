import { useParams, Link } from "react-router-dom";
import {
  Shield,
  Sparkles,
  GitBranch,
  ExternalLink,
  ChevronLeft,
  CheckCircle2,
  AlertTriangle,
  FileCode,
  Code,
  Layers,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import { useOriginalityReport } from "@/hooks/useOriginality";
import { useTeamAIReport } from "@/hooks/useAIReports";
import { useHackathon } from "@/hooks/useHackathons";

export function JudgeProjectScreeningPage() {
  const { id: hackathonId, teamId } = useParams<{ id: string; teamId: string }>();

  const { data: hackathonData } = useHackathon(hackathonId);
  const { data: origData, isLoading: origLoading } = useOriginalityReport(hackathonId, teamId);
  const { data: aiData, isLoading: aiLoading } = useTeamAIReport(hackathonId, teamId);

  const report = origData?.report;
  const aiReport = aiData?.report;
  const hackathon = hackathonData?.hackathon;

  const isLoading = origLoading || aiLoading;

  const getRiskTone = (risk: string) => {
    switch (risk?.toLowerCase()) {
      case "clear":
        return "success" as const;
      case "low":
        return "muted" as const;
      case "medium":
        return "warning" as const;
      case "high":
        return "danger" as const;
      default:
        return "primary" as const;
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Navigation */}
      <div className="flex items-center gap-2 text-xs font-bold text-[var(--hackhub-ink)]/60">
        <Link to={`/judge/hackathons/${hackathonId}`} className="hover:underline flex items-center gap-1">
          <ChevronLeft className="h-3.5 w-3.5" /> Back to Judge Workspace
        </Link>
        <span>/</span>
        <span className="text-[var(--hackhub-ink)]">Project Screening Center</span>
      </div>

      {/* Top Banner */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Shield className="h-6 w-6 text-[var(--hackhub-orange)]" />
                <CardTitle className="text-xl font-[var(--font-display)]">
                  Project Screening Center
                </CardTitle>
              </div>
              <CardDescription className="mt-1">
                Technical screening & originality verification for team{" "}
                <span className="font-bold text-[var(--hackhub-ink)]">
                  {report?.team?.teamName || "Project"}
                </span>
              </CardDescription>
            </div>

            {report?.submission?.githubLink && (
              <a
                href={report.submission.githubLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white px-3.5 py-1.5 text-xs font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0px_#1F2937] hover:bg-[var(--hackhub-cream)] transition-all"
              >
                <GitBranch className="h-3.5 w-3.5" /> Open GitHub Repository
                <ExternalLink className="h-3 w-3 ml-0.5" />
              </a>
            )}
          </div>
        </CardHeader>
      </Card>

      {isLoading ? (
        <div className="p-12 text-center">
          <Spinner label="Loading screening deliverables..." />
        </div>
      ) : !report ? (
        <Card className="p-8 text-center text-sm text-[var(--hackhub-ink)]/60">
          No screening data available for this team yet.
        </Card>
      ) : (
        <div className="space-y-6">
          {/* Deliverables Overview */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <FileCode className="h-4 w-4 text-[var(--hackhub-orange)]" />
                Project Deliverables
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Project Title</span>
                <p className="text-base font-bold text-[var(--hackhub-ink)]">{report.submission?.title || "Untitled"}</p>
              </div>
              <div>
                <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Analyzed Commit</span>
                <code className="text-xs bg-gray-100 px-1.5 py-0.5 rounded font-mono">
                  {report.analyzedCommit?.substring(0, 8) || "HEAD"}
                </code>
              </div>
            </CardContent>
          </Card>

          {/* Screening Metrics Overview */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* AI Technical Assessment */}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[var(--hackhub-green)]" />
                    AI Technical Screening
                  </CardTitle>
                  {aiReport && (
                    <Badge tone={aiReport.recommendation === "advance" ? "success" : "warning"}>
                      {aiReport.recommendation}
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {aiReport ? (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-[var(--hackhub-ink)]/60">AI Evaluation Score</span>
                      <span className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                        {aiReport.totalScore}/100
                      </span>
                    </div>
                    <p className="text-xs text-[var(--hackhub-ink)] leading-relaxed">
                      {aiReport.overallFeedback || "Technical implementation satisfies core problem criteria."}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-[var(--hackhub-ink)]/50 italic">
                    AI screening report is currently processing or pending.
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Originality & Provenance */}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Shield className="h-4 w-4 text-[var(--hackhub-orange)]" />
                    Originality & Code Provenance
                  </CardTitle>
                  <Badge tone={getRiskTone(report.riskLevel)}>
                    {report.riskLevel}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--hackhub-ink)]/60">Originality Score</span>
                  <span className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    {report.originalityScore}%
                  </span>
                </div>
                <p className="text-xs text-[var(--hackhub-ink)] leading-relaxed">
                  {report.summary}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* 5-Signal Dimensional Inspection */}
          {report.signalBreakdown && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Layers className="h-4 w-4 text-[var(--hackhub-orange)]" />
                  Multi-Signal Technical Indicators
                </CardTitle>
                <CardDescription>
                  Code similarity, provenance, development velocity, and AST structural integrity.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {renderSignalBar("Code & Shingle Similarity", report.signalBreakdown.codeSimilarity)}
                {renderSignalBar("Repository Provenance", report.signalBreakdown.provenance)}
                {renderSignalBar("Commit Velocity & History", report.signalBreakdown.commitHistory)}
                {renderSignalBar("Documentation & Overview", report.signalBreakdown.documentation)}
                {renderSignalBar("AST Structural Signatures", report.signalBreakdown.structural)}
              </CardContent>
            </Card>
          )}

          {/* Findings & Pointers (Organizer private notes redacted) */}
          {report.findings && report.findings.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Technical Findings</CardTitle>
                <CardDescription>Objective signals identified for judge awareness.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {report.findings.map((f) => (
                  <div
                    key={f.id || f.title}
                    className="rounded-2xl border-2 border-[var(--hackhub-ink)] p-3 text-xs bg-white space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[var(--hackhub-ink)]">{f.title}</span>
                      <Badge tone={f.severity === "critical" ? "danger" : f.severity === "warning" ? "warning" : "muted"}>
                        {f.severity}
                      </Badge>
                    </div>
                    <p className="text-[var(--hackhub-ink)]/80 leading-relaxed">{f.message}</p>
                    {f.evidence?.submittedFile && (
                      <span className="text-[11px] font-mono text-gray-500 block">
                        File: {f.evidence.submittedFile}
                      </span>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function renderSignalBar(label: string, item: { score: number; confidence: number; description: string }) {
  const origPercent = Math.max(0, 100 - item.score);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-bold text-[var(--hackhub-ink)]">{label}</span>
        <span className="font-bold text-[var(--hackhub-ink)]">{origPercent}% Original</span>
      </div>
      <div className="h-2 w-full rounded-full bg-[var(--hackhub-cream)] border border-[var(--hackhub-ink)] overflow-hidden">
        <div
          className={`h-full ${
            origPercent >= 75 ? "bg-[var(--hackhub-green)]" : origPercent >= 50 ? "bg-[var(--hackhub-orange)]" : "bg-[var(--hackhub-red)]"
          }`}
          style={{ width: `${origPercent}%` }}
        />
      </div>
      <p className="text-[11px] text-[var(--hackhub-ink)]/60">{item.description}</p>
    </div>
  );
}

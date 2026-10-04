import { useState } from "react";
import {
  Shield,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Clock,
  GitBranch,
  FileCode,
  Info,
  History,
  ArrowRight,
  ExternalLink,
  ChevronRight,
  FolderGit2,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import { useStudentPreCheck, usePreCheckHistory } from "@/hooks/useOriginality";
import { useMyRegistrations } from "@/hooks/useRegistrations";
import { useHackathons } from "@/hooks/useHackathons";
import { useToast } from "@/hooks/useToast";
import type { OriginalityPreCheckItem, SignalBreakdown } from "@/api/originality";

/**
 * Validates public GitHub repository URLs:
 * Accepts:
 *   https://github.com/owner/repo
 *   http://github.com/owner/repo
 *   github.com/owner/repo
 * Handles trailing slashes, .git suffix, and sub-paths.
 */
function isValidGithubUrl(url: string): boolean {
  if (!url || typeof url !== "string") return false;
  const cleaned = url.trim().replace(/\/+$/, "").replace(/\.git$/, "").replace(/\/+$/, "");
  return /^(https?:\/\/)?(www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\/.*)?$/i.test(cleaned);
}

export function StudentOriginalityPreCheckPage() {
  const { toast } = useToast();
  const { data: regData, isLoading: regLoading } = useMyRegistrations();
  const { data: hackathonData, isLoading: hackLoading } = useHackathons();

  const registrations = regData?.registrations || [];
  const allHackathons = hackathonData?.hackathons || [];

  // Extract registered hackathons
  const registeredHackathons = registrations
    .map((r) => {
      if (typeof r.hackathon === "object" && r.hackathon !== null) {
        return { id: r.hackathon._id, title: r.hackathon.title, isRegistered: true };
      }
      if (typeof r.hackathon === "string" && r.hackathon) {
        return { id: r.hackathon, title: `Hackathon ${r.hackathon}`, isRegistered: true };
      }
      return null;
    })
    .filter(Boolean) as { id: string; title: string; isRegistered: boolean }[];

  // Non-registered public platform hackathons
  const publicHackathons = allHackathons
    .filter((h) => !registeredHackathons.some((r) => r.id === h._id))
    .map((h) => ({ id: h._id, title: h.title, isRegistered: false }));

  // Combined available hackathons for selection
  const availableHackathons = [...registeredHackathons, ...publicHackathons];

  const [selectedHackathonId, setSelectedHackathonId] = useState<string>("");
  const defaultHackathonId = availableHackathons[0]?.id || "";
  const activeHackathonId = selectedHackathonId || defaultHackathonId;

  const [githubLink, setGithubLink] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [activeResult, setActiveResult] = useState<OriginalityPreCheckItem | null>(null);

  const preCheckMut = useStudentPreCheck(activeHackathonId);
  const { data: historyData, isLoading: historyLoading } = usePreCheckHistory(activeHackathonId);

  const isUrlValid = isValidGithubUrl(githubLink);
  const canSubmit = isUrlValid && Boolean(activeHackathonId) && !preCheckMut.isPending;

  const handleRunCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isUrlValid) {
      toast("Please enter a valid GitHub repository URL (e.g. https://github.com/owner/repo)", "error");
      return;
    }
    if (!activeHackathonId) {
      toast("Please select a hackathon to associate your advisory check.", "error");
      return;
    }

    try {
      const res = await preCheckMut.mutateAsync({
        githubLink: githubLink.trim(),
        title: title.trim(),
        description: description.trim(),
      });
      if (res.preCheck) {
        setActiveResult(res.preCheck);
        toast("Originality pre-check completed successfully.", "success");
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to run originality pre-check.";
      toast(message, "error");
    }
  };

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

  const getScoreColor = (score: number) => {
    if (score >= 80) return "text-[var(--hackhub-green)]";
    if (score >= 60) return "text-[var(--hackhub-orange)]";
    return "text-[var(--hackhub-red)]";
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* ── Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Shield className="h-6 w-6 text-[var(--hackhub-orange)]" />
            <h1 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Student Originality Pre-Check
            </h1>
          </div>
          <p className="text-sm text-[var(--hackhub-ink)]/70 mt-1">
            Run an advisory code-provenance & originality inspection before your final submission.
          </p>
        </div>

        {/* Hackathon Selector */}
        {availableHackathons.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-[var(--hackhub-ink)]/60 uppercase">Hackathon:</span>
            <select
              value={activeHackathonId}
              onChange={(e) => {
                setSelectedHackathonId(e.target.value);
                setActiveResult(null);
              }}
              className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-1.5 text-xs font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0px_#1F2937]"
            >
              {availableHackathons.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.title} {h.isRegistered ? "(Registered)" : ""}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* ── Advisory Disclaimer Banner ── */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-4 shadow-[4px_4px_0px_#1F2937] flex items-start gap-3">
        <Info className="h-5 w-5 text-[var(--hackhub-orange)] shrink-0 mt-0.5" />
        <div className="text-xs text-[var(--hackhub-ink)] leading-relaxed">
          <p className="font-bold text-sm mb-0.5">Advisory Pre-Check Disclaimer</p>
          This check is <strong>formative and advisory only</strong> to help you identify external attribution gaps,
          pre-hackathon commit flags, and potential documentation overlaps prior to submitting. Running this check does
          not guarantee automatic advancement or accuse any team of misconduct. Final screening is evaluated by hackathon
          organizers upon final submission.
        </div>
      </div>

      {/* Notice if no hackathons available anywhere */}
      {!regLoading && !hackLoading && availableHackathons.length === 0 && (
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
          <span>
            No active hackathons found on the platform. Please check back when an organizer publishes a hackathon.
          </span>
        </div>
      )}

      {/* ── Main Input & History Grid ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Form + Current Result */}
        <div className="lg:col-span-2 space-y-6">
          {/* Submission Form Card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Scan Your Repository</CardTitle>
              <CardDescription>
                Provide your public GitHub repository URL to trigger static analysis.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleRunCheck} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--hackhub-ink)] uppercase mb-1">
                    GitHub Repository URL <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="url"
                    required
                    placeholder="https://github.com/your-team/project-repo"
                    value={githubLink}
                    onChange={(e) => setGithubLink(e.target.value)}
                    className="w-full rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white px-3.5 py-2.5 text-sm font-medium text-[var(--hackhub-ink)] shadow-[2px_2px_0px_#1F2937] placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[var(--hackhub-orange)]"
                  />
                  {githubLink.trim() && !isUrlValid && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">
                      Please enter a valid GitHub repository URL (e.g. https://github.com/owner/repo)
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[var(--hackhub-ink)] uppercase mb-1">
                      Project Title (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. EcoTrack AI"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white px-3.5 py-2 text-sm font-medium text-[var(--hackhub-ink)] shadow-[2px_2px_0px_#1F2937] placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[var(--hackhub-orange)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[var(--hackhub-ink)] uppercase mb-1">
                      Brief Description (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="Key features and tech stack"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white px-3.5 py-2 text-sm font-medium text-[var(--hackhub-ink)] shadow-[2px_2px_0px_#1F2937] placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[var(--hackhub-orange)]"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                  <div className="text-xs text-[var(--hackhub-ink)]/60">
                    {!githubLink.trim() ? (
                      <span>Enter your public GitHub repository URL above to enable scan.</span>
                    ) : !isUrlValid ? (
                      <span className="text-red-600">Incomplete or invalid GitHub repository URL.</span>
                    ) : !activeHackathonId ? (
                      <span className="text-amber-600">Select a hackathon above to run this advisory scan.</span>
                    ) : (
                      <span className="text-emerald-600 font-medium">Ready for advisory screening.</span>
                    )}
                  </div>
                  <Button
                    type="submit"
                    loading={preCheckMut.isPending}
                    disabled={!canSubmit}
                  >
                    <Sparkles className="h-4 w-4 mr-1.5" />
                    {preCheckMut.isPending ? "Scanning Repository..." : "Run Advisory Pre-Check"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Active Result View */}
          {activeResult && (
            <div className="space-y-6">
              {/* Score & Risk Overview */}
              <Card>
                <CardContent className="p-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b-2 border-[var(--hackhub-ink)]/10 pb-5">
                    <div>
                      <span className="text-xs font-bold text-[var(--hackhub-ink)]/60 uppercase">Advisory Assessment</span>
                      <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-0.5">
                        {activeResult.repositoryMetadata?.repo || "Scanned Project"}
                      </h3>
                      <p className="text-xs text-[var(--hackhub-ink)]/60 mt-0.5">
                        Commit: <code className="bg-gray-100 px-1 py-0.5 rounded">{activeResult.analyzedCommit?.substring(0, 7) || "HEAD"}</code> • Branch: {activeResult.repositoryMetadata?.defaultBranch || "main"}
                      </p>
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Risk Level</span>
                        <Badge tone={getRiskTone(activeResult.riskLevel)} className="mt-0.5 uppercase tracking-wide">
                          {activeResult.riskLevel}
                        </Badge>
                      </div>
                      <div className="text-right pl-4 border-l-2 border-[var(--hackhub-ink)]/10">
                        <span className="text-xs font-bold text-[var(--hackhub-ink)]/50 uppercase block">Originality</span>
                        <span className={`text-3xl font-extrabold font-[var(--font-display)] ${getScoreColor(activeResult.originalityScore)}`}>
                          {activeResult.originalityScore}%
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Summary note */}
                  <p className="text-sm text-[var(--hackhub-ink)] leading-relaxed mt-4">
                    {activeResult.summary}
                  </p>
                </CardContent>
              </Card>

              {/* 5-Signal Breakdown */}
              {activeResult.signalBreakdown && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">5-Signal Dimensional Breakdown</CardTitle>
                    <CardDescription>
                      Independent inspection of code similarity, provenance lineage, commit span, documentation, and AST structure.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {renderSignalBar("Code & Shingle Similarity", activeResult.signalBreakdown.codeSimilarity)}
                    {renderSignalBar("Repository Provenance", activeResult.signalBreakdown.provenance)}
                    {renderSignalBar("Commit History & Velocity", activeResult.signalBreakdown.commitHistory)}
                    {renderSignalBar("Documentation & README", activeResult.signalBreakdown.documentation)}
                    {renderSignalBar("AST Structural Signatures", activeResult.signalBreakdown.structural)}
                  </CardContent>
                </Card>
              )}

              {/* Recommendations — What Should I Fix? */}
              {activeResult.recommendations && activeResult.recommendations.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <CheckCircle2 className="h-5 w-5 text-[var(--hackhub-green)]" />
                      What Should I Fix?
                    </CardTitle>
                    <CardDescription>Actionable recommendations to improve your project presentation before submission.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2.5">
                      {activeResult.recommendations.map((rec, i) => (
                        <li key={i} className="flex items-start gap-2.5 text-xs text-[var(--hackhub-ink)]">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--hackhub-orange-soft)] text-[var(--hackhub-orange)] font-bold text-[10px]">
                            {i + 1}
                          </span>
                          <span className="pt-0.5 leading-relaxed">{rec}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              )}

              {/* Findings & Evidence */}
              {activeResult.findings && activeResult.findings.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Specific Findings & Evidence</CardTitle>
                    <CardDescription>Reproducible pointers discovered during static parsing.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {activeResult.findings.map((f) => (
                      <div
                        key={f.id || f.title}
                        className={`rounded-2xl border-2 border-[var(--hackhub-ink)] p-3.5 text-xs space-y-1.5 ${
                          f.severity === "critical"
                            ? "bg-red-50"
                            : f.severity === "warning"
                            ? "bg-amber-50"
                            : "bg-white"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[var(--hackhub-ink)]">{f.title}</span>
                          <Badge tone={f.severity === "critical" ? "danger" : f.severity === "warning" ? "warning" : "muted"}>
                            {f.severity}
                          </Badge>
                        </div>
                        <p className="text-[var(--hackhub-ink)]/80 leading-relaxed">{f.message}</p>
                        {f.evidence?.submittedFile && (
                          <div className="text-[11px] text-[var(--hackhub-ink)]/60 font-mono mt-1">
                            File: {f.evidence.submittedFile} {f.evidence.similarity ? `(${Math.round(f.evidence.similarity * 100)}% match)` : ""}
                          </div>
                        )}
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </div>

        {/* Right 1 Col: Historical Runs */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <History className="h-4 w-4 text-[var(--hackhub-orange)]" />
                Pre-Check History
              </CardTitle>
              <CardDescription>Previous scans run for this hackathon.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {historyLoading ? (
                <div className="p-6 text-center">
                  <Spinner label="Loading scan history..." />
                </div>
              ) : !historyData?.history || historyData.history.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--hackhub-ink)]/50">
                  No previous scans recorded. Submit your repository above to run your first check.
                </div>
              ) : (
                <div className="divide-y-2 divide-[var(--hackhub-ink)]/10">
                  {historyData.history.map((item) => (
                    <button
                      key={item._id}
                      onClick={() => setActiveResult(item)}
                      className={`w-full text-left p-3.5 transition-colors hover:bg-white flex items-center justify-between gap-2 ${
                        activeResult?._id === item._id ? "bg-[var(--hackhub-orange-soft)]/40" : ""
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-1.5">
                          <Badge tone={getRiskTone(item.riskLevel)} className="text-[10px] px-1.5 py-0">
                            {item.riskLevel}
                          </Badge>
                          <span className="text-xs font-bold text-[var(--hackhub-ink)]">
                            {item.originalityScore}%
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--hackhub-ink)]/60 mt-1 truncate max-w-[180px]">
                          {item.githubLink.replace("https://github.com/", "")}
                        </p>
                        <span className="text-[10px] text-[var(--hackhub-ink)]/40 block mt-0.5">
                          {new Date(item.createdAt).toLocaleDateString()} at {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <ChevronRight className="h-4 w-4 text-[var(--hackhub-ink)]/40 shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function renderSignalBar(label: string, item: { score: number; confidence: number; description: string }) {
  // Score is risk (0-100), so originality percentage is 100 - score
  const origPercent = Math.max(0, 100 - item.score);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-bold text-[var(--hackhub-ink)]">{label}</span>
        <span className="font-bold text-[var(--hackhub-ink)]">{origPercent}% Original</span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-[var(--hackhub-cream)] border border-[var(--hackhub-ink)] overflow-hidden">
        <div
          className={`h-full transition-all duration-500 ${
            origPercent >= 75 ? "bg-[var(--hackhub-green)]" : origPercent >= 50 ? "bg-[var(--hackhub-orange)]" : "bg-[var(--hackhub-red)]"
          }`}
          style={{ width: `${origPercent}%` }}
        />
      </div>
      <p className="text-[11px] text-[var(--hackhub-ink)]/60">{item.description}</p>
    </div>
  );
}

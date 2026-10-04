import { GitBranch, Star, GitFork, AlertCircle, Clock, Users, Code, BookOpen } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import { useGithubAnalysis } from "@/hooks/useGithub";

interface GithubRepoAnalysisCardProps {
  url: string | undefined;
}

export function GithubRepoAnalysisCard({ url }: GithubRepoAnalysisCardProps) {
  const { data, isLoading, isError } = useGithubAnalysis(url);

  if (!url || !url.includes("github.com")) {
    return null;
  }

  if (isLoading) {
    return (
      <Card className="p-4">
        <div className="flex items-center gap-3">
          <Spinner />
          <span className="text-xs text-[var(--hackhub-ink)]/60">Analyzing GitHub repository...</span>
        </div>
      </Card>
    );
  }

  if (isError || !data?.analysis?.valid) {
    return null;
  }

  const a = data.analysis;
  const p = a.provenance;

  const confidenceTone =
    p.provenanceConfidence === "high"
      ? ("success" as const)
      : p.provenanceConfidence === "medium"
        ? ("warning" as const)
        : ("danger" as const);

  return (
    <Card className="overflow-hidden border-2">
      <CardHeader className="bg-[var(--hackhub-cream)]/50 pb-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-[var(--hackhub-ink)]" />
            <CardTitle className="text-sm font-bold font-[var(--font-display)]">
              {a.fullName}
            </CardTitle>
            <Badge tone="muted">{a.visibility}</Badge>
            {p.isFork && <Badge tone="warning">Fork</Badge>}
          </div>
          <Badge tone={confidenceTone}>
            Provenance: {p.provenanceConfidence} confidence
          </Badge>
        </div>
        {a.description && (
          <CardDescription className="text-xs line-clamp-2 mt-1">
            {a.description}
          </CardDescription>
        )}
      </CardHeader>

      <CardContent className="pt-3 space-y-3">
        {/* Repo Stats Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div className="rounded-xl bg-slate-50 p-2 text-center border border-[var(--hackhub-ink)]/10">
            <span className="text-[var(--hackhub-ink)]/50 text-[10px] uppercase font-bold block">Repo Age</span>
            <span className="font-bold text-[var(--hackhub-ink)]">{p.repoAgeDays} days</span>
          </div>
          <div className="rounded-xl bg-slate-50 p-2 text-center border border-[var(--hackhub-ink)]/10">
            <span className="text-[var(--hackhub-ink)]/50 text-[10px] uppercase font-bold block">Commits</span>
            <span className="font-bold text-[var(--hackhub-ink)]">{p.commitCount}</span>
          </div>
          <div className="rounded-xl bg-slate-50 p-2 text-center border border-[var(--hackhub-ink)]/10">
            <span className="text-[var(--hackhub-ink)]/50 text-[10px] uppercase font-bold block">Contributors</span>
            <span className="font-bold text-[var(--hackhub-ink)]">{a.contributors.length}</span>
          </div>
          <div className="rounded-xl bg-slate-50 p-2 text-center border border-[var(--hackhub-ink)]/10">
            <span className="text-[var(--hackhub-ink)]/50 text-[10px] uppercase font-bold block">Primary Language</span>
            <span className="font-bold text-[var(--hackhub-ink)]">{a.language}</span>
          </div>
        </div>

        {/* Recent Commits Preview */}
        {a.recentCommits.length > 0 && (
          <div className="space-y-1.5">
            <span className="text-[10px] font-bold text-[var(--hackhub-ink)]/50 uppercase tracking-wider block">
              Recent Commits ({a.recentCommits.length})
            </span>
            <div className="max-h-24 overflow-y-auto space-y-1 pr-1 text-xs">
              {a.recentCommits.slice(0, 5).map((c) => (
                <div key={c.sha} className="flex items-center justify-between text-xs py-0.5">
                  <div className="flex items-center gap-1.5 truncate">
                    <span className="font-mono text-[10px] text-[var(--hackhub-ink)]/40">{c.sha}</span>
                    <span className="truncate text-[var(--hackhub-ink)]/80">{c.message}</span>
                  </div>
                  <span className="text-[10px] text-[var(--hackhub-ink)]/40 shrink-0 ml-2">
                    {c.author}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* README preview */}
        {a.hasReadme && a.readmePreview && (
          <div className="rounded-xl bg-slate-50 p-2.5 border border-[var(--hackhub-ink)]/10 text-xs">
            <span className="text-[10px] font-bold text-[var(--hackhub-ink)]/50 uppercase block mb-1">
              README Preview
            </span>
            <p className="text-[var(--hackhub-ink)]/70 line-clamp-3 text-[11px] whitespace-pre-wrap font-mono">
              {a.readmePreview}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

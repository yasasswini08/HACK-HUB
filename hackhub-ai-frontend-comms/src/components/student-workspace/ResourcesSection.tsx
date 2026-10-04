import {
  BookOpen,
  FolderGit2,
  Database,
  FileCode,
  FileText,
  ExternalLink,
  Download,
  Layers,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";

interface ResourcesSectionProps {
  data: StudentWorkspaceData;
}

export function ResourcesSection({ data }: ResourcesSectionProps) {
  const { hackathon, problem } = data;

  const hackathonResources = hackathon.resources || [];
  const problemResources = (problem?.resources || []).map((r) => ({
    title: r.title,
    url: r.url,
    type: (r.type as any) || "other",
    description: `Provided for ${problem?.title || "assigned problem"}`,
  }));
  const problemAttachments = (problem?.attachments || []).map((a) => ({
    title: a.title,
    url: a.fileUrl,
    type: "documentation" as const,
    description: "Official Problem Statement Attachment",
  }));

  const allResources = [...hackathonResources, ...problemResources, ...problemAttachments];

  const getIconForType = (type?: string) => {
    switch (type) {
      case "starter_repo":
        return <FolderGit2 className="h-5 w-5 text-indigo-500" />;
      case "dataset":
        return <Database className="h-5 w-5 text-emerald-500" />;
      case "documentation":
      case "guidelines":
        return <FileText className="h-5 w-5 text-blue-500" />;
      case "template":
        return <FileCode className="h-5 w-5 text-purple-500" />;
      default:
        return <BookOpen className="h-5 w-5 text-[var(--hackhub-orange)]" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Header Banner */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <Badge tone="primary">Knowledge & Assets</Badge>
            <h2 className="text-2xl sm:text-3xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              Resources Hub
            </h2>
            <p className="text-xs sm:text-sm text-[--color-muted]">
              Curated documentation, starter repositories, datasets, and guides provided by organizers for {hackathon.title}.
            </p>
          </div>
          <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3.5 py-2 text-xs font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]">
            {allResources.length} Available Resources
          </div>
        </div>
      </div>

      {/* 2. Resources List */}
      {allResources.length === 0 ? (
        <Card className="p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-slate-100 text-slate-500 shadow-[2px_2px_0_var(--hackhub-ink)]">
            <BookOpen className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            No resources published yet
          </h3>
          <p className="mt-1 text-xs text-[--color-muted] max-w-sm mx-auto">
            When organizers add official starter code, API docs, or datasets for this hackathon, they will appear here.
          </p>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {allResources.map((res, i) => (
            <Card
              key={i}
              className="p-5 flex flex-col justify-between hover:border-[var(--hackhub-orange)] hover:shadow-md transition-all"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                    {getIconForType(res.type)}
                  </div>
                  {res.type && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                      {res.type.replace(/_/g, " ")}
                    </span>
                  )}
                </div>

                <h4 className="mt-3 font-bold text-base text-[var(--hackhub-ink)] line-clamp-2">
                  {res.title}
                </h4>

                {res.description && (
                  <p className="mt-1.5 text-xs text-[--color-muted] line-clamp-3">
                    {res.description}
                  </p>
                )}
              </div>

              <div className="mt-5 pt-3 border-t border-[--color-border]">
                <a
                  href={res.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex w-full items-center justify-between rounded-xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] px-3 py-2 text-xs font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] hover:bg-white transition-all active:translate-y-0.5"
                >
                  <span>Open Resource</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

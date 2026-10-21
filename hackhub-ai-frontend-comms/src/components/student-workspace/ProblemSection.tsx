import {
  Target,
  Building,
  CheckCircle2,
  AlertTriangle,
  FileText,
  HelpCircle,
  Download,
  ExternalLink,
  Layers,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type { WorkspaceSection } from "./WorkspaceSidebar";

interface ProblemSectionProps {
  data: StudentWorkspaceData;
  onNavigateSection: (section: WorkspaceSection) => void;
}

export function ProblemSection({ data, onNavigateSection }: ProblemSectionProps) {
  const { problem, hackathon } = data;

  if (!problem) {
    return (
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-8 text-center shadow-[4px_4px_0_var(--hackhub-ink)] max-w-2xl mx-auto space-y-4 my-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-blue-50 text-blue-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
          <Target className="h-7 w-7" />
        </div>
        <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
          Problem Statement Not Yet Assigned
        </h3>
        <p className="text-sm text-[--color-muted] max-w-md mx-auto">
          The organizer has not assigned a problem statement to your team yet. Please check back later.
        </p>
        <div className="pt-2">
          <Button
            variant="outline"
            onClick={() => onNavigateSection("timeline")}
          >
            Check Lifecycle Timeline
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Problem Header Card */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="primary">Allocated Problem</Badge>
              {problem.problemId && <Badge tone="muted">ID: {problem.problemId}</Badge>}
              {problem.organization && (
                <div className="flex items-center gap-1 text-xs font-semibold text-[--color-muted]">
                  <Building className="h-3.5 w-3.5" />
                  <span>{problem.organization}</span>
                </div>
              )}
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              {problem.title}
            </h2>
          </div>

          <Button
            onClick={() => onNavigateSection("base")}
            className="shrink-0 gap-2 font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
          >
            <Layers className="h-4 w-4" /> Start Project Submission
          </Button>
        </div>
      </div>

      {/* 2. Detailed Problem Description */}
      <Card className="p-6">
        <h3 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mb-3">
          Challenge Overview
        </h3>
        <div className="prose prose-sm max-w-none text-slate-700 whitespace-pre-line leading-relaxed">
          {problem.description}
        </div>
      </Card>

      {/* 3. Requirements, Constraints & Expected Deliverables */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Requirements */}
        {Boolean(problem.requirements && (Array.isArray(problem.requirements) ? problem.requirements.length > 0 : Boolean(String(problem.requirements).trim()))) && (
          <Card className="p-6">
            <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mb-3 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Requirements
            </h3>
            <ul className="space-y-2 text-xs sm:text-sm text-slate-700">
              {Array.isArray(problem.requirements) ? (
                problem.requirements.map((req, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="font-bold text-[var(--hackhub-orange)]">•</span>
                    <span>{req}</span>
                  </li>
                ))
              ) : (
                <li className="flex items-start gap-2">
                  <span className="font-bold text-[var(--hackhub-orange)]">•</span>
                  <span>{String(problem.requirements)}</span>
                </li>
              )}
            </ul>
          </Card>
        )}

        {/* Constraints */}
        {Boolean(problem.constraints && (Array.isArray(problem.constraints) ? problem.constraints.length > 0 : Boolean(String(problem.constraints).trim()))) && (
          <Card className="p-6">
            <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mb-3 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Technical Constraints
            </h3>
            <ul className="space-y-2 text-xs sm:text-sm text-slate-700">
              {Array.isArray(problem.constraints) ? (
                problem.constraints.map((c, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="font-bold text-amber-600">•</span>
                    <span>{c}</span>
                  </li>
                ))
              ) : (
                <li className="flex items-start gap-2">
                  <span className="font-bold text-amber-600">•</span>
                  <span>{String(problem.constraints)}</span>
                </li>
              )}
            </ul>
          </Card>
        )}

        {/* Deliverables */}
        {Boolean(problem.deliverables && (Array.isArray(problem.deliverables) ? problem.deliverables.length > 0 : Boolean(String(problem.deliverables).trim()))) && (
          <Card className="p-6">
            <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mb-3 flex items-center gap-2">
              <FileText className="h-4 w-4 text-blue-600" />
              Expected Deliverables
            </h3>
            <ul className="space-y-2 text-xs sm:text-sm text-slate-700">
              {Array.isArray(problem.deliverables) ? (
                problem.deliverables.map((del, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="font-bold text-blue-600">•</span>
                    <span>{del}</span>
                  </li>
                ))
              ) : (
                <li className="flex items-start gap-2">
                  <span className="font-bold text-blue-600">•</span>
                  <span>{String(problem.deliverables)}</span>
                </li>
              )}
            </ul>
          </Card>
        )}

        {/* Evaluation Criteria for this problem */}
        {Boolean(problem.evaluationCriteria && Array.isArray(problem.evaluationCriteria) && problem.evaluationCriteria.length > 0) && (
          <Card className="p-6">
            <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mb-3 flex items-center gap-2">
              <Target className="h-4 w-4 text-purple-600" />
              Evaluation Criteria Breakdown
            </h3>
            <div className="space-y-2 text-xs sm:text-sm">
              {problem.evaluationCriteria?.map((crit: any, i: number) => (
                <div key={i} className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="font-semibold text-slate-700">{crit.name || crit.criterion || `Criterion ${i + 1}`}</span>
                  <Badge tone="primary">{crit.weight}%</Badge>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      {/* 4. FAQs & Resources */}
      {problem.faqs && problem.faqs.length > 0 && (
        <Card className="p-6">
          <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mb-4 flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-[var(--hackhub-orange)]" />
            Frequently Asked Questions
          </h3>
          <div className="space-y-4">
            {problem.faqs.map((faq, i) => (
              <div key={i} className="rounded-xl border border-[--color-border] bg-white p-4">
                <p className="font-bold text-sm text-[var(--hackhub-ink)]">
                  Q: {faq.question}
                </p>
                <p className="mt-1 text-xs sm:text-sm text-[--color-muted]">
                  {faq.answer}
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 5. Attachments */}
      {problem.attachments && problem.attachments.length > 0 && (
        <Card className="p-6">
          <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mb-3">
            Reference Files & Attachments
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {problem.attachments.map((att, i) => (
              <a
                key={i}
                href={att.fileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-3 text-xs font-bold text-[var(--hackhub-ink)] hover:bg-white transition-all shadow-[2px_2px_0_var(--hackhub-ink)]"
              >
                <span className="truncate">{att.title}</span>
                <Download className="h-3.5 w-3.5 shrink-0 ml-2" />
              </a>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

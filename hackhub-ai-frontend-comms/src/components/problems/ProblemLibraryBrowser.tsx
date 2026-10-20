import React, { useState } from "react";
import {
  Search,
  Filter,
  Plus,
  BookOpen,
  CheckCircle2,
  Layers,
  ArrowRight,
  ExternalLink,
  Tag,
  Clock,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  X,
  AlertTriangle,
  Award,
  Check,
  Code2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  useProblemLibrary,
  useAddLibraryProblemToHackathon,
} from "@/hooks/useProblemsAndAllocation";
import type { ProblemStatement } from "@/types";
import { cn } from "@/lib/utils";

export interface ProblemLibraryBrowserProps {
  hackathonId?: string;
  onSelectProblem?: (problem: ProblemStatement) => void;
  onClose?: () => void;
  onOpenCustomCreate?: () => void;
  readOnly?: boolean;
}

export function ProblemLibraryBrowser({
  hackathonId,
  onSelectProblem,
  onClose,
  onOpenCustomCreate,
  readOnly = false,
}: ProblemLibraryBrowserProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedDomain, setSelectedDomain] = useState("All");
  const [selectedDifficulty, setSelectedDifficulty] = useState("All");
  const [page, setPage] = useState(1);
  const [activePreviewProblem, setActivePreviewProblem] = useState<ProblemStatement | null>(null);
  const [addedMap, setAddedMap] = useState<Record<string, boolean>>({});

  const addMut = useAddLibraryProblemToHackathon(hackathonId || "");

  const { data, isLoading, isError, refetch } = useProblemLibrary({
    search: searchTerm,
    domain: selectedDomain,
    difficulty: selectedDifficulty,
    page,
    limit: 9,
  });

  const problems = data?.problems || [];
  const total = data?.total || 0;
  const totalPages = data?.totalPages || 1;
  const domainsList = [
    "All",
    "Artificial Intelligence and Machine Learning",
    "Web and Mobile Development",
    "Cybersecurity",
    "Healthcare and MedTech",
    "FinTech",
    "Agriculture and Sustainability",
    "Smart Cities and IoT",
    "Education and Accessibility",
    "Blockchain and Web3",
    "Open Innovation and Other",
  ];

  const handleAdd = async (problem: ProblemStatement) => {
    if (!hackathonId) {
      if (onSelectProblem) onSelectProblem(problem);
      return;
    }

    try {
      await addMut.mutateAsync(problem._id);
      setAddedMap((prev) => ({ ...prev, [problem._id]: true }));
      if (onSelectProblem) onSelectProblem(problem);
    } catch (err: any) {
      console.error("Failed to add problem:", err);
    }
  };

  const getDifficultyBadge = (diff: string) => {
    switch (diff) {
      case "easy":
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">Easy</span>;
      case "hard":
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">Hard</span>;
      case "medium":
      default:
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">Medium</span>;
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#FAFAFA] rounded-2xl overflow-hidden border-2 border-[var(--hackhub-ink)] shadow-[4px_4px_0_var(--hackhub-ink)]">
      {/* ─── Top Header Bar ─── */}
      <div className="p-4 sm:p-5 border-b-2 border-[var(--hackhub-ink)] bg-white flex flex-col md:flex-row md:items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#FFF5F2] flex items-center justify-center text-[#FF4D26] shadow-[2px_2px_0_var(--hackhub-ink)]">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg sm:text-xl font-bold text-gray-900 font-[var(--font-display)]">
                Problem Statement Library
              </h2>
              <span className="rounded-full bg-[#E0F2FE] border border-[#0284C7]/30 px-2 py-0.5 text-[10px] font-bold text-[#0284C7]">
                100 Curated Presets
              </span>
            </div>
            <p className="text-xs text-gray-500">
              Browse platform-wide curated problems or add custom challenges to your hackathon.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start md:self-auto">
          {onOpenCustomCreate && (
            <Button
              type="button"
              size="sm"
              onClick={onOpenCustomCreate}
              className="bg-[#18181B] hover:bg-black text-white text-xs font-bold rounded-xl border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" /> Create Custom Problem
            </Button>
          )}
          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg border-2 border-gray-300 hover:border-gray-900 text-gray-500 hover:text-gray-900 transition-colors"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* ─── Search & Filters Bar ─── */}
      <div className="p-4 bg-white border-b border-gray-200 shrink-0 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              placeholder="Search by title, keyword, skills (e.g. AI, WebRTC, Vision, DeFi)..."
              className="pl-9 pr-4 py-2 text-xs rounded-xl border-2 border-gray-300 focus:border-[#FF4D26] w-full"
            />
            {searchTerm && (
              <button
                onClick={() => {
                  setSearchTerm("");
                  setPage(1);
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-xs"
              >
                Clear
              </button>
            )}
          </div>

          {/* Difficulty Filter */}
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-xs font-bold text-gray-500 font-mono hidden sm:inline">Difficulty:</span>
            {["All", "easy", "medium", "hard"].map((diff) => (
              <button
                key={diff}
                onClick={() => {
                  setSelectedDifficulty(diff);
                  setPage(1);
                }}
                className={cn(
                  "px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors capitalize",
                  selectedDifficulty.toLowerCase() === diff.toLowerCase()
                    ? "bg-[#18181B] text-white border-[var(--hackhub-ink)] shadow-2xs"
                    : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                )}
              >
                {diff}
              </button>
            ))}
          </div>
        </div>

        {/* Domain Category Filter Tabs (Horizontal Scroll) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none text-xs">
          {domainsList.map((dom) => {
            const isSelected = selectedDomain.toLowerCase() === dom.toLowerCase();
            return (
              <button
                key={dom}
                onClick={() => {
                  setSelectedDomain(dom);
                  setPage(1);
                }}
                className={cn(
                  "px-3 py-1.5 rounded-full font-bold whitespace-nowrap border transition-all text-xs shrink-0 select-none",
                  isSelected
                    ? "bg-[#FF4D26] text-white border-[#FF4D26] shadow-xs"
                    : "bg-gray-100 hover:bg-gray-200/80 text-gray-700 border-gray-200"
                )}
              >
                {dom === "All" ? "All Domains" : dom}
              </button>
            );
          })}
        </div>
      </div>

      {/* ─── Main Content Grid & Detail Viewer ─── */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {isLoading && (
          <div className="py-16 flex flex-col items-center justify-center">
            <Spinner label="Loading curated problem presets..." />
          </div>
        )}

        {isError && (
          <div className="py-12 text-center">
            <AlertTriangle className="h-8 w-8 text-amber-500 mx-auto mb-2" />
            <p className="text-sm font-bold text-gray-800">Failed to load problem library</p>
            <Button size="sm" variant="outline" onClick={() => refetch()} className="mt-3">
              Try Again
            </Button>
          </div>
        )}

        {!isLoading && !isError && problems.length === 0 && (
          <EmptyState
            icon={<BookOpen className="h-8 w-8 text-gray-400" />}
            title="No problem statements match your filter"
            description="Try searching for a different keyword or domain, or create a custom problem statement."
            action={
              onOpenCustomCreate && (
                <Button size="sm" onClick={onOpenCustomCreate} className="mt-3">
                  <Plus className="h-4 w-4" /> Create Custom Problem
                </Button>
              )
            }
          />
        )}

        {/* Cards Grid */}
        {!isLoading && !isError && problems.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {problems.map((p) => {
              const isAdded = addedMap[p._id] || (hackathonId && p.hackathons?.includes(hackathonId));

              return (
                <div
                  key={p._id}
                  className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[2px_2px_0_var(--hackhub-ink)] flex flex-col justify-between hover:-translate-y-0.5 transition-all text-left group"
                >
                  <div>
                    {/* Code & Domain & Difficulty Header */}
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="font-mono text-[11px] font-black text-gray-700 bg-gray-100 px-2 py-0.5 rounded border border-gray-200">
                        {p.code}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {getDifficultyBadge(p.difficulty)}
                      </div>
                    </div>

                    {/* Problem Title */}
                    <h3 className="text-sm font-bold text-gray-950 group-hover:text-[#FF4D26] transition-colors leading-snug line-clamp-2">
                      {p.title}
                    </h3>

                    {/* Domain Category */}
                    <p className="text-[11px] font-semibold text-[#0284C7] mt-1 truncate">
                      {p.domain}
                    </p>

                    {/* Short Summary */}
                    <p className="text-xs text-gray-600 mt-2 line-clamp-3 leading-relaxed">
                      {p.summary || p.description}
                    </p>

                    {/* Skills / Tags */}
                    {p.requiredSkills && p.requiredSkills.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-3">
                        {p.requiredSkills.slice(0, 3).map((s, i) => (
                          <span
                            key={i}
                            className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-gray-100 text-gray-700 border border-gray-200"
                          >
                            {s}
                          </span>
                        ))}
                        {p.requiredSkills.length > 3 && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium text-gray-500">
                            +{p.requiredSkills.length - 3}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Actions Bar */}
                  <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setActivePreviewProblem(p)}
                      className="text-xs font-bold text-gray-700 hover:text-[#FF4D26] flex items-center gap-1 transition-colors"
                    >
                      <Sparkles className="h-3 w-3" /> Preview
                    </button>

                    {!readOnly && hackathonId && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={isAdded || addMut.isPending}
                        onClick={() => handleAdd(p)}
                        className={cn(
                          "text-xs font-bold rounded-lg px-3 py-1.5 transition-all",
                          isAdded
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-none cursor-default"
                            : "bg-[#FF4D26] hover:bg-[#e03a14] text-white border border-[#FF4D26] shadow-xs"
                        )}
                      >
                        {isAdded ? (
                          <span className="flex items-center gap-1">
                            <Check className="h-3.5 w-3.5 stroke-[3]" /> Added
                          </span>
                        ) : (
                          <span className="flex items-center gap-1">
                            <Plus className="h-3.5 w-3.5" /> Select
                          </span>
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ─── Footer Pagination ─── */}
      {!isLoading && totalPages > 1 && (
        <div className="p-3 bg-white border-t-2 border-[var(--hackhub-ink)] flex items-center justify-between gap-3 text-xs shrink-0">
          <p className="text-gray-500 font-medium">
            Showing <span className="font-bold text-gray-900">{problems.length}</span> of{" "}
            <span className="font-bold text-gray-900">{total}</span> problems
          </p>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="text-xs font-bold h-8"
            >
              <ChevronLeft className="h-3.5 w-3.5 mr-1" /> Prev
            </Button>
            <span className="font-mono text-xs font-bold text-gray-700">
              Page {page} of {totalPages}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="text-xs font-bold h-8"
            >
              Next <ChevronRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </div>
        </div>
      )}

      {/* ─── Problem Detail Preview Modal ─── */}
      {activePreviewProblem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => setActivePreviewProblem(null)}
        >
          <div
            className="relative w-full max-w-2xl max-h-[85vh] overflow-y-auto bg-white rounded-2xl border-2 border-[var(--hackhub-ink)] shadow-[6px_6px_0_var(--hackhub-ink)] p-5 sm:p-6 text-left space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b pb-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-mono text-xs font-black bg-gray-100 px-2 py-0.5 rounded border">
                    {activePreviewProblem.code}
                  </span>
                  <span className="text-xs font-semibold text-[#0284C7]">
                    {activePreviewProblem.domain}
                  </span>
                  {getDifficultyBadge(activePreviewProblem.difficulty)}
                </div>
                <h3 className="text-lg font-bold text-gray-950 font-[var(--font-display)]">
                  {activePreviewProblem.title}
                </h3>
              </div>
              <button
                onClick={() => setActivePreviewProblem(null)}
                className="p-1 rounded-lg border hover:bg-gray-100 text-gray-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Motivation & Context */}
            {activePreviewProblem.motivation && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 text-xs text-amber-950">
                <p className="font-bold font-mono text-[10px] uppercase text-amber-700 mb-1">
                  Problem Context & Motivation
                </p>
                <p className="leading-relaxed">{activePreviewProblem.motivation}</p>
              </div>
            )}

            {/* Description */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 font-mono mb-1">
                Detailed Problem Statement
              </h4>
              <p className="text-xs text-gray-700 whitespace-pre-line leading-relaxed">
                {activePreviewProblem.description}
              </p>
            </div>

            {/* Functional Requirements */}
            {activePreviewProblem.functionalRequirements && activePreviewProblem.functionalRequirements.length > 0 && (
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 font-mono mb-2">
                  Functional Requirements
                </h4>
                <ul className="space-y-1.5 text-xs text-gray-700 pl-4 list-disc">
                  {activePreviewProblem.functionalRequirements.map((req, i) => (
                    <li key={i}>{req}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Constraints & Deliverables */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              {activePreviewProblem.constraints && (
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs">
                  <span className="font-bold font-mono text-[10px] uppercase text-gray-500 block mb-1">
                    Constraints & Assumptions
                  </span>
                  <p className="text-gray-700">{activePreviewProblem.constraints}</p>
                </div>
              )}
              {activePreviewProblem.expectedOutcome && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs">
                  <span className="font-bold font-mono text-[10px] uppercase text-emerald-700 block mb-1">
                    Expected Deliverables
                  </span>
                  <p className="text-emerald-950">{activePreviewProblem.expectedOutcome}</p>
                </div>
              )}
            </div>

            {/* Evaluation Rubrics */}
            {activePreviewProblem.evaluationCriteria && activePreviewProblem.evaluationCriteria.length > 0 && (
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 font-mono mb-2">
                  Suggested Evaluation Rubric
                </h4>
                <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 overflow-hidden text-xs">
                  {activePreviewProblem.evaluationCriteria.map((c, i) => (
                    <div key={i} className="p-2.5 flex items-center justify-between gap-3 bg-white">
                      <div>
                        <p className="font-bold text-gray-900">{c.criterion}</p>
                        {c.description && <p className="text-[11px] text-gray-500">{c.description}</p>}
                      </div>
                      <span className="px-2 py-0.5 rounded font-mono font-bold bg-gray-100 text-gray-800 text-[11px] shrink-0">
                        {c.weight}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Recommended Technologies */}
            {activePreviewProblem.recommendedTechnologies && activePreviewProblem.recommendedTechnologies.length > 0 && (
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 font-mono mb-1.5">
                  Recommended Technologies
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {activePreviewProblem.recommendedTechnologies.map((tech, i) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded-md text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200"
                    >
                      {tech}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Footer Action */}
            <div className="mt-5 pt-4 border-t flex items-center justify-end gap-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setActivePreviewProblem(null)}
                className="text-xs font-bold"
              >
                Close Preview
              </Button>
              {!readOnly && hackathonId && (
                <Button
                  size="sm"
                  onClick={() => {
                    handleAdd(activePreviewProblem);
                    setActivePreviewProblem(null);
                  }}
                  className="bg-[#FF4D26] hover:bg-[#e03a14] text-white text-xs font-bold"
                >
                  <Plus className="h-3.5 w-3.5 mr-1" /> Add to Hackathon
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

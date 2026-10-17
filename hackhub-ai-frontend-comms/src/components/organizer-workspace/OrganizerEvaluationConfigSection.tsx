import { useState, useEffect } from "react";
import {
  Sliders,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Shield,
  Layers,
  Sparkles,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Badge } from "@/components/ui/Badge";
import { useReviewRounds, useApproveCriteria } from "@/hooks/useReviewRounds";
import { useToast } from "@/hooks/useToast";
import type { Hackathon, ReviewRound } from "@/types";

interface OrganizerEvaluationConfigSectionProps {
  hackathon: Hackathon;
}

interface CriterionItem {
  id?: string;
  name: string;
  description: string;
  maxScore: number;
  passingScore: number;
  weight: number;
  mandatory?: boolean;
}

export function OrganizerEvaluationConfigSection({ hackathon }: OrganizerEvaluationConfigSectionProps) {
  const { toast } = useToast();
  const { data: roundsData, isLoading: roundsLoading } = useReviewRounds(hackathon._id);
  const approveCriteriaMut = useApproveCriteria(hackathon._id);

  const rounds = roundsData?.reviewRounds || [];
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");

  useEffect(() => {
    if (rounds.length > 0 && !selectedRoundId) {
      const active = rounds.find((r) => r.status === "active") || rounds[0];
      setSelectedRoundId(active._id);
    }
  }, [rounds, selectedRoundId]);

  const currentRound = rounds.find((r) => r._id === selectedRoundId);

  // Criteria State
  const defaultCriteria: CriterionItem[] = [
    { name: "Functional Completeness", description: "Executable implementation solving problem requirements", maxScore: 25, passingScore: 15, weight: 30, mandatory: true },
    { name: "Technical Architecture", description: "Clean codebase, scalable design, and API data contracts", maxScore: 25, passingScore: 15, weight: 25, mandatory: true },
    { name: "Verification & Automated Tests", description: "Automated test suites and reproducible results", maxScore: 25, passingScore: 15, weight: 25, mandatory: false },
    { name: "Innovation & Polish", description: "Novel engineering approach and user experience", maxScore: 25, passingScore: 12, weight: 20, mandatory: false },
  ];

  const [criteria, setCriteria] = useState<CriterionItem[]>(defaultCriteria);
  const [perJudgeShortlist, setPerJudgeShortlist] = useState<number>(3);
  const [overallFinalists, setOverallFinalists] = useState<number>(10);
  const [tieBreaker, setTieBreaker] = useState<string>("highest_technical");

  useEffect(() => {
    if (currentRound?.evaluationCriteria && currentRound.evaluationCriteria.length > 0) {
      setCriteria(
        currentRound.evaluationCriteria.map((c: any) => ({
          name: c.name || "Criterion",
          description: c.description || "",
          maxScore: c.maxScore || 25,
          passingScore: c.passingScore || 15,
          weight: c.weight || 25,
          mandatory: c.mandatory ?? true,
        }))
      );
    }
  }, [currentRound]);

  const handleAddCriterion = () => {
    setCriteria((prev) => [
      ...prev,
      {
        name: "",
        description: "",
        maxScore: 20,
        passingScore: 12,
        weight: 20,
        mandatory: false,
      },
    ]);
  };

  const handleRemoveCriterion = (idx: number) => {
    setCriteria((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleUpdateCriterion = (idx: number, field: keyof CriterionItem, val: any) => {
    setCriteria((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, [field]: val } : c))
    );
  };

  const totalMaxScore = criteria.reduce((sum, c) => sum + Number(c.maxScore || 0), 0);
  const totalWeight = criteria.reduce((sum, c) => sum + Number(c.weight || 0), 0);

  const handleSaveCriteria = async () => {
    if (!selectedRoundId) {
      toast("Please select a review round first", "error");
      return;
    }

    if (criteria.some((c) => !c.name.trim())) {
      toast("All criteria must have a title", "error");
      return;
    }

    try {
      await approveCriteriaMut.mutateAsync({
        roundId: selectedRoundId,
        data: {
          criteria: criteria.map((c) => ({
            name: c.name,
            description: c.description,
            maxScore: Number(c.maxScore),
            passingScore: Number(c.passingScore),
            weight: Number(c.weight),
            mandatory: Boolean(c.mandatory),
          })),
          problemStatement: hackathon.problemStatement || "",
        },
      });
      toast("Evaluation criteria and rubric successfully configured!", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save criteria", "error");
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#1F2937] font-[var(--font-display)] flex items-center gap-2">
            <Sliders className="h-5 w-5 text-[#0284C7]" />
            Evaluation Rubric & Configuration
          </h2>
          <p className="text-xs text-[#64748B] mt-1">
            Configure rubric criteria, weights, per-judge shortlist limits, and overall finalist quotas.
          </p>
        </div>

        {/* Round Switcher */}
        {rounds.length > 0 && (
          <div className="flex items-center gap-2">
            <Label className="text-xs font-bold text-[#1F2937]">Round:</Label>
            <select
              value={selectedRoundId}
              onChange={(e) => setSelectedRoundId(e.target.value)}
              className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-1.5 text-xs font-bold shadow-[2px_2px_0_var(--hackhub-ink)] focus:border-[#0284C7] focus:outline-none"
            >
              {rounds.map((r) => (
                <option key={r._id} value={r._id}>
                  Round {r.roundNumber} ({r.title || r.status})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Shortlist vs Finalist Configuration Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* Setting 1: Per-Judge Shortlist Limit */}
        <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
          <CardHeader className="pb-3 border-b-2 border-[var(--hackhub-ink)]/10">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-bold text-[#1F2937] flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#0284C7]" />
                Per-Judge Shortlist Quota
              </CardTitle>
              <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
                Judge Level
              </span>
            </div>
            <CardDescription className="text-xs text-[#64748B]">
              Maximum number of teams each assigned judge can nominate or shortlist from their pool.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-3">
            <div className="flex items-center gap-3">
              <Input
                type="number"
                min="1"
                max="20"
                value={perJudgeShortlist}
                onChange={(e) => setPerJudgeShortlist(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-24 text-center font-bold text-sm bg-white border-2 border-[var(--hackhub-ink)]/20 focus:border-[#0284C7]"
              />
              <span className="text-xs text-[#64748B]">
                teams per judge
              </span>
            </div>
            <p className="text-[11px] text-[#64748B] bg-[#F0F9FF] p-2.5 rounded-lg border border-[#0284C7]/20">
              💡 <strong>Judge Authority:</strong> Limits how many teams a single judge can advance to prevent any one judge from dominating the shortlist.
            </p>
          </CardContent>
        </Card>

        {/* Setting 2: Overall Finalist Count */}
        <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
          <CardHeader className="pb-3 border-b-2 border-[var(--hackhub-ink)]/10">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-bold text-[#1F2937] flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#0284C7]" />
                Overall Finalist Count
              </CardTitle>
              <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
                Hackathon Level
              </span>
            </div>
            <CardDescription className="text-xs text-[#64748B]">
              Total number of finalists that advance across all combined pools to the final presentation round.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-3">
            <div className="flex items-center gap-3">
              <Input
                type="number"
                min="1"
                max="100"
                value={overallFinalists}
                onChange={(e) => setOverallFinalists(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-24 text-center font-bold text-sm bg-white border-2 border-[var(--hackhub-ink)]/20 focus:border-[#0284C7]"
              />
              <span className="text-xs text-[#64748B]">
                total finalists overall
              </span>
            </div>
            <p className="text-[11px] text-[#64748B] bg-[#F0F9FF] p-2.5 rounded-lg border border-[#0284C7]/20">
              🏆 <strong>Finalist Selection:</strong> Distinct from the per-judge limit. Top ranked teams across all pools up to this total are selected.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Rubric Criteria Builder */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-4 border-b-2 border-[var(--hackhub-ink)]/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-bold text-[#1F2937] font-[var(--font-display)]">
                Evaluation Rubric Criteria
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Criteria used by human judges and recommended by the Autonomous AI Evaluation Agent.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-[#F0F9FF] px-2.5 py-1 text-xs font-mono font-bold text-[#64748B] border-2 border-[var(--hackhub-ink)]/20">
                Total Max: {totalMaxScore} pts
              </span>
              <span
                className={
                  totalWeight === 100
                    ? "rounded-full bg-[#E0F2FE] px-2.5 py-1 text-xs font-mono font-bold text-[#0284C7] border-2 border-[#0284C7]/30"
                    : "rounded-full bg-amber-100 px-2.5 py-1 text-xs font-mono font-bold text-amber-900 border-2 border-amber-300"
                }
              >
                Weight: {totalWeight}%
              </span>
              <Button
                size="sm"
                onClick={handleAddCriterion}
                className="gap-1.5 text-xs font-bold bg-[#0284C7] hover:bg-[#075985] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Criterion
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          {criteria.map((c, idx) => (
            <div
              key={idx}
              className="p-4 rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-[#F0F9FF] space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="sm:col-span-2">
                    <Label className="text-[11px] font-bold text-[#1F2937]">
                      Criterion Name
                    </Label>
                    <Input
                      value={c.name}
                      onChange={(e) => handleUpdateCriterion(idx, "name", e.target.value)}
                      placeholder="e.g. Functional Completeness"
                      className="mt-1 bg-white border-2 border-[var(--hackhub-ink)]/20 focus:border-[#0284C7] text-xs"
                    />
                  </div>
                  <div>
                    <Label className="text-[11px] font-bold text-[#1F2937]">
                      Max Score
                    </Label>
                    <Input
                      type="number"
                      min="1"
                      max="100"
                      value={c.maxScore}
                      onChange={(e) => handleUpdateCriterion(idx, "maxScore", e.target.value)}
                      className="mt-1 bg-white border-2 border-[var(--hackhub-ink)]/20 focus:border-[#0284C7] text-xs"
                    />
                  </div>
                  <div>
                    <Label className="text-[11px] font-bold text-[#1F2937]">
                      Weight (%)
                    </Label>
                    <Input
                      type="number"
                      min="1"
                      max="100"
                      value={c.weight}
                      onChange={(e) => handleUpdateCriterion(idx, "weight", e.target.value)}
                      className="mt-1 bg-white border-2 border-[var(--hackhub-ink)]/20 focus:border-[#0284C7] text-xs"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveCriterion(idx)}
                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 border border-transparent hover:border-rose-200 mt-5 transition-colors"
                  title="Remove criterion"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div>
                <Label className="text-[11px] font-bold text-[#1F2937]">
                  Scoring Guidance & Description
                </Label>
                <Input
                  value={c.description}
                  onChange={(e) => handleUpdateCriterion(idx, "description", e.target.value)}
                  placeholder="What evidence should judges look for?"
                  className="mt-1 bg-white border-2 border-[var(--hackhub-ink)]/20 focus:border-[#0284C7] text-xs"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id={`mandatory-${idx}`}
                  checked={c.mandatory}
                  onChange={(e) => handleUpdateCriterion(idx, "mandatory", e.target.checked)}
                  className="rounded border-[var(--hackhub-ink)]/30 text-[#0284C7] focus:ring-[#0284C7]"
                />
                <label htmlFor={`mandatory-${idx}`} className="text-xs font-semibold text-[#1F2937]">
                  Mandatory threshold (teams must score at least 50% on this criterion to advance)
                </label>
              </div>
            </div>
          ))}

          {/* Save Action */}
          <div className="flex justify-end pt-2">
            <Button
              onClick={handleSaveCriteria}
              disabled={approveCriteriaMut.isPending}
              className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold gap-2 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] transition-colors"
            >
              <CheckCircle2 className="h-4 w-4" />
              {approveCriteriaMut.isPending ? "Saving..." : "Save Evaluation Rubric"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

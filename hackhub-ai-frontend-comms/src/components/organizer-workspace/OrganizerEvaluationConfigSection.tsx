import { useState, useEffect, useMemo } from "react";
import {
  Sliders,
  CheckCircle2,
  Shield,
  Layers,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useReviewRounds, useUpdateRoundSchedule } from "@/hooks/useReviewRounds";
import { useToast } from "@/hooks/useToast";
import type { Hackathon } from "@/types";

interface OrganizerEvaluationConfigSectionProps {
  hackathon: Hackathon;
}

export function OrganizerEvaluationConfigSection({ hackathon }: OrganizerEvaluationConfigSectionProps) {
  const { toast } = useToast();
  const { data: roundsData } = useReviewRounds(hackathon._id);
  const updateScheduleMut = useUpdateRoundSchedule(hackathon._id);

  const rounds = useMemo(() => roundsData?.reviewRounds || [], [roundsData]);
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");

  useEffect(() => {
    if (rounds.length > 0 && !selectedRoundId) {
      const active = rounds.find((r) => r.status === "active") || rounds[0];
      setSelectedRoundId(active._id);
    }
  }, [rounds, selectedRoundId]);

  const currentRound = rounds.find((r) => r._id === selectedRoundId);

  const [perJudgeShortlist, setPerJudgeShortlist] = useState<number>(3);
  const [overallFinalists, setOverallFinalists] = useState<number>(10);

  useEffect(() => {
    if (currentRound?.finalistCount) {
      setOverallFinalists(currentRound.finalistCount);
    }
  }, [currentRound]);

  const handleSaveLimits = async () => {
    if (!selectedRoundId) {
      toast("Please select a review round first", "error");
      return;
    }

    try {
      await updateScheduleMut.mutateAsync({
        roundId: selectedRoundId,
        data: {
          finalistCount: Number(overallFinalists),
        },
      });
      toast("Evaluation limits saved successfully!", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save evaluation limits", "error");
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
            Configure per-judge shortlist limits and overall finalist quotas.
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

      {/* Save Action */}
      <div className="flex justify-end pt-2">
        <Button
          onClick={handleSaveLimits}
          disabled={updateScheduleMut.isPending}
          className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold gap-2 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] transition-colors"
        >
          <CheckCircle2 className="h-4 w-4" />
          {updateScheduleMut.isPending ? "Saving..." : "Save Limits"}
        </Button>
      </div>
    </div>
  );
}

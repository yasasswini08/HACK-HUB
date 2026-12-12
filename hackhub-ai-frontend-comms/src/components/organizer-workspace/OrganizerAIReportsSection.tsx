import { useState } from "react";
import { Sparkles, Shield, AlertTriangle } from "lucide-react";
import { JudgeAIEvaluationSection } from "@/components/judge-workspace/JudgeAIEvaluationSection";
import type { Hackathon } from "@/types";

interface OrganizerAIReportsSectionProps {
  hackathon: Hackathon;
  onNavigateToResults?: () => void;
}

export function OrganizerAIReportsSection({
  hackathon,
  onNavigateToResults,
}: OrganizerAIReportsSectionProps) {
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      {/* Top Banner explaining Organizer Oversight */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[0_4px_0_var(--hackhub-ink)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#E0F2FE] text-[#0284C7] shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#1F2937] font-[var(--font-display)]">
              Autonomous AI Project Verification Oversight
            </h3>
            <p className="text-xs text-[#64748B]">
              Inspect evidence-backed reports from sandboxed builds, algorithm checks, and problem alignment. AI evaluations are strictly advisory for human review.
            </p>
          </div>
        </div>
      </div>

      {/* Main Evidence Viewer */}
      <JudgeAIEvaluationSection
        hackathonId={hackathon._id}
        selectedTeamId={selectedTeamId}
        allowTrigger={true}
        onSelectTeam={(tId) => setSelectedTeamId(tId)}
        onProceedToScoring={() => {
          if (onNavigateToResults) onNavigateToResults();
        }}
      />
    </div>
  );
}

import { HackathonJourney } from "./HackathonJourney";
import { LifecycleStage, ReviewRound, SubmissionStatus } from "@/types";

interface StudentProgressJourneyProps {
  lifecycleStage: LifecycleStage;
  hasTeam: boolean;
  hasProblem: boolean;
  hasSubmission: boolean;
  submissionStatus?: SubmissionStatus;
  hasResult: boolean;
  reviewRounds?: ReviewRound[];
}

const STAGE_ORDER: LifecycleStage[] = [
  "draft", "registration_open", "registration_closed", "team_finalization",
  "hackathon_active", "problem_allocation", "evaluation", "results", "completed"
];
const stageIndex = (s: LifecycleStage) => STAGE_ORDER.indexOf(s);
const isAtLeast = (current: LifecycleStage, target: LifecycleStage) => stageIndex(current) >= stageIndex(target);

export function StudentProgressJourney({
  lifecycleStage,
  hasProblem,
  submissionStatus,
  hasResult,
  reviewRounds = [],
}: StudentProgressJourneyProps) {
  const sortedRounds = [...reviewRounds].sort((a, b) => a.roundNumber - b.roundNumber);

  const steps =
    sortedRounds.length > 0
      ? [
          {
            label: "Registered",
            completed: true,
            active: false,
          },
          {
            label: "Hackathon Started",
            completed: isAtLeast(lifecycleStage, "hackathon_active"),
            active: lifecycleStage === "hackathon_active",
          },
          {
            label: "Problem Allocated",
            completed: hasProblem || isAtLeast(lifecycleStage, "evaluation"),
            active: lifecycleStage === "problem_allocation",
          },
          ...sortedRounds.flatMap((r) => {
            const isRoundDone = r.status === "completed" || (r as any).lifecycleState === "completed";
            const isRoundPub = Boolean(r.isPublished || (r as any).resultsPublished);
            const isRoundActive = !isRoundDone && (r.status === "active" || r.submissionStatus === "open");
            return [
              {
                label: `R${r.roundNumber}: ${r.title}`,
                completed: isRoundDone || isRoundPub,
                active: isRoundActive && !isRoundPub,
              },
              {
                label: `R${r.roundNumber} Results`,
                completed: isRoundPub || isRoundDone,
                active: (r as any).lifecycleState === "qualification_pending",
              },
            ];
          }),
          {
            label: "Completed",
            completed: lifecycleStage === "completed",
            active: false,
          },
        ]
      : [
          {
            label: "Registered",
            completed: true,
            active: false,
          },
          {
            label: "Hackathon Started",
            completed: isAtLeast(lifecycleStage, "hackathon_active"),
            active: lifecycleStage === "hackathon_active",
          },
          {
            label: "Problem Allocated",
            completed: hasProblem,
            active: lifecycleStage === "problem_allocation",
          },
          {
            label: "Submitted",
            completed: submissionStatus === "submitted",
            active: submissionStatus === "draft",
          },
          {
            label: "Round Progression",
            completed: isAtLeast(lifecycleStage, "results"),
            active: lifecycleStage === "evaluation",
          },
          {
            label: "Round Results",
            completed: hasResult,
            active: false,
          },
        ];

  return <HackathonJourney steps={steps} />;
}

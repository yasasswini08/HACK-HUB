import { HackathonJourney } from "./HackathonJourney";
import { LifecycleStage, SubmissionStatus } from "@/types";

interface StudentProgressJourneyProps {
  lifecycleStage: LifecycleStage;
  hasTeam: boolean;
  hasProblem: boolean;
  hasSubmission: boolean;
  submissionStatus?: SubmissionStatus;
  hasResult: boolean;
}

const STAGE_ORDER: LifecycleStage[] = [
  "draft", "registration_open", "registration_closed", "team_finalization",
  "hackathon_active", "problem_allocation", "evaluation", "results", "completed"
];
const stageIndex = (s: LifecycleStage) => STAGE_ORDER.indexOf(s);
const isAtLeast = (current: LifecycleStage, target: LifecycleStage) => stageIndex(current) >= stageIndex(target);

export function StudentProgressJourney({
  lifecycleStage,
  hasTeam,
  hasProblem,
  hasSubmission,
  submissionStatus,
  hasResult
}: StudentProgressJourneyProps) {
  
  const steps = [
    {
      label: "Registered",
      completed: true,
      active: false
    },
    {
      label: "Hackathon Started",
      completed: isAtLeast(lifecycleStage, "hackathon_active"),
      active: false
    },
    {
      label: "Problem Allocated",
      completed: hasProblem,
      active: false
    },
    {
      label: "Submitted",
      completed: submissionStatus === "submitted",
      active: submissionStatus === "draft"
    },
    {
      label: "Evaluation",
      completed: isAtLeast(lifecycleStage, "results"),
      active: lifecycleStage === "evaluation"
    },
    {
      label: "Results",
      completed: hasResult,
      active: false
    }
  ];

  return <HackathonJourney steps={steps} />;
}

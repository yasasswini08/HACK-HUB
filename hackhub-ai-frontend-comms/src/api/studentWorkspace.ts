import apiClient from "./client";

export interface HackathonResource {
  _id?: string;
  title: string;
  description?: string;
  url: string;
  type?: "documentation" | "dataset" | "starter_repo" | "tutorial" | "template" | "guidelines" | "other";
  addedAt?: string;
}

export interface WorkspaceDeadline {
  currentStage: string;
  stageName: string;
  deadline: string | null;
  timeRemainingText: string;
  isUrgent: boolean;
  isExpired: boolean;
  isResultsPublishingSoon: boolean;
  message: string;
}

export interface WorkspaceNextAction {
  id: string;
  title: string;
  description: string;
  actionText: string;
  actionSection: string;
  priority: "high" | "medium" | "low";
  completed: boolean;
}

export interface ReadinessCheckItem {
  id: string;
  label: string;
  completed: boolean;
  required: boolean;
  hint: string;
}

export interface ReadinessChecklist {
  completedCount: number;
  totalCount: number;
  isReady: boolean;
  items: ReadinessCheckItem[];
}

export interface WorkspaceActivityItem {
  id: string;
  type: string;
  title: string;
  description: string;
  timestamp: string;
  icon: string;
}

export interface WorkspaceLifecycleStage {
  key: string;
  name: string;
  status: "completed" | "current" | "upcoming" | "blocked";
  stateLabel?: string;
  description?: string;
  subLabel?: string;
  evaluationMethod?: string;
  roundNumber?: number;
  blockedReason?: string;
  startDate?: string | null;
  endDate?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  deadline?: string | null;
  resultsPublicationStatus?: string;
  resultsPublicationLabel?: string;
  resultsPublishedAt?: string | null;
  subStages?: Array<{
    key: string;
    label: string;
    stateLabel?: string;
    resultsPublicationStatus?: string;
    status: "completed" | "active" | "upcoming" | "blocked";
    publishedAt?: string | null;
  }>;
  action?: string;
  actionSection?: string;
}

export interface WorkspaceJudge {
  _id: string;
  name: string;
  email?: string;
  expertise?: string[];
  status?: string;
}

export interface WorkspaceAnnouncement {
  _id: string;
  title: string;
  message: string;
  createdAt: string;
  senderName: string;
  priority: "normal" | "urgent" | "critical";
}

export interface StudentWorkspaceData {
  hackathon: {
    _id: string;
    title: string;
    description?: string;
    tagline?: string;
    bannerUrl?: string;
    status: string;
    lifecycleStage: string;
    teamsFormed?: boolean;
    evaluationCriteria?: Array<{ name: string; weight: number; description?: string }>;
    resources?: HackathonResource[];
    minTeamSize?: number;
    maxTeamSize?: number;
    numberOfRounds?: number;
    reviewRoundsCreated?: number;
    registrationDeadline?: string;
    submissionDeadline?: string;
    startDate?: string;
    endDate?: string;
    deliveryMode?: "online" | "offline" | "hybrid";
    hackathonType?: string;
    submissionConfig?: {
      maxTitleLength?: number;
      maxFileSizeMb?: number;
      allowedFileTypes?: ("ppt" | "pptx" | "pdf")[];
      maxSupportingFiles?: number;
      maxSupportingFileSizeMb?: number;
    };
    venue?: string;
    physicalEventDetails?: {
      venueName?: string;
      address?: string;
      city?: string;
      instructions?: string;
    };
  };
  registration: {
    _id: string;
    status: string;
    registeredAt: string;
    roleInTeam?: string;
    attendanceStatus?: string;
  };
  team: {
    _id: string;
    teamName: string;
    teamNumber: number;
    status: string;
    currentQualifiedRound?: number;
    roundStatus?: import("@/types").TeamRoundStatus[];
    isLeader?: boolean;
    isNamePending?: boolean;
    namingStatus?: "pending" | "completed";
    isFinalized?: boolean;
    finalizedAt?: string | null;
    isPaid?: boolean;
    payment?: string | null;
    leader: {
      _id: string;
      name: string;
      email: string;
      college?: string;
      skills?: string[];
      bio?: string;
      preferredDomain?: string;
    } | null;
    members: Array<{
      _id: string;
      name: string;
      email: string;
      college?: string;
      skills?: string[];
      bio?: string;
      preferredDomain?: string;
    }>;
    joinCode?: string;
    inviteCode?: string;
    inviteCodeStatus?: "active" | "revoked" | "expired";
    inviteCodeCreatedAt?: string | Date;
    formationMode?: string;
    submission?: string;
    assignedProblem?: string;
    createdAt?: string;
  } | null;
  problem: {
    _id: string;
    title: string;
    problemId?: string;
    organization?: string;
    description: string;
    requirements?: string[];
    constraints?: string[];
    deliverables?: string[];
    evaluationCriteria?: Array<{ name: string; weight: number; description?: string }>;
    resources?: Array<{ title: string; url: string; type?: string }>;
    faqs?: Array<{ question: string; answer: string }>;
    attachments?: Array<{ title: string; fileUrl: string }>;
  } | null;
  submission: {
    _id: string;
    status: "draft" | "submitted" | "under_review" | "locked" | "eliminated" | "advanced";
    title?: string;
    projectTitle: string;
    description: string;
    githubLink?: string;
    demoLink?: string;
    presentationLink?: string;
    videoLink?: string;
    techStack?: string[];
    version?: number;
    roundNumber?: number;
    round?: string;
    roundSubmissions?: import("@/types").RoundSubmissionItem[];
    presentationFile?: import("@/types").PresentationFileMeta | null;
    supportingDocuments?: import("@/types").SupportingDocumentMeta[];
    externalReferences?: import("@/types").ExternalReferenceItem[];
    referenceId?: string;
    contentHash?: string;
    approvalStatus?: import("@/types").ApprovalWorkflowStatus;
    eliminationReason?: string;
    submittedAt?: string;
    createdAt?: string;
    updatedAt?: string;
  } | null;
  hackathonType?: string;
  numberOfRounds?: number;
  reviewRounds?: import("@/types").ReviewRound[];
  originalityPreCheck: {
    riskLevel?: "low" | "medium" | "high";
    originalityScore?: number;
    repositorySignals?: Array<{ name: string; status: "pass" | "warn" | "fail"; details: string }>;
    findings?: Array<{ type: string; title: string; description: string; severity: "info" | "warning" | "danger" }>;
    completedAt?: string;
  } | null;
  originalityReport: {
    _id: string;
    riskLevel: string;
    originalityScore: number;
    summary?: string;
    flags?: Array<{ type: string; description: string }>;
    provenance?: {
      isFork?: boolean;
      parentRepo?: string;
      repoAgeDays?: number;
      commitCount?: number;
    };
    createdAt: string;
  } | null;
  aiScreening: {
    _id: string;
    status: string;
    technicalScore?: number;
    criteriaBreakdown?: Array<{ criterion: string; score: number; maxScore: number; justification?: string }>;
    strengths?: string[];
    concerns?: string[];
    summary?: string;
    overallAssessment?: string;
    recommendation?: string;
    failedCriterion?: string;
    failureReason?: string;
    howToFix?: string;
    createdAt?: string;
  } | null;
  currentRound?: {
    _id: string;
    roundNumber: number;
    title: string;
    status: string;
  } | null;
  judges: WorkspaceJudge[];
  results: {
    published: boolean;
    winner?: string | null;
    runnerUp?: string | null;
    rank?: number | null;
    finalScore?: number | null;
    feedback?: string[];
    certificates?: Array<{ title: string; issueDate: string; certificateId: string; url?: string }>;
  };
  announcements: WorkspaceAnnouncement[];
  deadline: WorkspaceDeadline;
  nextAction: WorkspaceNextAction;
  readinessChecklist: ReadinessChecklist;
  activityStream: WorkspaceActivityItem[];
  lifecycleStages: WorkspaceLifecycleStage[];
  isLeader?: boolean;
  resolvedLeaderUser?: any;
  submissionAuthorization?: {
    isLeader: boolean;
    isDelegated: boolean;
    leaderId: string;
    leaderName: string;
    delegationStatus: "leader" | "no_access" | "granted" | "revoked";
    permissionScope?: import("@/types").DelegationPermissionScope | null;
    hasSubmitPermission?: boolean;
    canEditDraft: boolean;
    canUploadFiles: boolean;
    canSubmitDirectly: boolean;
    canSubmitRound?: boolean;
    canGrantAccess: boolean;
    canRevokeAccess: boolean;
    canRequestApproval: boolean;
    canApproveRequests: boolean;
    roundNumber?: number;
    effectiveRole: "team_leader" | "delegated_member" | "team_member";
    latestApprovalRequest?: import("@/types").SubmissionApprovalRequestItem | null;
    approvalSummary?: import("./submissions").SubmissionApprovalSummary | null;
  } | null;
  round1Readiness?: {
    completedCount: number;
    totalCount: number;
    percentage: number;
    isReady: boolean;
    items: import("@/types").Round1ReadinessItem[];
  } | null;
}

export interface AssistantResponse {
  answer: string;
  confidence: "high" | "medium" | "low";
  sourceSections: string[];
}

export async function fetchStudentWorkspace(hackathonId: string): Promise<StudentWorkspaceData> {
  const response = await apiClient.get<any>(`/student-workspace/${hackathonId}`);
  const payload = response.data;
  return payload?.workspace || payload?.data || payload;
}

export async function askHackHubAssistant(
  hackathonId: string,
  question: string
): Promise<AssistantResponse> {
  const response = await apiClient.post<AssistantResponse>(
    `/student-workspace/${hackathonId}/assistant`,
    { question }
  );
  return response.data;
}

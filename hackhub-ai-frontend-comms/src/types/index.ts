// =============================================
// HackHub AI — Shared Types
// Mirrors the backend Mongoose schemas 1:1.
// Do NOT add fields that don't exist on the backend.
// =============================================

export type Role = "admin" | "organizer" | "judge" | "student";

export type ExperienceLevel = "beginner" | "intermediate" | "advanced";

export interface User {
  id?: string;
  _id?: string;
  name: string;
  email: string;
  role: Role;
  skills: string[];
  interests: string[];
  preferredDomain: string;
  experienceLevel: ExperienceLevel;
  knownTechnologies?: string[];
  customTechnologies?: string[];
  preferredDomains?: string[];
  customDomains?: string[];
  githubId?: string | null;
  githubUserId?: string | null;
  githubUsername?: string;
  githubProfileUrl?: string;
  githubAvatarUrl?: string;
  githubVerified?: boolean;
  githubVerifiedAt?: string;
  registrationStep?: number;
  registrationCompletedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface GithubChangeRequest {
  _id: string;
  student: string | { _id: string; name: string; email: string; role: Role; githubUsername?: string; githubId?: string };
  currentGithub: {
    id: string;
    username: string;
    profileUrl: string;
    avatarUrl: string;
  };
  proposedGithub: {
    id: string;
    username: string;
    profileUrl: string;
    avatarUrl: string;
    verifiedAt: string;
  };
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  reviewedBy?: string | { _id: string; name: string; email: string } | null;
  reviewedAt?: string | null;
  decisionReason?: string;
  duplicateWarnings?: string[];
  createdAt: string;
  updatedAt: string;
}

export type HackathonStatus = "upcoming" | "open" | "ongoing" | "reviewing" | "completed";
export type RegistrationPortalStatus = "scheduled" | "open" | "closed" | "full";
export type SubmissionPortalStatus = "open" | "closed";
export type LifecycleStage =
  | "draft"
  | "registration_open"
  | "registration_closed"
  | "team_finalization"
  | "problem_allocation"
  | "hackathon_active"
  | "evaluation"
  | "results"
  | "completed";

export interface PaymentConfig {
  upiId: string;
  qrCodeUrl: string;
  instructions: string;
  accountDetails: string;
}

export interface Hackathon {
  _id: string;
  title: string;
  description: string;
  /** @deprecated legacy free-text field, no longer collected at creation */
  problemStatement: string;
  rules: string[];
  minTeamSize: number;
  maxTeamSize: number;
  maxRegistrations: number;
  registrationCount: number;
  registrationStartAt: string | null;
  registrationDeadline: string;
  registrationOverride: "none" | "closed_early";
  submissionDeadline: string | null;
  hackathonStart: string | null;
  hackathonEnd: string | null;
  actualStartedAt?: string | null;
  numberOfRounds: number;
  status: HackathonStatus;
  lifecycleStage: LifecycleStage;
  registrationStatus: RegistrationPortalStatus;
  submissionStatus: SubmissionPortalStatus;
  organizer: { _id: string; name: string; email: string } | string;
  teamsFormed: boolean;
  assignedJudges: ({ _id: string; name: string; email: string } | string)[];
  currentReviewRound: string | null;
  reviewRoundsCreated: number;
  registrationFee: number;
  paymentConfig: PaymentConfig;
  teamFormationModes: ("existing_team" | "individual_ai")[];
  problemAllocationStrategy: AllocationStrategy;
  problemEvaluationStrategy: ProblemEvaluationStrategy;
  problemAllocationStatus: "not_started" | "previewed" | "confirmed";
  hackathonType?: "full_stack" | "frontend" | "model" | "other";
  deliveryMode?: "online" | "offline" | "hybrid";
  evaluationStrategy?: "manual" | "ai_assisted" | "hybrid";
  venue?: string;
  physicalEventDetails?: {
    venueName?: string;
    address?: string;
    city?: string;
    instructions?: string;
  };
  evaluationStats?: {
    assignedTeamsCount: number;
    completedEvaluationsCount: number;
    draftEvaluationsCount: number;
    pendingEvaluationsCount: number;
    progressPercentage: number;
  };
  submissionConfig?: {
    maxTitleLength?: number;
    maxFileSizeMb?: number;
    allowedFileTypes?: ("ppt" | "pptx" | "pdf")[];
    maxSupportingFiles?: number;
    maxSupportingFileSizeMb?: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface ActiveStageTimer {
  stageKey: string;
  badgeLabel: string;
  label: string;
  mode: "countdown" | "status";
  target: string | null;
  statusText: string;
  remainingMs: number;
  isExpired: boolean;
  roundNumber?: number | null;
  roundTitle?: string | null;
  timezone?: string;
  serverTime?: string;
}

export interface HackathonTimer {
  serverTime: string;
  timezone?: string;
  lifecycleStage: LifecycleStage;
  registration: { phase: string; status?: string; label: string | null; target: string | null; remainingMs?: number; isExpired?: boolean };
  hackathon: { phase: string; label: string | null; target: string | null; remainingMs?: number; isExpired?: boolean };
  activeStageTimer?: ActiveStageTimer;
}

export interface LifecycleEvent {
  _id: string;
  hackathon: string;
  actor: { _id: string; name: string; email: string } | string;
  eventType: "stage_transition" | "deadline_extended" | "deadline_reopened" | "note" | "schedule_updated";
  previousStage: string | null;
  newStage: string | null;
  deadlineField: string;
  previousDeadline: string | null;
  newDeadline: string | null;
  reason: string;
  createdAt: string;
}

export type RegistrationStatus =
  | "draft"
  | "pending_payment"
  | "payment_review"
  | "registered"
  | "withdrawn"
  | "rejected";

export type RegistrationStep =
  | "team_choice"
  | "team_details"
  | "members"
  | "skills"
  | "payment"
  | "confirmation"
  | "done";

export type TeamFormationMode = "existing_team" | "individual" | null;

export interface Registration {
  _id: string;
  student: string | Pick<User, "_id" | "name" | "email" | "skills" | "interests" | "preferredDomain" | "experienceLevel">;
  hackathon: string | Pick<Hackathon, "_id" | "title" | "problemStatement" | "status" | "registrationStatus" | "registrationDeadline" | "submissionDeadline">;
  status: RegistrationStatus;
  currentStep: RegistrationStep;
  teamFormationMode: TeamFormationMode;
  skills: string[];
  technologyPreferences: string[];
  domainInterests: string[];
  preferredDomain?: string;
  experienceLevel?: string;
  payment: string | null;
  confirmationEmail: {
    status: "not_sent" | "sent" | "failed";
    sentAt: string | null;
    lastError: string;
    retryCount: number;
  };
  registeredAt: string;
  withdrawnAt: string | null;
  team: string | null;
}

export interface ProblemStatement {
  _id: string;
  code: string;
  title: string;
  summary?: string;
  description: string;
  domain: string;
  category?: string;
  difficulty: "easy" | "medium" | "hard";
  requiredSkills: string[];
  tags?: string[];
  targetAudience?: string;
  motivation?: string;
  objectives?: string[];
  functionalRequirements?: string[];
  constraints: string;
  expectedOutcome: string;
  acceptanceCriteria?: string[];
  evaluationCriteria?: {
    criterion: string;
    weight: number;
    description?: string;
  }[];
  recommendedTechnologies?: string[];
  estimatedScope?: string;
  source?: string;
  isPreset?: boolean;
  presetKey?: string;
  isGlobal?: boolean;
  publicationStatus?: "published" | "draft" | "in_review" | "archived";
  approvalStatus?: "approved" | "pending" | "rejected";
  sourceLibraryProblem?: string | ProblemStatement;
  snapshot?: any;
  createdBy: any;
  status: "active" | "disabled";
  hackathons: string[];
  capacity: number | null;
  createdAt: string;
  updatedAt: string;
}

export type AllocationStrategy = "random" | "skill_based" | "preference_based" | "ai_powered";
export type ProblemEvaluationStrategy = "ai_only" | "judge_only" | "hybrid";
export type AllocationStatus = "preview" | "confirmed" | "superseded";

export interface AllocationEntry {
  _id: string;
  team: string | Pick<Team, "_id" | "teamName" | "teamNumber">;
  problem: string | Pick<ProblemStatement, "_id" | "title" | "code" | "domain" | "difficulty">;
  matchReasons: string[];
  conflict: boolean;
  conflictReason: string;
}

export interface ProblemAllocation {
  _id: string;
  hackathon: string;
  strategy: AllocationStrategy;
  entries: AllocationEntry[];
  status: AllocationStatus;
  generatedBy: string;
  confirmedBy: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ConversationType = "organizer_team" | "organizer_judge" | "judge_team" | "announcement";

export interface Conversation {
  _id: string;
  hackathon: string;
  type: ConversationType;
  participants: Pick<User, "_id" | "name" | "email" | "role">[];
  team: { _id: string; teamName: string; teamNumber: number } | null;
  subject: string;
  lastMessageAt: string;
  lastMessagePreview: string;
  createdBy: string;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  _id: string;
  conversation: string;
  sender: Pick<User, "_id" | "name" | "email" | "role">;
  body: string;
  readBy: string[];
  createdAt: string;
  updatedAt: string;
}

export type NotificationType =
  | "registration_confirmation"
  | "payment_verification"
  | "team_invitation"
  | "team_formed"
  | "problem_allocation"
  | "evaluation_starting_soon"
  | "evaluation_started"
  | "evaluation_completed"
  | "qualification"
  | "rejection"
  | "feedback_available"
  | "organizer_announcement"
  | "message_received"
  | "submission_received"
  | "ai_screening_completed"
  | "originality_screening_completed"
  | "advancement"
  | "elimination"
  | "team_disqualified"
  | "judge_assigned"
  | "judge_review_completed"
  | "results_published"
  | "round_deadline_reminder"
  | "round_started"
  | "round_closed"
  | "round_unlocked"
  | "schedule_updated"
  | "leader_transferred"
  | "team_update"
  | "submission_access_granted"
  | "submission_access_revoked"
  | "submission_approval_requested"
  | "submission_approval_cancelled"
  | "submission_approval_approved"
  | "submission_approval_rejected"
  | "submission_approval_invalidated"
  | "submission_completed"
  | "mentorship_session_scheduled"
  | "mentor_query_submitted"
  | "mentor_query_replied"
  | "mentor_feedback_posted"
  | "results_corrected"
  | "system";

export interface AppNotification {
  _id: string;
  recipient: string;
  hackathon: string | null;
  type: NotificationType;
  title: string;
  body: string;
  actionUrl: string;
  read: boolean;
  readAt: string | null;
  createdAt: string;
}

export type PaymentStatus =
  | "pending"
  | "submitted"
  | "verified"
  | "rejected"
  | "processing"
  | "paid"
  | "failed"
  | "cancelled"
  | "refunded";

export interface Payment {
  _id: string;
  hackathon: string;
  registration: string;
  team: string | null;
  submittedBy: string | Pick<User, "_id" | "name" | "email">;
  amount: number;
  transactionReference: string;
  paymentMethod?: string;
  currency?: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  gatewaySignature?: string;
  status: PaymentStatus;
  submittedAt: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  rejectionReason: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
}

export type TeamStatus = "forming" | "active" | "eliminated" | "winner" | "disqualified";
export type TeamFormationModeBackend = "manual" | "ai";

export interface TeamRoundStatus {
  roundNumber: number;
  status: "pending" | "qualified" | "not_qualified" | "disqualified";
  score?: number;
  feedback?: string;
  decisionReason?: string;
  evaluatedAt?: string | null;
  qualifiedAt?: string | null;
}

export interface Team {
  _id: string;
  hackathon: string;
  teamNumber: number;
  teamName: string;
  description?: string;
  members: Pick<User, "_id" | "name" | "email" | "skills" | "interests" | "preferredDomain" | "experienceLevel">[];
  formedByAI: boolean;
  formationMode: TeamFormationModeBackend;
  createdBy: string | null;
  leader?: Pick<User, "_id" | "name" | "email"> | string | null;
  isLeader?: boolean;
  isNamePending?: boolean;
  namingStatus?: "pending" | "completed";
  assignedProblem: string | null;
  status: TeamStatus;
  currentQualifiedRound?: number;
  roundStatus?: TeamRoundStatus[];
  isFinalized?: boolean;
  finalizedAt?: string | null;
  isPaid?: boolean;
  payment?: string | null;
  inviteCode?: string;
  joinCode?: string;
  inviteCodeStatus?: "active" | "revoked" | "expired";
  inviteCodeCreatedAt?: string;
  membershipHistory?: Array<{
    action: string;
    actor: any;
    affectedMember?: any;
    previousMember?: any;
    timestamp: string;
  }>;
  invitations?: Array<{
    _id?: string;
    recipientEmail: string;
    recipient?: any;
    recipientName?: string;
    status: "pending" | "accepted" | "rejected" | "cancelled" | "expired";
    inviteCode?: string;
    sentAt: string;
    emailStatus?: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export type SubmissionStatus =
  | "draft"
  | "submitted"
  | "screening"
  | "originality_review"
  | "advanced_to_judging"
  | "eliminated"
  | "judge_review"
  | "evaluated"
  | "finalist"
  | "winner"
  | "not_selected";

export interface SubmissionAttachment {
  name: string;
  url: string;
}

export interface PresentationExtractionMeta {
  status: "pending" | "completed" | "partial" | "failed" | "unsupported_ocr";
  pageCount: number;
  charCount: number;
  slideTitles?: string[];
  extractedText?: string;
  extractedPreview?: string;
  notesIncluded?: boolean;
  ocrRequired?: boolean;
  ocrAttempted?: boolean;
  warnings?: string[];
  errors?: string[];
  processedAt?: string | null;
}

export interface PresentationFileMeta {
  fileId: string;
  originalName: string;
  mimeType: string;
  fileType: "ppt" | "pptx" | "pdf" | "";
  sizeBytes: number;
  sha256?: string;
  uploadedBy?: string;
  uploadedAt?: string | null;
  extraction?: PresentationExtractionMeta;
}

export type SupportingDocCategory =
  | "architecture_diagram"
  | "technical_design"
  | "research_document"
  | "supporting_reference"
  | "other";

export interface SupportingDocumentMeta {
  fileId: string;
  originalName: string;
  mimeType: string;
  category: SupportingDocCategory;
  sizeBytes: number;
  sha256?: string;
  uploadedBy?: string;
  uploadedAt?: string;
}

export interface ExternalReferenceItem {
  label: string;
  url: string;
  category?: string;
}

export type ApprovalWorkflowStatus =
  | "draft"
  | "awaiting_approval"
  | "approved"
  | "rejected"
  | "submitted"
  | "revoked"
  | "invalidated";

export type DelegationPermissionStatus = "leader" | "no_access" | "granted" | "revoked";
export type DelegationPermissionScope = "DRAFT_AND_UPLOAD" | "SUBMIT_ROUND" | "TEAM_LEADER";

export interface TeamAccessMember {
  userId: string;
  name: string;
  email: string;
  role: string;
  isLeader: boolean;
  permissionStatus: DelegationPermissionStatus;
  permissionScope?: DelegationPermissionScope | null;
  grantedAt?: string | null;
  grantedBy?: { _id: string; name: string } | null;
  revokedAt?: string | null;
}

export interface SubmissionApprovalRequestItem {
  _id: string;
  hackathon: string;
  team: string;
  submission: string;
  roundNumber: number;
  requestedBy: { _id: string; name: string; email: string } | string;
  requestedByRole: string;
  submissionVersion: number;
  contentHash: string;
  snapshot?: {
    title?: string;
    description?: string;
    presentationFile?: PresentationFileMeta | null;
    supportingDocuments?: SupportingDocumentMeta[];
    externalReferences?: ExternalReferenceItem[];
    githubLink?: string;
    branch?: string;
    commitSha?: string;
    demoLink?: string;
    presentationLink?: string;
    videoLink?: string;
    setupInstructions?: string;
    envDocs?: string;
    techStack?: string[];
  };
  status: ApprovalWorkflowStatus;
  reviewedBy?: { _id: string; name: string; email: string } | string | null;
  reviewedAt?: string | null;
  rejectionReason?: string;
  invalidationReason?: string;
  submittedAt?: string | null;
  referenceId?: string;
  createdAt: string;
}

export interface SubmissionAuditEntry {
  _id: string;
  action: string;
  userId: string;
  userName: string;
  userRoleAtTime: string;
  roundNumber: number;
  submissionVersion: number;
  timestamp: string;
  metadata?: Record<string, any>;
}

export interface Round1ReadinessItem {
  key: string;
  label: string;
  status: "completed" | "pending" | "action_required" | "failed_validation";
  details: string;
  completed: boolean;
}

export interface RoundSubmissionItem {
  round?: string;
  roundNumber: number;
  title: string;
  description: string;
  githubLink?: string;
  demoLink?: string;
  presentationLink?: string;
  videoLink?: string;
  problemStatementText?: string;
  proposedSolution?: string;
  coreInnovation?: string;
  expectedImpact?: string;
  pitchDeckUrl?: string;
  ideaDocumentUrl?: string;
  architectureDocumentUrl?: string;
  implementationApproach?: string;
  techStack?: string[];
  modelDetails?: string;
  attachments?: SubmissionAttachment[];
  presentationFile?: PresentationFileMeta | null;
  supportingDocuments?: SupportingDocumentMeta[];
  externalReferences?: ExternalReferenceItem[];
  referenceId?: string;
  contentHash?: string;
  submissionAttemptCount?: number;
  approvalStatus?: ApprovalWorkflowStatus;
  status: string;
  qualificationStatus?: "pending" | "qualified" | "not_qualified";
  version: number;
  submittedAt?: string | null;
  submittedBy?: string;
}

export interface Submission {
  _id: string;
  hackathon: string;
  team: string;
  submittedBy: string;
  title: string;
  description: string;
  githubLink: string;
  demoLink: string;
  presentationLink: string;
  videoLink: string;
  problemStatementText?: string;
  proposedSolution?: string;
  coreInnovation?: string;
  expectedImpact?: string;
  pitchDeckUrl?: string;
  ideaDocumentUrl?: string;
  architectureDocumentUrl?: string;
  implementationApproach?: string;
  techStack?: string[];
  modelDetails?: string;
  attachments: SubmissionAttachment[];
  presentationFile?: PresentationFileMeta | null;
  supportingDocuments?: SupportingDocumentMeta[];
  externalReferences?: ExternalReferenceItem[];
  referenceId?: string;
  contentHash?: string;
  approvalStatus?: ApprovalWorkflowStatus;
  status: SubmissionStatus;
  eliminationReason?: string;
  organizerDecision?: "pending" | "advance" | "eliminate" | "manual_review";
  round?: string;
  roundNumber?: number;
  roundSubmissions?: RoundSubmissionItem[];
  submittedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type RoundType = "preliminary" | "code" | "demo" | "presentation" | "final";
export type SubmissionType = "github" | "video" | "presentation" | "live" | "document" | "zip" | "text" | "demo";
export type RoundStatus = "upcoming" | "active" | "paused" | "completed" | "cancelled" | "pending";

export interface EvaluationCriterion {
  _id?: string;
  key: string;
  name: string;
  description: string;
  aiPrompt: string;
  category?: string;
  weight?: number;
  evidenceExpected?: string;
  confidence?: number;
  mandatory: boolean;
  maxScore: number;
  passingScore: number;
}

export interface ReviewRound {
  _id: string;
  hackathon: string;
  roundNumber: number;
  reviewOrder: number;
  title: string;
  purpose?: string;
  description?: string;
  evaluatorType?: "judge" | "ai" | "hybrid";
  humanWeightPercent?: number;
  aiWeightPercent?: number;
  roundMode?: "online" | "offline";
  venueDetails?: string;
  roundType: RoundType;
  submissionType: SubmissionType;
  submissionStatus: "open" | "closed";
  isSubmissionOpen?: boolean;
  submissionAvailabilityReason?: string;
  submissionAvailabilityMessage?: string;
  isPublished?: boolean;
  evaluationCriteria: EvaluationCriterion[];
  status: RoundStatus;
  scheduleConfigured?: boolean;
  scheduleState?: string;
  lifecycleState?: string;
  startAt?: string | null;
  endAt?: string | null;
  deadline: string | null;
  durationHours?: number;
  durationMinutes?: number;
  timezone?: string;
  startDate?: string;
  startTime?: string;
  endDate?: string;
  endTime?: string;
  evaluationStartAt?: string | null;
  evaluationStartDate?: string;
  evaluationStartTime?: string;
  evaluationEndAt?: string | null;
  evaluationEndDate?: string;
  evaluationEndTime?: string;
  resultsAnnouncementAt?: string | null;
  resultsAnnouncementDate?: string;
  resultsAnnouncementTime?: string;
  submissionRequirements?: {
    github: boolean;
    demo: boolean;
    video: boolean;
    presentation: boolean;
    description: boolean;
    instructions?: string;
  };
  aiPolicy?: "disabled" | "optional" | "required";
  humanReviewPolicy?: "disabled" | "optional" | "required";
  advancementPolicy?:
    | "ai_recommendation"
    | "manual_selection"
    | "ai_recommendation_organizer_approval"
    | "human_decision";
  finalistCount?: number;
  shortlistQuotaPerJudge?: number;
  validationMode?: "evaluate_all" | "fail_fast";
  resubmissionPolicy?: {
    allowResubmission: boolean;
    maxAttempts: number;
  };
  judgeVisibility?: {
    showAiScreening: boolean;
    showOriginality: boolean;
    showPlagiarism: boolean;
    showAiConfidence: boolean;
    showAiRecommendation: boolean;
  };
  criteriaApproved?: boolean;
  problemStatement?: string;
  problemRequirements?: Array<any>;
  createdBy: string;
  activatedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AIRecommendation = "advance" | "hold" | "eliminate" | "needs_manual_review" | "reject";
export type AIReportStatus = "pending" | "completed" | "failed";
export type EvidenceType = "claimed" | "observed" | "verified" | "not_found" | "conflicting";

export interface CriterionScore {
  _id?: string;
  key: string;
  score: number;
  maxScore: number;
  feedback: string;
  confidence: number;
  evidence?: string[];
  evidenceType?: EvidenceType;
  strengths?: string[];
  concerns?: string[];
  missingRequirements?: string[];
  passed?: boolean;
}

export interface AIReport {
  _id: string;
  hackathon: string;
  reviewRound: string;
  team: string | Pick<Team, "_id" | "teamName" | "teamNumber">;
  submission: string | Submission;
  criterionScores: CriterionScore[];
  totalScore: number;
  overallFeedback: string;
  recommendation: AIRecommendation;
  status: AIReportStatus;
  provider: string;
  modelName: string;
  promptVersion: string;
  generationTimeMs: number;
  retryCount: number;
  overallConfidence?: number;
  validationModeUsed?: "evaluate_all" | "fail_fast";
  failedCriterion?: string;
  failureReason?: string;
  howToFix?: string;
  conflicts?: Array<{
    type: string;
    severity: string;
    description: string;
    recommendation: string;
  }>;
  evaluationTarget?: {
    commitSha?: string;
    repositoryUrl?: string;
    submittedAt?: string;
    sourceArchiveHash?: string;
    environment?: string;
    problemStatementId?: string;
    problemStatementTitle?: string;
  };
  executiveSummary?: {
    projectObjective?: string;
    verifiedCapabilities?: string[];
    majorGaps?: string[];
    unverifiedClaims?: string[];
    overallLimitations?: string[];
  };
  requirementsMatrix?: Array<{
    requirementId: string;
    originalRequirement: string;
    category: string;
    status: "VERIFIED" | "PARTIALLY_VERIFIED" | "UNVERIFIED" | "FAILED" | "NOT_APPLICABLE";
    sourceRefs?: string[];
    verificationMethod: string;
    actualResult: string;
    suggestedScore: number;
    maxScore: number;
    limitations?: string;
  }>;
  buildAndExecution?: {
    overallStatus: string;
    commandsExecuted?: Array<{
      command: string;
      exitCode: number;
      durationMs: number;
      stdoutSnippet: string;
      stderrSnippet: string;
      status: string;
    }>;
    totalTests: number;
    testsPassed: number;
    testsFailed: number;
    testsSkipped: number;
    detectedFramework?: string;
    limitations?: string[];
  };
  algorithmAndModel?: {
    algorithmsInspected?: Array<{
      name: string;
      claimedBehavior: string;
      observedCodePath: string;
      inputsOutputsVerified: boolean;
      isFunctional: boolean;
      limitations: string;
    }>;
    modelsInspected?: Array<{
      name: string;
      artifactFound: boolean;
      artifactPath?: string;
      architectureType: string;
      isMockOrHardcoded: boolean;
      mockEvidence?: string;
      datasetReferenced?: string;
      verifiedAccuracy?: number | null;
      unverifiedClaims?: string[];
    }>;
    independentMetricsSummary?: Record<string, any>;
    limitations?: string[];
  };
  originality?: {
    similarityPercentage: number;
    riskLevel: string;
    matchedFilesCount: number;
    boilerplateDetected: boolean;
  };
  findings?: Array<{
    id: string;
    severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFORMATIONAL";
    title: string;
    description: string;
    supportingEvidence: string;
    impact: string;
    recommendedReview: string;
  }>;
  reproducibility?: {
    targetCommitSha?: string;
    sourceArchiveHash?: string;
    reproducibleSteps?: string[];
  };
  limitations?: string[];
  multiAgentReport?: {
    jobId?: string;
    hackathonId?: string;
    teamId?: string;
    submissionId?: string;
    submissionVersionHash?: string;
    problemUnderstanding?: {
      agent_status: string;
      execution_time_ms: number;
      problem_summary: string;
      target_users: string[];
      required_features: string[];
      requirement_checklist: Array<{
        id: string;
        description: string;
        category: string;
        is_mandatory: boolean;
      }>;
      alignment_findings: Array<{
        requirement_id: string;
        alignment: string;
        evidence: string;
        explanation: string;
        confidence: number;
      }>;
      overall_alignment: string;
      missing_requirements: string[];
      unsupported_claims: string[];
      confidence: number;
      limitations: string[];
      recommendations: string[];
      judge_questions: string[];
    };
    modelCode?: {
      agent_status: string;
      execution_time_ms: number;
      technical_summary: string;
      detected_languages: string[];
      detected_frameworks: string[];
      code_files_count: number;
      static_findings: Array<{
        file_path: string;
        finding_type: string;
        severity: string;
        description: string;
        evidence: string;
      }>;
      verified_features: Array<{
        feature: string;
        status: string;
        evidence: string;
        source_ref: string;
      }>;
      build_results: Array<{
        command: string;
        exit_code: number;
        status: string;
        tests_passed: number;
        tests_failed: number;
      }>;
      overall_build_status: string;
      ml_metrics: Array<{
        model_name: string;
        artifact_found: boolean;
        is_mock: boolean;
        mock_evidence?: string;
      }>;
      security_issues: string[];
      confidence: number;
      limitations: string[];
      recommendations: string[];
    };
    uiPrototype?: {
      agent_status: string;
      execution_time_ms: number;
      ui_summary: string;
      has_frontend: boolean;
      frontend_framework: string;
      demo_url?: string;
      ui_findings: Array<{
        criterion: string;
        status: string;
        description: string;
      }>;
      browser_tests: Array<{
        test_name: string;
        status: string;
        url_tested: string;
        details?: string;
        duration_ms: number;
      }>;
      browser_test_status: string;
      missing_user_flows: string[];
      accessibility_findings: string[];
      confidence: number;
      limitations: string[];
      recommendations: string[];
    };
    originality?: {
      status: string;
      sources_checked: Array<{ type: string; name: string; status: string }>;
      methods_used: string[];
      matches: Array<{
        source_file: string;
        matched_source: string;
        similarity_score: number;
        method: string;
        is_boilerplate: boolean;
        evidence_excerpt: string;
      }>;
      max_similarity_score: number;
      risk_level: string;
      risk_explanation: string;
      git_history_observations: string[];
      limitations: string[];
      judge_questions: string[];
    };
    testRun?: {
      status: string;
      detected_runtime: string;
      commands_executed: Array<{
        command: string;
        exit_code: number;
        status: string;
      }>;
      build_status: string;
      blocked_reasons: string[];
    };
    keyStrengths?: string[];
    criticalWeaknesses?: string[];
    unverifiedClaims?: string[];
    humanReviewAreas?: string[];
    requirementCoveragePct?: number;
    totalScore?: number;
    maxTotalScore?: number;
    percentage?: number;
    recommendation?: string;
    overallConfidence?: number;
    applicableAgents?: string[];
    executionTimeMs?: number;
    timestamp?: string;
    [key: string]: any;
  } | null;
  generatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}


export interface RoundTimerState {
  roundId: string;
  roundNumber: number;
  title: string;
  status: RoundStatus;
  startAt: string | null;
  endAt: string | null;
  remainingSeconds: number;
  remainingFormatted: string;
  isExpired: boolean;
  isPaused: boolean;
}

export interface SubmissionVersion {
  _id: string;
  submission: string;
  version: number;
  title: string;
  description: string;
  githubLink: string;
  demoLink?: string;
  presentationLink?: string;
  videoLink?: string;
  problemStatementText?: string;
  proposedSolution?: string;
  coreInnovation?: string;
  expectedImpact?: string;
  pitchDeckUrl?: string;
  ideaDocumentUrl?: string;
  architectureDocumentUrl?: string;
  implementationApproach?: string;
  techStack?: string[];
  modelDetails?: string;
  presentationFile?: PresentationFileMeta | null;
  supportingDocuments?: SupportingDocumentMeta[];
  externalReferences?: ExternalReferenceItem[];
  referenceId?: string;
  submissionRole?: "leader" | "delegated_member" | "member";
  approvedBy?: { _id: string; name: string; email: string } | string | null;
  commitSha?: string;
  screeningResult?: any;
  originalityResult?: any;
  plagiarismResult?: any;
  status: string;
  archivedAt: string;
}

export interface JudgeAssignmentItem {
  _id: string;
  hackathon: string;
  round: string;
  judge: { _id: string; name: string; email: string } | string;
  team: { _id: string; teamName: string; teamNumber: number } | string;
  submission?: string;
  status: "assigned" | "in_review" | "completed";
  assignedAt: string;
  completedAt?: string;
}

export interface CalibrationItem {
  roundId: string;
  totalAssignedJudges: number;
  totalEvaluations: number;
  flagsCount: number;
  varianceFlags: Array<{
    teamId: string;
    teamName: string;
    scores: Array<{ judgeId: string; judgeName: string; score: number }>;
    meanScore: number;
    stdDev: number;
    flag: string;
  }>;
}

export interface WhyNotFinalistExplanation {
  teamId: string;
  overallScore: number;
  cutoffScore: number;
  scoreGap: number;
  confidence: number;
  primaryReason: string;
  criteriaGaps: Array<{
    criterion: string;
    score: number;
    maxScore: number;
    gap: number;
    evidenceType: string;
    notes: string;
  }>;
  missingRequirements: string[];
  conflictsCount: number;
}

export type JudgmentDecision = "advance" | "hold" | "eliminate" | "disqualify" | "not_advanced";
export type JudgmentConfidence = "high" | "medium" | "low";
export type JudgmentStatus = "draft" | "finalized";

export interface Judgment {
  _id: string;
  hackathon: string;
  reviewRound: string;
  team: string | Pick<Team, "_id" | "teamName" | "teamNumber">;
  submission: string | Submission;
  aiReport: string | AIReport | null;
  aiRecommendationAtDecision: AIRecommendation | null;
  decision: JudgmentDecision;
  notes: string;
  overridden: boolean;
  overrideReason: string;
  decisionConfidence: JudgmentConfidence;
  internalComments: string;
  criterionScores?: { criterionKey: string; criterionName: string; score: number; maxScore: number; feedback?: string }[];
  totalScore?: number | null;
  status: JudgmentStatus;
  decidedBy: string | null;
  finalizedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeaderboardEntry {
  _id: string;
  rank: number | null;
  displayRank: string;
  team: string | Pick<Team, "_id" | "teamName" | "teamNumber">;
  submission: string | null;
  aiReport: string | null;
  judgment: string | null;
  totalScore: number;
  judgeScore?: number;
  aiScore?: number;
  decision: JudgmentDecision;
  disqualificationReason?: string;
  disqualificationRule?: string;
  organizerReason?: string;
  overridden: boolean;
  notes: string;
}

export interface ResultStatistics {
  totalTeams: number;
  advanced: number;
  onHold: number;
  eliminated: number;
  disqualified?: number;
  aiOverrideCount: number;
  avgScore: number;
  highestScore: number;
  lowestScore: number;
  advanceRate: number;
}

export interface RoundCandidate {
  teamId: string;
  teamName: string;
  teamNumber: number;
  members?: Array<{ user: string; role: string; name?: string; email?: string }>;
  teamStatus: string;
  currentQualifiedRound: number;
  hasSubmitted: boolean;
  submission: {
    id?: string;
    title?: string;
    description?: string;
    githubLink?: string;
    demoLink?: string;
    presentationLink?: string;
    submittedAt?: string;
    status?: string;
  } | null;
  judgeEvaluations: Array<{
    id: string;
    judgeId: string;
    judgeName: string;
    totalScore: number;
    criterionScores?: Array<{ criterionId: string; score: number; comment?: string }>;
    remarks?: string;
    status: string;
    submittedAt?: string;
  }>;
  judgment: {
    id: string;
    judgeName: string;
    totalScore: number;
    decision: string;
    decisionConfidence?: string;
    notes?: string;
    overridden?: boolean;
    status: string;
    finalizedAt?: string;
  } | null;
  judgeScore: number | null;
  aiReport: {
    id: string;
    totalScore: number;
    recommendation: string;
    confidence: number;
    criterionScores?: any[];
    originalityRisk?: string;
    strengths?: string[];
    concerns?: string[];
    status?: string;
  } | null;
  aiScore: number | null;
  finalScore: number;
  calculatedRank?: number | null;
  effectiveRank?: number | null;
  effectiveDisplayRank?: string;
  organizerDecision: "advance" | "eliminate" | "disqualify" | "hold" | "pending";
  decisionReason?: string;
  isDisqualified: boolean;
  disqualification: {
    id?: string;
    category: string;
    violatedRule: string;
    explanation: string;
    evidence: string;
    decidedBy: string;
    decidedAt: string;
  } | null;
  publishedRank: number | null;
  publishedDisplayRank: string | null;
}

export interface RoundOverviewData {
  round: {
    _id: string;
    roundNumber: number;
    title: string;
    description?: string;
    status: string;
    submissionStatus?: string;
    isPublished: boolean;
    evaluatorType: string;
    humanWeightPercent: number;
    aiWeightPercent: number;
    completedAt?: string;
  };
  statistics: {
    totalTeams: number;
    submissionsReceived: number;
    pendingJudgeEvaluations: number;
    completedJudgeEvaluations: number;
    completedAiEvaluations: number;
    pendingDecisions: number;
    qualifiedCount: number;
    eliminatedCount: number;
    disqualifiedCount: number;
    avgFinalScore: number;
    avgJudgeScore: number;
    avgAiScore: number;
    highestScore: number;
    lowestScore: number;
  };
  candidates: RoundCandidate[];
  isPublished: boolean;
  publishedAt: string | null;
  publishedVersion: number | null;
  latestResult: RoundResult | null;
}

export interface StudentRoundResultItem {
  roundId: string;
  roundNumber: number;
  title: string;
  description?: string;
  isPublished: boolean;
  publishedAt: string | null;
  decision: string;
  displayStatus: string;
  rank: number | null;
  displayRank: string;
  totalTeams: number;
  finalScore: number | null;
  judgeScore: number | null;
  aiScore: number | null;
  feedback?: string;
  organizerReason?: string;
  hasSubmitted: boolean;
  message?: string;
  disqualification?: {
    category: string;
    violatedRule: string;
    explanation: string;
    evidence: string;
    decidedAt: string;
  } | null;
}

export interface StudentRoundResultsData {
  hackathon: {
    id: string;
    title: string;
    status: string;
  };
  team: {
    id: string;
    teamName: string;
    teamNumber: number;
    status: string;
    currentQualifiedRound: number;
  } | null;
  hasTeam?: boolean;
  rounds: StudentRoundResultItem[];
}

export type ResultDocStatus = "draft" | "published" | "archived";

export interface RoundResult {
  _id: string;
  hackathon: string;
  reviewRound: string | Pick<ReviewRound, "_id" | "title" | "roundNumber">;
  version: number;
  isLatest: boolean;
  status: ResultDocStatus;
  leaderboard: LeaderboardEntry[];
  statistics: ResultStatistics;
  publishedBy: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// =============================================
// Hackathon Type — frontend-only configuration
// =============================================
// NOTE: hackathonType is NOT a backend field.
// It pre-configures numberOfRounds during creation
// and drives the recommended judging structure display.
export type HackathonType = "full_stack" | "frontend" | "model";

export type RoundEvaluationMethod = "judge" | "ai";

export interface HackathonRoundConfig {
  roundNumber: number;
  title: string;
  evaluationMethod: RoundEvaluationMethod;
  submissionLabel: string;
  description: string;
}

export const HACKATHON_TYPE_CONFIGS: Record<
  HackathonType,
  { label: string; description: string; rounds: HackathonRoundConfig[] }
> = {
  full_stack: {
    label: "Full-stack Development",
    description: "Complete application development spanning idea submission, project development, and deployment & technical presentation.",
    rounds: [
      {
        roundNumber: 1,
        title: "Idea Submission",
        evaluationMethod: "ai",
        submissionLabel: "Approach document / presentation slides",
        description: "Problem statement understanding, target user persona, solution architecture, feasibility roadmap, and expected impact.",
      },
      {
        roundNumber: 2,
        title: "Project Development",
        evaluationMethod: "ai",
        submissionLabel: "GitHub repository URL",
        description: "Inspection of codebase, architecture, backend endpoints, APIs, tests, and progress against requirements.",
      },
      {
        roundNumber: 3,
        title: "Deployment & Technical Presentation",
        evaluationMethod: "ai",
        submissionLabel: "Live demo URL / video walkthrough",
        description: "End-to-end integration, frontend-backend connectivity, persistence, error handling, and demonstration polish.",
      },
    ],
  },
  frontend: {
    label: "Frontend Development",
    description: "Frontend-focused hackathon emphasizing idea definition and comprehensive interactive prototype evaluation.",
    rounds: [
      {
        roundNumber: 1,
        title: "Idea Submission",
        evaluationMethod: "ai",
        submissionLabel: "Approach document / presentation slides",
        description: "Problem statement understanding, user journey mapping, design concept, and component architecture roadmap.",
      },
      {
        roundNumber: 2,
        title: "Prototype Evaluation",
        evaluationMethod: "ai",
        submissionLabel: "Live prototype URL / video walkthrough / code",
        description: "Dedicated prototype evaluation: user journeys, navigation flow, visual hierarchy, usability, accessibility, responsive breakpoints, and verified functional behavior.",
      },
    ],
  },
  model: {
    label: "Model Development",
    description: "AI/ML model hackathon combining problem formulation and complete model development & empirical validation.",
    rounds: [
      {
        roundNumber: 1,
        title: "Idea Submission",
        evaluationMethod: "ai",
        submissionLabel: "Approach document / presentation slides",
        description: "Problem formulation as ML/AI task, dataset strategy, ML architecture choice, and evaluation metrics roadmap.",
      },
      {
        roundNumber: 2,
        title: "Model Development & Validation",
        evaluationMethod: "ai",
        submissionLabel: "Source code repository & training/validation logs",
        description: "Combined model development and empirical validation: dataset suitability, preprocessing, architecture, training logs, validation strategy, metric validity, and leakage avoidance.",
      },
    ],
  },
};

// =============================================
// API envelope types
// =============================================
export interface ApiSuccess<T> {
  success: true;
  message?: string;
  [key: string]: unknown;
}

export interface ApiError {
  success: false;
  message: string;
  stack?: string;
}

// =============================================
// Code Execution Agent Types
// =============================================
export type ExecutionStatus =
  | "QUEUED"
  | "PREPARING"
  | "CLONING_SOURCE"
  | "VALIDATING_SOURCE"
  | "DETECTING_RUNTIME"
  | "INSTALLING_DEPENDENCIES"
  | "BUILDING"
  | "RUNNING_TESTS"
  | "STARTING_APPLICATION"
  | "CAPTURING_EVIDENCE"
  | "ANALYZING_RESULTS"
  | "COMPLETED"
  | "PARTIAL_SUCCESS"
  | "FAILED"
  | "TIMED_OUT"
  | "CANCELLED"
  | "UNSUPPORTED";

export interface ExecutionLogEntry {
  timestamp: string;
  stage: string;
  level: "info" | "warn" | "error" | "debug";
  message: string;
}

export interface DetectedRuntime {
  language: string;
  framework: string;
  packageManager: string;
  runtimeVersion: string;
  buildSystem?: string;
  testFramework?: string;
  entryPoint?: string;
  runtimeAdapter?: string;
}

export interface BuildResult {
  status: "passed" | "failed" | "skipped" | "skipped_install_failed" | "unsupported" | "not_applicable" | "pending";
  command?: string;
  durationMs?: number;
  exitCode?: number | null;
  outputSummary?: string;
  errors?: string[];
  warnings?: string[];
}

export interface TestResult {
  status: "passed" | "failed" | "no_tests_found" | "unsupported" | "skipped" | "skipped_build_failed" | "pending";
  framework?: string;
  command?: string;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  durationMs?: number;
  exitCode?: number | null;
  failures?: Array<{ name: string; message: string; location?: string }>;
}

export interface RuntimeResult {
  status: "healthy" | "degraded" | "started" | "failed" | "timeout" | "skipped" | "skipped_build_failed" | "sandbox_restricted" | "unverified_sandbox" | "unsupported" | "not_applicable" | "pending";
  port?: number | null;
  backendPort?: number | null;
  startupDurationMs?: number;
  healthCheckStatus: "passed" | "partial" | "failed" | "skipped" | "sandbox_blocked" | "unverified_sandbox" | "not_applicable" | "pending";
  reachabilityUrl?: string;
  previewAvailable?: boolean;
  previewExpiresAt?: string | null;
  previewRouting?: {
    primaryPort?: number | null;
    backendPort?: number | null;
    apiPrefixes?: string[];
    websocketSupported?: boolean;
    websocketLimitation?: string;
  } | null;
  exitCode?: number | null;
  errors?: string[];
  consoleErrors?: string[];
}

export interface ExecutionScreenshot {
  id: string;
  name: string;
  url: string;
  dataBase64?: string;
  caption?: string;
  capturedAt: string;
}

export interface ExecutionArtifact {
  id: string;
  name: string;
  type: string;
  size: number;
  url: string;
  checksum?: string;
  capturedAt: string;
}

export interface ExecutionEvidence {
  screenshots: ExecutionScreenshot[];
  artifacts: ExecutionArtifact[];
  limitations: string[];
  integrity?: {
    sourceFingerprint: string;
    verifiedAt: string;
  };
}

export interface ExecutionCriterionSuggestion {
  criterionName: string;
  suggestedScore: number;
  maxScore: number;
  reasoning: string;
  confidence: "high" | "medium" | "low" | string;
  evidenceReferences?: string[];
  limitations?: string;
}

export interface ExecutionAIAnalysis {
  status: "pending" | "completed" | "failed" | "skipped";
  summary: string;
  alignmentScore?: number | null;
  confidence: "high" | "medium" | "low" | "pending";
  criterionSuggestions: ExecutionCriterionSuggestion[];
  observedStrengths: string[];
  observedRisks: string[];
  limitationsAndMissingEvidence: string[];
  error?: string;
  analyzedAt?: string;
}

export interface ExecutionJob {
  _id?: string;
  jobId: string;
  hackathon: string | Hackathon;
  round: string | ReviewRound;
  roundNumber: number;
  submission: string | Submission;
  team: string | Team;
  judge: string | User;
  sourceType: "github" | "zip" | "artifact";
  sourceUrl: string;
  sourceBranch?: string;
  targetCommitSha?: string;
  sourceRevision?: string;
  errorCode?: string;
  retryable?: boolean;
  selectedWorkerPool?: string;
  projectProfile?: {
    projectType?: string;
    languages?: string[];
    frameworks?: string[];
    buildSystems?: string[];
    systemLibraries?: string[];
    databases?: string[];
    backgroundWorkers?: string[];
    requiresGPU?: boolean;
    gpuReasons?: string[];
    mlExecutionMode?: string;
    recommendedWorkerPool?: string;
  } | null;
  routingDecision?: {
    selectedPool?: string;
    reason?: string;
    matchedCapabilities?: string[];
    missingCapabilities?: string[];
    suggestedPool?: string;
  } | null;
  executionEvents?: Array<{
    eventType: string;
    timestamp: string;
    selectedPool?: string;
    stage?: string;
    durationMs?: number;
    errorCode?: string;
    detail?: string;
  }>;
  structuredError?: {
    code?: string;
    diagnosticCode?: string;
    legacyErrorCode?: string;
    stage?: string;
    retryable?: boolean;
    explanation?: string;
    likelyCause?: string;
    recommendedNextAction?: string;
    recentLogs?: string[];
  } | null;
  resourcePlan?: {
    feasible?: boolean;
    errorCode?: string;
    profile?: string;
    reason?: string;
    estimates?: Record<string, any>;
    limits?: Record<string, any>;
    recommendations?: string[];
  } | null;
  installResult?: {
    status?: string;
    command?: string;
    packageManager?: string;
    detectedManifest?: string;
    cacheHit?: boolean;
    failureClassification?: string;
    outputSummary?: string;
    environmentLimitation?: string;
    errors?: string[];
  } | null;
  previewSession?: {
    active?: boolean;
    expiresAt?: string | null;
    issuedAt?: string | null;
    stoppedAt?: string | null;
  } | null;
  status: ExecutionStatus;
  progressStage: string;
  progressPercent: number;
  detectedRuntime: DetectedRuntime;
  buildResult: BuildResult;
  testResult: TestResult;
  runtimeResult: RuntimeResult;
  evidence: ExecutionEvidence;
  aiAnalysis: ExecutionAIAnalysis;
  logs: ExecutionLogEntry[];
  logCount?: number;
  failureReason?: string;
  attemptNumber: number;
  previousJob?: string | null;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  cancellationRequested?: boolean;
  createdAt: string;
  updatedAt: string;
}

// =============================================
// Round 1 AI Evaluation Center, Datasets,
// Mentorship & Qualification Preview Types
// =============================================

export interface Round1RubricCriterionInput {
  key: string;
  criterion: string;
  description: string;
  scoringGuidance?: string;
  weight: number;
  maxScore?: number;
  passingScore?: number;
  mandatory?: boolean;
}

export interface EvaluationCenterOverviewMetrics {
  totalRegisteredTeams: number;
  totalSubmissions: number;
  pendingDocumentProcessing: number;
  completedEvaluations: number;
  pendingEvaluations: number;
  failedEvaluations: number;
  openExceptions: number;
  averageScore: number | null;
  averageConfidence: number | null;
}

export interface EvaluationCenterRow {
  teamId: string;
  teamName: string;
  teamNumber: number;
  submissionId: string | null;
  projectTitle: string;
  hasSubmitted: boolean;
  presentationFileName: string | null;
  presentationFormat: string | null;
  documentStatus: string;
  domain: string;
  aiReportId: string | null;
  evaluationStatus: string;
  overallScore: number | null;
  confidence: number | null;
  confidenceBreakdown?: {
    extractionQuality?: number;
    evidenceCoverage?: number;
    agentAgreement?: number;
    informationCompleteness?: number;
    outputValidation?: number;
    finalConfidence?: number;
  } | null;
  agentDisagreementScore?: number | null;
  recommendation: string | null;
  exceptionFlags: string[];
  criterionScores: Array<{
    key: string;
    score: number;
    maxScore: number;
    feedback?: string;
    confidence?: number;
    evidence?: Array<{ slideNumber?: number; excerpt?: string; verified?: boolean } | string>;
    strengths?: string[];
    concerns?: string[];
    missingRequirements?: string[];
  }>;
  strengths: string[];
  weaknesses: string[];
  missingInformation: string[];
  improvementSuggestions: string[];
  agentOutputs: Array<{
    agentName: string;
    focusArea: string;
    scoreOutOf10: number;
    reason: string;
    rawConfidence?: number;
  }>;
  modelVersion: string | null;
  rubricVersion: string;
  generatedAt: string | null;
}

export interface EvaluationExceptionItem {
  _id: string;
  hackathon: string;
  reviewRound: string;
  team: { _id: string; teamName: string; teamNumber?: number } | string;
  submission: { _id: string; title?: string } | string;
  aiReport?: { _id: string; totalScore?: number; overallConfidence?: number; status?: string } | null;
  exceptionType: string;
  severity: "low" | "medium" | "high" | "critical";
  reason: string;
  status: "open" | "retrying" | "resolved" | "waived";
  resolutionNote?: string;
  resolvedAt?: string;
  processingHistory: Array<{
    event: string;
    details?: string;
    timestamp: string;
  }>;
  createdAt: string;
}

export interface BenchmarkSampleItem {
  _id: string;
  hackathon: string | null;
  title: string;
  domain: string;
  sampleSource: "real_expert_reviewed" | "synthetic_edge_case";
  syntheticScenario?: string;
  datasetSplit: "train" | "validation" | "blind_test";
  datasetVersion: string;
  extractedContent: string;
  slides?: Array<{ slideNumber: number; text: string }>;
  referenceOverallScore: number;
  expertFeedback?: string;
  knownLimitations?: string[];
  approvalStatus: "pending" | "approved" | "rejected";
  rejectionReason?: string;
  createdAt: string;
}

export interface BenchmarkRunMetrics {
  meanAbsoluteError: number | null;
  criterionWiseMAE: Record<string, number>;
  agreementWithinToleranceRate: number | null;
  spearmanRankCorrelation: number | null;
  falseQualificationRate: number | null;
  falseRejectionRate: number | null;
  evidenceValidityRate: number | null;
  extractionSuccessRate: number | null;
  confidenceCalibrationError: number | null;
  domainBreakdown?: Record<string, { sampleCount: number; meanAbsoluteError: number }>;
}

export interface ModelVersionItem {
  _id: string;
  modelVersion: string;
  providerModel: string;
  promptVersion: string;
  rubricVersion: string;
  datasetVersion: string;
  notes?: string;
  deploymentStatus: "draft" | "validated" | "deployed" | "rolled_back" | "archived";
  deployedAt?: string | null;
  previousDeployedVersionId?: string | null;
  acceptanceThresholds: {
    maxMeanAbsoluteError: number;
    minRankCorrelation: number;
    maxFalseQualificationRate: number;
    maxFalseRejectionRate: number;
    minEvidenceValidityRate: number;
  };
  latestBenchmarkRun?: {
    _id: string;
    sampleCount: number;
    metrics: BenchmarkRunMetrics;
    passedThresholds: boolean;
    thresholdFailures: string[];
    baselineComparison?: {
      baselineMae: number | null;
      maeDelta: number | null;
      improvedOverBaseline: boolean | null;
    };
    createdAt: string;
  } | null;
  createdAt: string;
}

export interface MentorshipSessionItem {
  _id: string;
  hackathon: string;
  sessionType: "one_to_one" | "group";
  teams: Array<{ _id: string; teamName: string; teamNumber?: number }>;
  mentor?: { _id: string; name: string; email?: string } | string;
  title: string;
  agenda?: string;
  scheduledAt: string;
  durationMinutes: number;
  meetingLink?: string;
  location?: string;
  status: "scheduled" | "completed" | "cancelled";
  summaryNotes?: string;
}

export interface MentorQueryItem {
  _id: string;
  team: { _id: string; teamName: string; teamNumber?: number } | string;
  mentor?: { _id: string; name: string; email?: string } | string;
  askedBy?: { _id: string; name: string; email?: string } | string;
  subject: string;
  question: string;
  response?: string;
  respondedAt?: string | null;
  status: "open" | "answered" | "resolved";
  createdAt: string;
}

export interface MentorFeedbackItem {
  _id: string;
  team: { _id: string; teamName: string; teamNumber?: number } | string;
  mentor?: { _id: string; name: string; email?: string } | string;
  strengthsObserved: string[];
  technicalSuggestions: string[];
  improvementRecommendations: string[];
  architectureSuggestions?: string;
  technologyRecommendations: string[];
  followUpActions: Array<{
    _id: string;
    actionText: string;
    addressed: boolean;
    teamNote?: string;
    updatedAt?: string | null;
  }>;
  overallGuidanceNote?: string;
  createdAt: string;
}

export interface QualificationRuleConfig {
  _id?: string;
  hackathon: string;
  reviewRound: string;
  method: "top_n" | "top_percentage" | "minimum_score" | "hybrid";
  topN: number;
  topPercentage: number;
  percentageRounding: "ceil" | "floor" | "round";
  minScore: number;
  maxQualificationSlots?: number | null;
  wildcardSlots: number;
  tieBreakingPolicy: "organizer_review" | "higher_key_criterion" | "higher_confidence" | "include_all_tied";
  keyCriterionKey?: string;
  pendingHandling: "exclude_from_cutoff" | "block_publish" | "mark_not_qualified";
  eligibilityRules: {
    requireVerifiedPayment: boolean;
    requireFinalizedTeam: boolean;
    requireMandatoryCriteriaPass: boolean;
    excludeDisqualified: boolean;
  };
  autoPublish: boolean;
  policyVersion: number;
}

export interface QualificationPreviewEntry {
  rank: number | null;
  team: string;
  teamName: string;
  teamNumber: number;
  projectTitle: string;
  overallScore: number | null;
  confidence: number | null;
  evaluationStatus: "completed" | "pending" | "failed";
  qualificationStatus: "qualified" | "not_qualified" | "pending_evaluation" | "failed_evaluation" | "disqualified";
  isWildcard: boolean;
  isTied: boolean;
  tieGroupScore: number | null;
  exceptionStatus: string;
  reasonCategory: string;
  selectionReason: string;
  nonSelectionReason: string;
  evidenceCitations: Array<{ criterion?: string; slideNumber?: number; excerpt?: string }>;
  strengths: string[];
  weaknesses: string[];
  improvementSuggestions: string[];
}

export interface QualificationPreviewSnapshot {
  _id: string;
  hackathon: string;
  reviewRound: string;
  policyVersion: number;
  statistics: {
    totalEvaluatedTeams: number;
    qualifiedTeams: number;
    notQualifiedTeams: number;
    tieCases: number;
    pendingEvaluations: number;
    wildcardSelections: number;
    failedEvaluations: number;
    totalTeamsInRound: number;
  };
  wildcardTeamIds: string[];
  tieGroups: Array<{
    score: number;
    remainingSlots: number;
    candidates: Array<{ teamId: string; teamName: string; confidence?: number }>;
    resolvedTeamIds: string[];
    requiresOrganizerReview: boolean;
  }>;
  entries: QualificationPreviewEntry[];
  isStale: boolean;
  staleReason?: string;
  reviewStatus: "pending_review" | "published" | "superseded";
  createdAt: string;
}

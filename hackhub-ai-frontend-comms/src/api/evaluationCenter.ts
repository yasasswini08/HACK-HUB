import apiClient from "./client";

export interface Round1RubricCriterionInput {
  key: string;
  criterion: string;
  name?: string;
  description?: string;
  scoringGuidance?: string;
  weight: number;
  maxScore?: number;
  mandatory?: boolean;
  passingScore?: number;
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

export interface AssignedProblemSummary {
  _id: string;
  code?: string;
  title: string;
  summary?: string;
  description?: string;
  domain?: string;
  difficulty?: string;
  objectives?: string[];
  functionalRequirements?: string[];
  constraints?: string;
  expectedOutcome?: string;
}

export interface QualityDimensionCheck {
  status: string;
  score?: number;
  detail: string;
}

export interface SevenRequirementItem {
  key: string;
  label: string;
  presenceStatus: "Found" | "Partially Found" | "Missing" | string;
  completeness: "complete" | "partial" | "insufficient" | "missing" | string;
  completenessScore: number;
  extractedExplanation: string;
  slideReferences: number[];
  missingInformation: string[];
  initialObservations: string;
  qualityChecks: {
    existence: QualityDimensionCheck;
    completeness: QualityDimensionCheck;
    correctness: QualityDimensionCheck;
    relevance: QualityDimensionCheck;
    consistency: QualityDimensionCheck;
    evidence: QualityDimensionCheck;
  };
  issueFlags: string[];
  specificFindings: string[];
  overallQualityScore: number;
}

export interface PresentationCompletenessSummary {
  foundCount: number;
  partiallyFoundCount: number;
  missingCount: number;
  notAssessedCount?: number;
  completenessPercentage: number;
  requirements: Array<{
    key: string;
    label: string;
    presenceStatus: string;
    completeness: string;
    completenessScore: number;
    slideReferences: number[];
    extractedExplanation: string;
    missingInformation: string[];
    initialObservations: string;
  }>;
}

export interface RequirementCoverageItem {
  requirementId: string;
  description: string;
  category: string;
  mandatory: boolean;
  priority?: string;
  expectedEvidence?: string;
  status: string;
  evidenceSlides: number[];
  explanation: string;
  missingEvidence?: string[];
}

export interface ProblemAlignmentSummary {
  hasAssignedProblem: boolean;
  assignedProblemTitle: string;
  assignedProblemCode?: string;
  assignedProblemDomain?: string;
  overallRelevance: string;
  relevanceCategory?: string;
  documentGenre?: string;
  isProposingConcreteSolution?: boolean;
  topicSimilarity?: number;
  solutionRelevance?: number;
  requirementSatisfaction?: number;
  relevanceScore: number;
  unrelatedProposalDetected: boolean;
  misunderstoodProblemDetected: boolean;
  addressedRequirements: string[];
  missedRequirements: string[];
  requirementCoverage?: RequirementCoverageItem[];
  misalignedSections: string[];
  unrelatedSections: string[];
  alignmentStrengths: string[];
  alignmentGaps: string[];
  supportingEvidence: string[];
  llmAlignmentNote?: string;
}

export interface CrossRequirementConsistencySummary {
  overallConsistency: string;
  contradictionCount: number;
  pairChecks: Array<{
    pair: string;
    label: string;
    status: string;
    detail: string;
  }>;
  contradictions: Array<{
    pair: string;
    severity: string;
    slideA: number;
    slideB: number;
    explanation: string;
    affectedRequirements?: string[];
  }>;
  unsupportedClaims?: string[];
}

export interface TechnicalFeasibilitySummary {
  verdict: string;
  feasibilityScore: number;
  architectureClarity: string;
  technologyCompatibility: string;
  detectedTechnologies: string[];
  securityPrivacyConsidered: boolean;
  scalabilityConsidered: boolean;
  majorRisks: string[];
}

export interface EvaluationCenterRow {
  teamId: string;
  teamName: string;
  teamNumber?: number;
  submissionId: string | null;
  projectTitle: string;
  hasSubmitted: boolean;
  submittedAt?: string | null;
  assignedProblem?: AssignedProblemSummary | null;
  missingAssignedProblem?: boolean;
  fileId?: string | null;
  presentationFileName: string | null;
  presentationFormat: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  documentVersion?: number | null;
  uploadedAt?: string | null;
  documentStatus: string;
  ocrRequired?: boolean;
  nativeExtractionCompleted?: boolean;
  ocrActivated?: boolean;
  ocrStatus?: string;
  ocrProvider?: string | null;
  ocrModel?: string | null;
  pagesRequiringOcr?: number[];
  pagesProcessedWithOcr?: number[];
  pagesFailedOcr?: number[];
  ocrTokenUsage?: {
    promptTokens?: number;
    candidatesTokens?: number;
    totalTokens?: number;
    estimatedCostUsd?: number;
    processingDurationMs?: number;
  } | null;
  extractionWarnings?: string[];
  extractionErrors?: string[];
  extractionAttemptId?: string;
  extractionDurationMs?: number;
  extractionSlideCount?: number;
  extractedPagesCount?: number;
  documentIntelligence?: {
    documentId?: string;
    extractionAttemptId?: string;
    documentStatus?: string;
    extractionStatus?: string;
    nativeExtractionCompleted?: boolean;
    ocrActivated?: boolean;
    ocrStatus?: string;
    ocrProvider?: string;
    ocrModel?: string;
    pagesRequiringOcr?: number[];
    pagesProcessedWithOcr?: number[];
    pagesFailedOcr?: number[];
    totalPages?: number;
    extractedPages?: number[];
    failedPages?: number[];
    missingSections?: string[];
    processingDurationMs?: number;
    ocrTokenUsage?: {
      promptTokens?: number;
      candidatesTokens?: number;
      totalTokens?: number;
      estimatedCostUsd?: number;
      processingDurationMs?: number;
    } | null;
    processingWarnings?: string[];
    processingErrors?: string[];
    slides?: Array<{
      slideNumber: number;
      title?: string;
      extractionMethod?: string;
      ocrRequired?: boolean;
      ocrUsed?: boolean;
      ocrConfidence?: number | null;
      ocrStatus?: string;
      diagramDescriptions?: string[];
      warnings?: string[];
    }>;
  } | null;
  domain: string;
  aiReportId: string | null;
  evaluationStatus: string;
  failedCriterion?: string | null;
  failureCode?: string | null;
  recoverable?: boolean | null;
  archiveStats?: {
    entryCount?: number;
    compressedBytes?: number;
    uncompressedBytes?: number;
    maxEntriesConfigured?: number;
  } | null;
  overallScore: number | null;
  confidence: number | null;
  githubLink?: string;
  branch?: string;
  commitSha?: string;
  demoLink?: string;
  executionJobId?: string | null;
  executionStatus?: string | null;
  buildStatus?: string | null;
  testStatus?: string | null;
  runtimeStatus?: string | null;
  evaluationCompleteness?: string;
  scoredMax?: number | null;
  unverifiedMax?: number;
  verifiedCoveragePct?: number;
  round2Report?: Record<string, any> | null;
  executionSummary?: Record<string, any> | null;
  repoIntelligence?: Record<string, any> | null;
  claimedVsImplementedMatrix?: Array<Record<string, any>>;
  mentorFeedbackUsed?: Record<string, any> | null;
  mentorObservationsCount?: number;
  sourceAttributionSummary?: Record<string, number> | null;
  repositoryMetadata?: Record<string, any> | null;
  confidenceBreakdown: {
    extractionQuality?: number;
    evidenceCoverage?: number;
    agentAgreement?: number;
    informationCompleteness?: number;
    outputValidation?: number;
    finalConfidence?: number;
  } | null;
  agentDisagreementScore: number | null;
  recommendation: string | null;
  recommendationReason?: string;
  overallFeedback?: string;
  failureReason?: string | null;
  howToFix?: string | null;
  conflicts?: string[];
  exceptionFlags: string[];
  criterionScores: Array<{
    key: string;
    criterionName?: string;
    score: number | null;
    maxScore: number;
    weight?: number;
    verified?: boolean;
    evaluationBasis?: string;
    evidenceSource?: string;
    feedback?: string;
    confidence?: number | null;
    evidence?: Array<{ slideNumber?: number; excerpt?: string; verified?: boolean; relevanceClassification?: string } | string>;
    evidenceReferences?: string[];
    limitations?: string[];
    strengths?: string[];
    concerns?: string[];
    missingRequirements?: string[];
    deductionReasons?: string[];
    relevanceClassification?: string;
  }>;
  strengths: string[];
  weaknesses: string[];
  missingInformation: string[];
  technicalConcerns?: string[];
  improvementSuggestions: string[];
  problemUnderstanding?: {
    hasAssignedProblem?: boolean;
    title?: string;
    coreProblem?: string;
    targetUsers?: string;
    technicalConstraints?: string;
    expectedDeliverables?: string;
    structuredRequirements?: Array<{
      requirementId: string;
      description: string;
      category: string;
      priority: string;
      mandatory: boolean;
      expectedEvidence: string;
    }>;
  } | null;
  evidenceBreakdown?: {
    demonstrated?: string[];
    mentionedWithoutExplanation?: string[];
    missing?: string[];
    unrelated?: string[];
    unverified?: string[];
  } | null;
  sevenRequirements?: Record<string, SevenRequirementItem> | null;
  presentationCompleteness?: PresentationCompletenessSummary | null;
  contentQualityReport?: {
    requirements?: Array<{
      key: string;
      label: string;
      qualityChecks: SevenRequirementItem["qualityChecks"];
      issueFlags: string[];
      overallQualityScore: number;
      specificFindings: string[];
      slideReferences: number[];
    }>;
  } | null;
  problemAlignment?: ProblemAlignmentSummary | null;
  crossRequirementConsistency?: CrossRequirementConsistencySummary | null;
  technicalFeasibility?: TechnicalFeasibilitySummary | null;
  agentOutputs: Array<{
    agentName: string;
    focusArea?: string;
    scoreOutOf10: number | null;
    reason: string;
    status?: string;
    strengths?: string[];
    weaknesses?: string[];
    missingInfo?: string[];
    suggestions?: string[];
    evidence?: Array<{ slideNumber?: number; excerpt?: string; verified?: boolean }>;
    rawConfidence?: number | null;
  }>;
  evidenceValidation?: {
    agentName?: string;
    status?: string;
    totalCitationsChecked?: number;
    verifiedCitations?: number;
    evidenceCoverage?: number;
    unsupportedClaims?: string[];
    antiHallucinationPassed?: boolean | null;
  } | null;
  modelVersion: string | null;
  rubricVersion: string;
  generatedAt: string | null;
}

export interface EvaluationExceptionItem {
  _id: string;
  hackathon: string;
  reviewRound: string;
  team: { _id: string; teamName: string; teamNumber?: number } | string;
  submission?: { _id: string; title?: string; presentationFile?: { originalName?: string } } | string;
  aiReport?: {
    _id: string;
    totalScore?: number;
    overallConfidence?: number;
    agentDisagreementScore?: number;
    status?: string;
    exceptionFlags?: string[];
  } | null;
  exceptionType: string;
  severity: "low" | "medium" | "high" | "critical" | string;
  reason: string;
  status: "open" | "retrying" | "resolved" | "waived" | string;
  resolutionNotes?: string;
  processingHistory?: Array<{ event: string; details?: string; timestamp?: string }>;
  createdAt?: string;
}

export interface BenchmarkSampleItem {
  _id: string;
  title: string;
  domain: string;
  sampleSource: "real_expert_reviewed" | "synthetic_edge_case" | string;
  datasetSplit: "train" | "validation" | "blind_test" | string;
  approvalStatus: "pending" | "approved" | "rejected" | string;
  referenceOverallScore: number;
  extractedContent?: string;
  rejectionReason?: string;
}

export interface ModelVersionItem {
  _id: string;
  modelVersion: string;
  rubricVersion?: string;
  promptVersion?: string;
  deploymentStatus: "draft" | "validated" | "deployed" | "rolled_back" | "archived" | string;
  benchmarkPassed?: boolean;
  previousDeployedVersionId?: string | null;
  latestBenchmarkRun?: any;
  metricsSummary?: Record<string, unknown>;
}

export const evaluationCenterApi = {
  getRubricTemplates: () =>
    apiClient
      .get<{ success: boolean; domains: string[]; templates: Record<string, Round1RubricCriterionInput[]> }>(
        `/evaluation-center/rubric-templates`
      )
      .then((r) => r.data),

  configureRound1Rubric: (
    hackathonId: string,
    roundId: string,
    payload: {
      evaluationDomain?: string;
      evaluationCriteria?: Round1RubricCriterionInput[];
      scoringScale?: { min: number; max: number } | number;
      roundVisibility?: "public" | "participants_only" | "organizers_only" | string;
      mentorshipEnabled?: boolean;
      exceptionRules?: Record<string, unknown>;
    }
  ) =>
    apiClient
      .put<{ success: boolean; message: string; round: unknown }>(
        `/evaluation-center/${hackathonId}/rounds/${roundId}/rubric`,
        payload
      )
      .then((r) => r.data),

  getOverview: (
    hackathonId: string,
    params?: { roundId?: string; status?: string; domain?: string; onlyExceptions?: boolean; search?: string }
  ) =>
    apiClient
      .get<{
        success: boolean;
        round: any;
        overview: EvaluationCenterOverviewMetrics;
        evaluations: EvaluationCenterRow[];
      }>(`/evaluation-center/${hackathonId}/overview`, { params })
      .then((r) => r.data),

  retryTeamEvaluation: (hackathonId: string, teamId: string, roundId?: string) =>
    apiClient
      .post<{ success: boolean; message: string; report: any }>(
        `/evaluation-center/${hackathonId}/teams/${teamId}/retry`,
        { roundId }
      )
      .then((r) => r.data),

  listExceptions: (hackathonId: string, params?: { roundId?: string; status?: string; exceptionType?: string }) =>
    apiClient
      .get<{ success: boolean; exceptions: EvaluationExceptionItem[] }>(
        `/evaluation-center/${hackathonId}/exceptions`,
        { params }
      )
      .then((r) => r.data),

  reviewException: (
    exceptionId: string,
    payload: { action: "retry" | "resolve" | "waive"; resolutionNote?: string }
  ) =>
    apiClient
      .patch<{ success: boolean; message: string; exception: EvaluationExceptionItem }>(
        `/evaluation-center/exceptions/${exceptionId}`,
        payload
      )
      .then((r) => r.data),

  listDatasetSamples: (
    hackathonId: string,
    params?: { domain?: string; datasetSplit?: string; sampleSource?: string; approvalStatus?: string }
  ) =>
    apiClient
      .get<{ success: boolean; samples: BenchmarkSampleItem[] }>(
        `/evaluation-center/${hackathonId}/datasets`,
        { params }
      )
      .then((r) => r.data),

  createDatasetSample: (hackathonId: string, payload: Record<string, unknown>) =>
    apiClient
      .post<{ success: boolean; sample: BenchmarkSampleItem }>(
        `/evaluation-center/${hackathonId}/datasets`,
        payload
      )
      .then((r) => r.data),

  seedSyntheticSamples: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; message: string; samples: BenchmarkSampleItem[] }>(
        `/evaluation-center/${hackathonId}/datasets/seed-synthetic`
      )
      .then((r) => r.data),

  reviewDatasetSample: (sampleId: string, payload: { decision: "approved" | "rejected"; rejectionReason?: string }) =>
    apiClient
      .patch<{ success: boolean; message: string; sample: BenchmarkSampleItem }>(
        `/evaluation-center/datasets/${sampleId}/review`,
        payload
      )
      .then((r) => r.data),

  listModelVersions: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; models: ModelVersionItem[] }>(`/evaluation-center/${hackathonId}/models`)
      .then((r) => r.data),

  createModelVersion: (hackathonId: string, payload: Record<string, unknown>) =>
    apiClient
      .post<{ success: boolean; model: ModelVersionItem }>(`/evaluation-center/${hackathonId}/models`, payload)
      .then((r) => r.data),

  runBlindBenchmark: (hackathonId: string, modelVersionId: string, payload?: { qualifyingCutoff?: number; toleranceBand?: number }) =>
    apiClient
      .post<{ success: boolean; message: string; benchmarkRun: any }>(
        `/evaluation-center/${hackathonId}/models/${modelVersionId}/benchmark`,
        payload || {}
      )
      .then((r) => r.data),

  deployModelVersion: (hackathonId: string, modelVersionId: string) =>
    apiClient
      .post<{ success: boolean; message: string; model: ModelVersionItem }>(
        `/evaluation-center/${hackathonId}/models/${modelVersionId}/deploy`
      )
      .then((r) => r.data),

  rollbackModelVersion: (hackathonId: string, modelVersionId: string) =>
    apiClient
      .post<{ success: boolean; message: string; restoredModel: ModelVersionItem }>(
        `/evaluation-center/${hackathonId}/models/${modelVersionId}/rollback`
      )
      .then((r) => r.data),

  getReadiness: (hackathonId: string, roundId?: string) =>
    apiClient
      .get<{
        success: boolean;
        round: {
          _id: string;
          roundNumber: number;
          title: string;
          status: string;
          submissionStatus: string;
          evaluationMethod?: string;
          startAt?: string | null;
          endAt?: string | null;
          deadline?: string | null;
          evaluationStartAt?: string | null;
          evaluationEndAt?: string | null;
          resultsAnnouncementAt?: string | null;
          timezone?: string;
          scheduleConfigured?: boolean;
        } | null;
        readiness: {
          totalRegisteredTeams: number;
          totalSubmissions: number;
          validSubmissions: number;
          invalidSubmissions: number;
          pendingSubmissions: number;
          missingPresentations: number;
          extractionFailures: number;
          eligibleForEvaluation: number;
          submissionClosed: boolean;
          scheduleConfigured?: boolean;
          scheduleWarnings?: string[];
          schedule?: {
            configured: boolean;
            startAt: string | null;
            endAt: string | null;
            deadline: string | null;
            evaluationStartAt: string | null;
            evaluationEndAt: string | null;
            resultsAnnouncementAt: string | null;
            timezone: string;
            submissionClosed: boolean;
          };
          rubricReady: boolean;
          criteriaCount: number;
          totalWeight: number;
          configuredAgents: number;
          configuredAgentNames?: string[];
          executionWorkerStatus?: {
            reachable: boolean;
            canExecuteUntrustedCode: boolean;
            mode: string;
            reason?: string;
          } | null;
          missingRepositories?: number;
          verifiedCommits?: number;
          mentorObservationsCount?: number;
          qualificationRule: { ruleType?: string; topN?: number; cutoffScore?: number; topPercentage?: number };
          isBatchRunning: boolean;
          runningBatchId?: string | null;
          canStart: boolean;
        };
        latestBatch: {
          _id: string;
          status: string;
          eligibleTeamCount: number;
          queuedCount: number;
          processingCount: number;
          completedCount: number;
          failedCount: number;
          exceptionCount: number;
          startedAt?: string;
          completedAt?: string;
        } | null;
        submissions: Array<{
          teamId: string;
          teamName: string;
          teamNumber?: number | string;
          submissionId?: string | null;
          version?: number | null;
          projectTitle?: string;
          assignedProblem?: AssignedProblemSummary | null;
          submittedAt?: string | null;
          githubLink?: string;
          branch?: string;
          commitSha?: string;
          repoVisibility?: string;
          repoVerified?: boolean;
          executionJobId?: string | null;
          executionStatus?: string | null;
          mentorObservationsCount?: number;
          fileId?: string | null;
          fileName?: string | null;
          fileType?: string | null;
          mimeType?: string | null;
          fileSize?: number | null;
          uploadedAt?: string | null;
          extractionStatus: string;
          hasSubmitted: boolean;
          isValid: boolean;
          validationReasons: string[];
          aiStatus: string;
          aiScore?: number | null;
          evaluationCompleteness?: string;
        }>;
      }>(`/evaluation-center/${hackathonId}/readiness`, { params: roundId ? { roundId } : undefined })
      .then((r) => r.data),

  startBatch: (
    hackathonId: string,
    payload?: { roundId?: string; roundNumber?: number; allowEarlyEvaluation?: boolean; forceRegenerate?: boolean; idempotencyKey?: string }
  ) =>
    apiClient
      .post<{
        success: boolean;
        message: string;
        batch: {
          _id: string;
          status: string;
          eligibleTeamCount: number;
          queuedCount: number;
          processingCount: number;
          completedCount: number;
          failedCount: number;
          exceptionCount: number;
          startedAt?: string;
        };
      }>(`/evaluation-center/${hackathonId}/batches/start`, payload || {})
      .then((r) => r.data),

  getLatestBatch: (hackathonId: string, roundId?: string) =>
    apiClient
      .get<{
        success: boolean;
        batch: {
          _id: string;
          status: string;
          eligibleTeamCount: number;
          queuedCount: number;
          processingCount: number;
          completedCount: number;
          failedCount: number;
          exceptionCount: number;
          startedAt?: string;
          completedAt?: string;
        } | null;
        jobs: Array<{
          _id: string;
          team: { _id: string; name?: string; teamName?: string; teamNumber?: number | string } | string;
          status: string;
          stageLabel?: string;
          executionJobId?: string | null;
          executionStatus?: string | null;
          executionProgressPercent?: number | null;
          currentStage?: string;
          confidenceScore?: number;
          retryCount?: number;
          errorMessage?: string;
          completedAt?: string;
        }>;
        completionPercentage: number;
        exceptionsCount: number;
      }>(`/evaluation-center/${hackathonId}/batches/latest`, { params: roundId ? { roundId } : undefined })
      .then((r) => r.data),

  getTeamExecutionLogs: (hackathonId: string, teamId: string, roundNumber?: number) =>
    apiClient
      .get<{
        success: boolean;
        job: Record<string, any> | null;
        logs: Array<{ timestamp?: string; stage?: string; level?: string; message: string }>;
      }>(`/evaluation-center/${hackathonId}/teams/${teamId}/execution-logs`, {
        params: roundNumber ? { roundNumber } : undefined,
      })
      .then((r) => r.data),
};

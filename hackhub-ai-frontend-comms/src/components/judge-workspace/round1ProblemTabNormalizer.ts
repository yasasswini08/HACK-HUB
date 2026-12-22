export interface NormalizedProblemTabIdeaView {
  isPartialExtraction: boolean;
  isUnscored: boolean;
  recommendation: string;
  recommendationReason: string;
  solutionSummary: string;
  totalScore: number | null;
  maxScore: number;
  percentage: number | null;
  confidence: number | null;
  problemAlignment: {
    hasAssignedProblem?: boolean;
    assignedProblemTitle?: string;
    overallRelevance?: string;
    relevanceCategory?: string;
    documentGenre?: string;
    isProposingConcreteSolution?: boolean;
    topicSimilarity?: number;
    solutionRelevance?: number;
    requirementSatisfaction?: number;
    unrelatedProposalDetected?: boolean;
  } | null;
  technicalFeasibility: {
    verdict?: string;
    feasibilityScore?: number;
    majorRisks?: string[];
  } | null;
  criterionScores: Array<{
    key: string;
    name: string;
    score: number | null;
    maxScore: number;
    explanation: string;
    deductionReasons: string[];
  }>;
  requirementMappings: Array<{
    requirementId: string;
    description: string;
    status: string;
    explanation: string;
    evidencePassage: string;
    evidenceSlides: number[];
  }>;
  strengths: string[];
  weaknesses: string[];
}

export function normalizeIdeaEvaluationForProblemTab(
  report: any,
  ma: any
): NormalizedProblemTabIdeaView | null {
  const idea = ma?.ideaEvaluation;
  const hasRound1Fallback = Boolean(
    !ma?.problemUnderstanding &&
      report &&
      (Number(report.roundNumber || 0) === 1 || report.problemAlignment || report.sevenRequirements)
  );
  if (!idea && !hasRound1Fallback) {
    return null;
  }

  const completeness = String(
    idea?.evaluationCompleteness ?? report?.evaluationCompleteness ?? ""
  ).toLowerCase();
  const evalStatus = String(report?.status ?? idea?.evaluationStatus ?? "").toLowerCase();
  const isUnscored = Boolean(
    evalStatus === "failed" ||
      evalStatus === "pending" ||
      completeness === "not_assessed" ||
      idea?.extractionFailed === true ||
      (report && (report.totalScore === null || report.totalScore === undefined))
  );
  const isPartialExtraction = Boolean(
    !isUnscored &&
      (evalStatus === "partial" ||
        completeness === "partial_extraction" ||
        idea?.partialExtraction === true)
  );

  const recommendation = String(idea?.recommendation || report?.recommendation || "needs_manual_review");
  const recommendationReason = String(idea?.recommendationReason || report?.recommendationReason || "");
  const solutionSummary = String(
    idea?.solution_summary ||
      report?.overallFeedback ||
      report?.summary ||
      report?.executiveSummary?.projectObjective ||
      recommendationReason ||
      ""
  );

  const maxScore = Number(idea?.max_score ?? 100) || 100;
  const rawScore =
    typeof idea?.total_score === "number"
      ? idea.total_score
      : typeof idea?.overallScore === "number"
      ? idea.overallScore
      : typeof report?.totalScore === "number"
      ? report.totalScore
      : null;
  const totalScore = isUnscored ? null : rawScore;
  const percentage =
    totalScore !== null && maxScore > 0
      ? typeof idea?.percentage === "number"
        ? idea.percentage
        : Math.round((totalScore / maxScore) * 1000) / 10
      : null;

  const rawConf =
    typeof idea?.overall_confidence === "number"
      ? idea.overall_confidence
      : typeof idea?.confidence === "number"
      ? idea.confidence
      : typeof report?.overallConfidence === "number"
      ? report.overallConfidence
      : null;
  const confidence = isUnscored ? null : rawConf;

  const problemAlignment = idea?.problemAlignment || report?.problemAlignment || null;
  const technicalFeasibility = idea?.technicalFeasibility || report?.technicalFeasibility || null;

  const rawCriteria =
    Array.isArray(idea?.criterion_scores) && idea.criterion_scores.length > 0
      ? idea.criterion_scores.map((cs: any, idx: number) => ({
          key: String(cs.key || `crit_${idx}`),
          name: String(cs.name || cs.key || `Criterion ${idx + 1}`),
          score: isUnscored ? null : typeof cs.recommended_marks === "number" ? cs.recommended_marks : null,
          maxScore: Number(cs.max_marks ?? 20) || 20,
          explanation: String(cs.explanation || ""),
          deductionReasons: Array.isArray(cs.deductionReasons) ? cs.deductionReasons : [],
        }))
      : Array.isArray(idea?.criteria) && idea.criteria.length > 0
      ? idea.criteria.map((cs: any, idx: number) => ({
          key: String(cs.key || `crit_${idx}`),
          name: String(cs.name || cs.key || `Criterion ${idx + 1}`),
          score: isUnscored
            ? null
            : typeof cs.weightedScore === "number"
            ? cs.weightedScore
            : typeof cs.score === "number"
            ? cs.score
            : null,
          maxScore: Number(cs.weight ?? 20) || 20,
          explanation: String(cs.reason || ""),
          deductionReasons: Array.isArray(cs.deductionReasons) ? cs.deductionReasons : [],
        }))
      : (Array.isArray(report?.criterionScores) ? report.criterionScores : []).map((cs: any, idx: number) => ({
          key: String(cs.key || `crit_${idx}`),
          name: String(cs.name || cs.criterionName || cs.key || `Criterion ${idx + 1}`),
          score: isUnscored ? null : typeof cs.score === "number" ? cs.score : null,
          maxScore: Number(cs.maxScore ?? 20) || 20,
          explanation: String(cs.feedback || ""),
          deductionReasons: Array.isArray(cs.deductionReasons) ? cs.deductionReasons : [],
        }));

  const seenCritKeys = new Set<string>();
  const criterionScores = rawCriteria.filter((c: { key: string; name: string }) => {
    const id = `${c.key}::${c.name}`;
    if (seenCritKeys.has(id)) return false;
    seenCritKeys.add(id);
    return true;
  });

  const requirementMappings: NormalizedProblemTabIdeaView["requirementMappings"] =
    Array.isArray(idea?.requirement_mappings) && idea.requirement_mappings.length > 0
      ? idea.requirement_mappings.map((rm: any, i: number) => ({
          requirementId: String(rm.requirement_id || `REQ-${i + 1}`),
          description: "",
          status: String(rm.coverage_status || "UNVERIFIED"),
          explanation: String(rm.explanation || ""),
          evidencePassage: String(rm.evidence_passage || ""),
          evidenceSlides: [],
        }))
      : Array.isArray(problemAlignment?.requirementCoverage) && problemAlignment.requirementCoverage.length > 0
      ? problemAlignment.requirementCoverage.map((rc: any, i: number) => ({
          requirementId: String(rc.requirementId || `REQ-${i + 1}`),
          description: String(rc.description || ""),
          status: String(rc.status || "NOT_ASSESSED"),
          explanation: String(rc.explanation || ""),
          evidencePassage: "",
          evidenceSlides: Array.isArray(rc.evidenceSlides) ? rc.evidenceSlides : [],
          solutionComponent: String(rc.solutionComponent || ""),
          implementationApproach: String(rc.implementationApproach || ""),
          mappingStatus: String(rc.mappingStatus || ""),
          confidence: typeof rc.confidence === "number" ? rc.confidence : undefined,
        }))
      : (Array.isArray(idea?.requirementsMatrix) && idea.requirementsMatrix.length > 0
          ? idea.requirementsMatrix
          : Array.isArray(report?.requirementsMatrix)
          ? report.requirementsMatrix
          : []
        ).map((rm: any, i: number) => ({
          requirementId: String(rm.requirementId || rm.category || `REQ-${i + 1}`),
          description: String(rm.requirementName || ""),
          status: String(rm.status || rm.presenceStatus || "UNVERIFIED"),
          explanation: String(rm.actualResult || rm.originalRequirement || ""),
          evidencePassage: "",
          evidenceSlides: Array.isArray(rm.slideReferences) ? rm.slideReferences : [],
        }));

  const strengths: string[] = isUnscored
    ? []
    : Array.isArray(idea?.overall_strengths) && idea.overall_strengths.length > 0
    ? idea.overall_strengths
    : Array.isArray(idea?.strengths) && idea.strengths.length > 0
    ? idea.strengths
    : Array.isArray(report?.executiveSummary?.verifiedCapabilities)
    ? report.executiveSummary.verifiedCapabilities
    : [];

  const weaknesses: string[] =
    Array.isArray(idea?.overall_weaknesses) && idea.overall_weaknesses.length > 0
      ? idea.overall_weaknesses
      : Array.isArray(idea?.weaknesses) && idea.weaknesses.length > 0
      ? idea.weaknesses
      : Array.isArray(report?.executiveSummary?.majorGaps)
      ? report.executiveSummary.majorGaps
      : [];

  return {
    isPartialExtraction,
    isUnscored,
    recommendation,
    recommendationReason,
    solutionSummary,
    totalScore,
    maxScore,
    percentage,
    confidence,
    problemAlignment,
    technicalFeasibility,
    criterionScores,
    requirementMappings,
    strengths,
    weaknesses,
  };
}

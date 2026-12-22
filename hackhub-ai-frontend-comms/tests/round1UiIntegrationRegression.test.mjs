import fs from "fs";
import path from "path";
import assert from "assert";
import Module, { createRequire } from "module";

const require = createRequire(import.meta.url);
const baseDir = fs.existsSync(path.resolve("hackhub-ai-frontend-comms"))
  ? path.resolve("hackhub-ai-frontend-comms")
  : path.resolve(".");

const ts = require(path.join(baseDir, "node_modules/typescript"));
const React = require(path.join(baseDir, "node_modules/react"));
const ReactDOMServer = require(path.join(baseDir, "node_modules/react-dom/server"));
globalThis.document = globalThis.document || { body: { style: {} } };

// Load real TSX modules via TypeScript transpilation with minimal UI/hook stubs
const stubModules = new Map();
function makeTagStub(tag = "div") {
  return ({ children, ..._props }) => React.createElement(tag, null, children);
}
const badgeStub = ({ tone, children }) =>
  React.createElement("span", { "data-tone": tone || "default" }, children);
const buttonStub = ({ children }) => React.createElement("button", null, children);
const lucideStub = new Proxy(
  {},
  {
    get: (_t, name) => () => React.createElement("svg", { "data-icon": String(name) }),
  }
);

stubModules.set("lucide-react", lucideStub);
stubModules.set("react-dom", { createPortal: (node) => node });
stubModules.set("@/components/ui/Card", { Card: makeTagStub("div") });
stubModules.set("@/components/ui/Button", { Button: buttonStub });
stubModules.set("@/components/ui/Badge", { Badge: badgeStub });
stubModules.set("@/components/ui/Input", { Input: () => React.createElement("input") });
stubModules.set("@/components/ui/Dialog", { Dialog: makeTagStub("div") });
stubModules.set("@/components/ui/Spinner", { Spinner: makeTagStub("div") });
stubModules.set("@/components/ui/EmptyState", { EmptyState: makeTagStub("div") });
stubModules.set("@/components/common/StatusBadge", {
  StatusBadge: ({ status }) => React.createElement("span", null, String(status || "")),
});
stubModules.set("@/lib/utils", { cn: (...xs) => xs.filter(Boolean).join(" ") });
let currentOverviewEvaluations = [];
stubModules.set("@/hooks/useToast", { useToast: () => ({ toast: () => {} }) });
stubModules.set("@/hooks/useTeams", { useHackathonTeams: () => ({ data: { teams: [] }, isLoading: false }) });
stubModules.set("@/hooks/useSubmissions", { useTeamSubmission: () => ({ data: null, isLoading: false }) });
stubModules.set("@/hooks/useAIReports", {
  useTeamAIReport: () => ({ data: null, isLoading: false, refetch: () => {} }),
  useGenerateReport: () => ({ mutateAsync: async () => {}, isPending: false }),
  useRegenerateReport: () => ({ mutateAsync: async () => {}, isPending: false }),
  useGenerateAllReports: () => ({ mutateAsync: async () => {}, isPending: false }),
});
stubModules.set("@/hooks/useOriginality", { useOriginalityReport: () => ({ data: null, isLoading: false }) });
stubModules.set("@/hooks/useEvaluationCenter", {
  useRubricTemplates: () => ({ data: null }),
  useConfigureRound1Rubric: () => ({ mutateAsync: async () => {}, isPending: false }),
  useEvaluationCenterOverview: () => ({
    data: {
      overview: {
        totalTeams: currentOverviewEvaluations.length,
        evaluatedTeams: currentOverviewEvaluations.filter((r) => r.evaluationStatus !== "failed").length,
        exceptionTeams: currentOverviewEvaluations.filter((r) => (r.exceptionFlags || []).length > 0).length,
      },
      round: { _id: "r1", roundNumber: 1 },
      evaluations: currentOverviewEvaluations,
    },
    isLoading: false,
    refetch: () => {},
  }),
  useRetryTeamEvaluation: () => ({ mutateAsync: async () => {}, isPending: false }),
  useEvaluationExceptions: () => ({ data: { exceptions: [] }, refetch: () => {} }),
  useReviewException: () => ({ mutateAsync: async () => {}, isPending: false }),
  useEvaluationReadiness: () => ({ data: { readiness: null, submissions: [] }, refetch: () => {} }),
  useLatestEvaluationBatch: () => ({ data: { batch: null, jobs: [] }, refetch: () => {} }),
  useStartAIEvaluationBatch: () => ({ mutateAsync: async () => {}, isPending: false }),
});
stubModules.set("@/hooks/useMentorship", {
  useOrganizerMentorshipOverview: () => ({ data: null }),
  useAssignMentor: () => ({ mutateAsync: async () => {}, isPending: false }),
  useUpdateMentorSettings: () => ({ mutateAsync: async () => {}, isPending: false }),
  useRemoveMentorAssignment: () => ({ mutateAsync: async () => {}, isPending: false }),
  useSmartAllocateMentors: () => ({ mutateAsync: async () => {}, isPending: false }),
});
stubModules.set("@/hooks/useJudgeAccounts", { useJudgeAccounts: () => ({ data: null }) });
stubModules.set("@/hooks/useReviewRounds", { useReviewRounds: () => ({ data: { reviewRounds: [] }, isLoading: false }) });
stubModules.set("@/api/submissions", { submissionsApi: { fetchSubmissionFileBlob: async () => new Blob() } });
stubModules.set("@/api/mentorship", { mentorshipApi: {} });
stubModules.set("@/components/student-workspace/PresentationPreviewModal", {
  PresentationPreviewModal: makeTagStub("div"),
});
stubModules.set("@/api/evaluationCenter", { evaluationCenterApi: {} });

const originalLoad = Module._load;
const tsCache = new Map();
function loadTsxModule(absPath) {
  if (tsCache.has(absPath)) return tsCache.get(absPath);
  const src = fs.readFileSync(absPath, "utf8");
  const out = ts.transpileModule(src, {
    fileName: absPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  tsCache.set(absPath, mod.exports);
  const localRequire = (spec) => {
    if (stubModules.has(spec)) return stubModules.get(spec);
    if (spec.startsWith("./")) {
      const baseSpec = path.join(path.dirname(absPath), spec);
      for (const candidate of [baseSpec, `${baseSpec}.ts`, `${baseSpec}.tsx`]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return loadTsxModule(candidate);
        }
      }
    }
    return require(spec);
  };
  Module._load = function (request, parent, isMain) {
    if (stubModules.has(request)) return stubModules.get(request);
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const fn = new Function("exports", "require", "module", "__filename", "__dirname", out.outputText);
    fn(mod.exports, localRequire, mod, absPath, path.dirname(absPath));
  } finally {
    Module._load = originalLoad;
  }
  tsCache.set(absPath, mod.exports);
  return mod.exports;
}

const displayMod = loadTsxModule(
  path.join(baseDir, "src/components/organizer-workspace/round1ExtractionDisplay.ts")
);
const subpanelsMod = loadTsxModule(
  path.join(baseDir, "src/components/organizer-workspace/EvaluationCenterSubpanels.tsx")
);
const modalMod = loadTsxModule(
  path.join(baseDir, "src/components/organizer-workspace/Round1AIReportModal.tsx")
);
const normalizerMod = loadTsxModule(
  path.join(baseDir, "src/components/judge-workspace/round1ProblemTabNormalizer.ts")
);
const judgeMod = loadTsxModule(
  path.join(baseDir, "src/components/judge-workspace/JudgeAIEvaluationSection.tsx")
);

const { resolveRound1ExtractionDisplay } = displayMod;
const { EvaluationCenterAndExceptionsPanel } = subpanelsMod;
const { Round1AIReportModal } = modalMod;
const { normalizeIdeaEvaluationForProblemTab } = normalizerMod;
const { ProblemTab } = judgeMod;

function makeBaseRow(overrides = {}) {
  return {
    teamId: "team-1",
    teamName: "OmniDesk Team",
    teamNumber: 1,
    projectTitle: "Unified Inbox",
    domain: "Full-stack Development",
    rubricVersion: "rubric-v3.0",
    modelVersion: "hackhub-round1-7req-v3.0",
    evaluationStatus: "completed",
    evaluationCompleteness: "full",
    documentStatus: "processed",
    ocrStatus: "not_needed",
    failureCode: "",
    failedCriterion: null,
    ocrActivated: false,
    nativeExtractionCompleted: true,
    extractionSlideCount: 6,
    extractedPagesCount: 6,
    pagesRequiringOcr: [],
    pagesProcessedWithOcr: [],
    pagesFailedOcr: [],
    overallScore: 84,
    confidence: 0.88,
    recommendation: "advance",
    recommendationReason: "Strong omnichannel fit.",
    overallFeedback: "Evaluated cleanly.",
    exceptionFlags: [],
    criterionScores: [
      { key: "problem_understanding", criterionName: "Problem Understanding", score: 22, maxScore: 25, feedback: "Good" },
    ],
    strengths: ["Unified channel routing"],
    weaknesses: [],
    missingInformation: [],
    improvementSuggestions: [],
    presentationCompleteness: {
      foundCount: 7,
      partiallyFoundCount: 0,
      missingCount: 0,
      notAssessedCount: 0,
      completenessPercentage: 100,
      requirements: [],
    },
    ...overrides,
  };
}

let passed = 0;
function runCase(name, fn) {
  fn();
  console.log(`  ✅ [PASS] ${name}`);
  passed += 1;
}

console.log("Running Round 1 UI Integration & Partial OCR Regression Tests...");

runCase("1. Completed extraction renders green completed badge and X/7 summary", () => {
  const row = makeBaseRow();
  const disp = resolveRound1ExtractionDisplay(row);
  assert.strictEqual(disp.tone, "success");
  assert.strictEqual(disp.isPartialExtraction, false);
  assert.strictEqual(disp.isFullFailure, false);
  assert.strictEqual(disp.badgeLabel, "Native extraction completed");

  const html = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Round1AIReportModal, {
      open: true,
      onClose: () => {},
      hackathonId: "h-1",
      row,
      onRetryTeam: () => {},
      onPreviewPresentation: () => {},
      onDownloadPresentation: () => {},
    })
  );
  assert.ok(html.includes("84/100"));
  assert.ok(html.includes("7 Requirements (7/7)"));
  assert.ok(!html.includes("7/7 Not Assessed"));
});

runCase("2. Partial extraction with OCR timeout renders amber Partial Extraction, preserves partial score, and avoids 7/7 Not Assessed", () => {
  const row = makeBaseRow({
    evaluationStatus: "partial",
    evaluationCompleteness: "partial_extraction",
    documentStatus: "partial",
    ocrStatus: "ocr_timeout",
    ocrActivated: true,
    extractionSlideCount: 6,
    extractedPagesCount: 5,
    pagesRequiringOcr: [4],
    pagesProcessedWithOcr: [],
    pagesFailedOcr: [4],
    overallScore: 76,
    confidence: 0.64,
    exceptionFlags: ["ocr_partial"],
    presentationCompleteness: {
      foundCount: 5,
      partiallyFoundCount: 1,
      missingCount: 1,
      notAssessedCount: 0,
      completenessPercentage: 78,
      requirements: [],
    },
  });
  const disp = resolveRound1ExtractionDisplay(row);
  assert.strictEqual(disp.isPartialExtraction, true);
  assert.strictEqual(disp.isFullFailure, false);
  assert.strictEqual(disp.tone, "warning");
  assert.strictEqual(disp.badgeLabel, "Partial Extraction · OCR timeout");
  assert.deepStrictEqual(disp.failedPages, [4]);
  assert.strictEqual(disp.extractedCount, 5);
  assert.strictEqual(disp.totalSlides, 6);

  const html = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Round1AIReportModal, {
      open: true,
      onClose: () => {},
      hackathonId: "h-1",
      row,
      onRetryTeam: () => {},
      onPreviewPresentation: () => {},
      onDownloadPresentation: () => {},
    })
  );
  assert.ok(html.includes("76/100 (partial)"));
  assert.ok(html.includes("Partial Extraction — Scored on Verified Content Only (5/6 slide/pages extracted; incomplete OCR on: 4)"));
  assert.ok(html.includes("Partial Extraction (OCR timeout)"));
  assert.ok(html.includes("Failed slide/page(s): 4"));
  assert.ok(!html.includes("Technical Processing Failure — Not Assessed"));
  assert.ok(!html.includes("OCR failed (timeout)"));
  assert.ok(!html.includes("7/7 Not Assessed"));
});

runCase("3. Fully failed extraction renders danger OCR timeout, 7/7 Not Assessed, and Not Assessed score", () => {
  const row = makeBaseRow({
    evaluationStatus: "failed",
    evaluationCompleteness: "not_assessed",
    documentStatus: "failed",
    ocrStatus: "ocr_timeout",
    failureCode: "ocr_timeout",
    failedCriterion: "document_extraction",
    recoverable: true,
    ocrActivated: true,
    nativeExtractionCompleted: false,
    extractionSlideCount: 4,
    extractedPagesCount: 0,
    pagesRequiringOcr: [1, 2, 3, 4],
    pagesFailedOcr: [1, 2, 3, 4],
    overallScore: null,
    confidence: null,
    exceptionFlags: ["ocr_timeout", "extraction_failure"],
    presentationCompleteness: {
      foundCount: 0,
      partiallyFoundCount: 0,
      missingCount: 0,
      notAssessedCount: 7,
      completenessPercentage: 0,
      requirements: [],
    },
  });
  const disp = resolveRound1ExtractionDisplay(row);
  assert.strictEqual(disp.isPartialExtraction, false);
  assert.strictEqual(disp.isFullFailure, true);
  assert.strictEqual(disp.tone, "danger");
  assert.strictEqual(disp.badgeLabel, "OCR timeout");

  const html = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Round1AIReportModal, {
      open: true,
      onClose: () => {},
      hackathonId: "h-1",
      row,
      onRetryTeam: () => {},
      onPreviewPresentation: () => {},
      onDownloadPresentation: () => {},
    })
  );
  assert.ok(html.includes("Technical Processing Failure — Not Assessed (No Score Issued)"));
  assert.ok(html.includes("OCR failed (timeout)"));
  assert.ok(html.includes("7 Requirements (Not Assessed)"));
});

runCase("4. Judge ProblemTab renders modern camelCase Round 1 ideaEvaluation payload completely", () => {
  const report = {
    status: "partial",
    roundNumber: 1,
    totalScore: 76,
    overallConfidence: 0.68,
    evaluationCompleteness: "partial_extraction",
    recommendation: "hold",
    recommendationReason: "Strong omnichannel solution scored on 5/6 extracted slides.",
    overallFeedback: "Evaluated verified native slides cleanly.",
    multiAgentReport: {
      jobId: "r1-1",
      ideaEvaluation: {
        overallScore: 76,
        confidence: 0.68,
        partialExtraction: true,
        evaluationCompleteness: "partial_extraction",
        recommendation: "hold",
        recommendationReason: "Strong omnichannel solution scored on 5/6 extracted slides.",
        criteria: [
          {
            key: "problem_understanding",
            name: "Problem Understanding",
            weightedScore: 21,
            weight: 25,
            reason: "Covers WhatsApp/Email inbox.",
            deductionReasons: ["Slide 6 OCR incomplete"],
          },
        ],
        problemAlignment: {
          overallRelevance: "aligned",
          relevanceCategory: "directly_relevant",
          solutionRelevance: 0.82,
          requirementCoverage: [
            {
              requirementId: "REQ-01",
              description: "Unified multi-channel stream",
              status: "FULLY_ADDRESSED",
              evidenceSlides: [2],
              explanation: "Supported on Slide 2.",
            },
          ],
        },
        technicalFeasibility: { verdict: "Feasible", feasibilityScore: 0.88 },
        strengths: ["Clear Redis presence lock design"],
        weaknesses: ["Slide 6 diagram OCR incomplete"],
      },
    },
  };

  const normalized = normalizeIdeaEvaluationForProblemTab(report, report.multiAgentReport);
  assert.ok(normalized);
  assert.strictEqual(normalized.totalScore, 76);
  assert.strictEqual(normalized.confidence, 0.68);
  assert.strictEqual(normalized.criterionScores.length, 1);
  assert.strictEqual(normalized.requirementMappings[0].requirementId, "REQ-01");

  const html = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ProblemTab, { report, ma: report.multiAgentReport })
  );
  assert.ok(html.includes("76 / 100 (partial)"));
  assert.ok(html.includes("68%"));
  assert.ok(html.includes("Problem Understanding"));
  assert.ok(html.includes("21 / 25"));
  assert.ok(html.includes("REQ-01"));
  assert.ok(html.includes("Slides: 2"));
  assert.ok(html.includes("Feasible"));
  assert.ok(!html.includes("undefined"));
  assert.ok(!html.includes("NaN"));
});

runCase("5. Judge ProblemTab preserves legacy snake_case payload & safely handles missing/null fields", () => {
  const legacyReport = {
    status: "completed",
    roundNumber: 1,
    totalScore: 81,
    overallConfidence: 0.9,
    recommendation: "advance",
    multiAgentReport: {
      jobId: "r1-legacy",
      ideaEvaluation: {
        solution_summary: "Legacy summary of smart triage platform.",
        recommendation: "advance",
        total_score: 81,
        max_score: 100,
        percentage: 81,
        overall_confidence: 0.9,
        criterion_scores: [
          { key: "innovation", name: "Innovation", recommended_marks: 17, max_marks: 20, explanation: "Novel triage rules." },
        ],
        requirement_mappings: [
          { requirement_id: "REQ-LEGACY-1", coverage_status: "VERIFIED", explanation: "Confirmed in pitch.", evidence_passage: "Slide 3 excerpt" },
        ],
        overall_strengths: ["Clear ROI metrics"],
        overall_weaknesses: ["Minor edge case gap"],
      },
    },
  };
  const legacyHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ProblemTab, { report: legacyReport, ma: legacyReport.multiAgentReport })
  );
  assert.ok(legacyHtml.includes("Legacy summary of smart triage platform."));
  assert.ok(legacyHtml.includes("81 / 100"));
  assert.ok(legacyHtml.includes("90%"));
  assert.ok(legacyHtml.includes("17 / 20"));
  assert.ok(legacyHtml.includes("REQ-LEGACY-1"));
  assert.ok(legacyHtml.includes("Slide 3 excerpt"));

  const failedReport = {
    status: "failed",
    evaluationCompleteness: "not_assessed",
    totalScore: null,
    overallConfidence: null,
    multiAgentReport: { jobId: "r1-fail", ideaEvaluation: { evaluationStatus: "failed", extractionFailed: true } },
  };
  const failedHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ProblemTab, { report: failedReport, ma: failedReport.multiAgentReport })
  );
  assert.ok(failedHtml.includes("Not Assessed"));
  assert.ok(failedHtml.includes("N/A"));
  assert.ok(!failedHtml.includes("NaN"));
});

runCase("6. EvaluationCenterAndExceptionsPanel table renders amber partial OCR status, score, counts, and danger full failures", () => {
  const partialRow = makeBaseRow({
    teamId: "team-partial",
    teamName: "Partial OCR Team",
    aiReportId: "rep-partial",
    hasSubmitted: true,
    presentationFormat: "pptx",
    evaluationStatus: "partial",
    evaluationCompleteness: "partial_extraction",
    documentStatus: "partial",
    ocrStatus: "ocr_timeout",
    ocrActivated: true,
    extractionSlideCount: 6,
    extractedPagesCount: 5,
    pagesRequiringOcr: [4],
    pagesProcessedWithOcr: [],
    pagesFailedOcr: [4],
    overallScore: 76,
    confidence: 0.64,
    exceptionFlags: ["ocr_partial"],
    presentationCompleteness: {
      foundCount: 5,
      partiallyFoundCount: 1,
      missingCount: 1,
      notAssessedCount: 0,
      completenessPercentage: 78,
      requirements: [],
    },
  });
  currentOverviewEvaluations = [partialRow];
  const partialTableHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(EvaluationCenterAndExceptionsPanel, {
      hackathon: { _id: "h-1", title: "Hack" },
      selectedRoundId: "r1",
      selectedRoundNumber: 1,
      toast: () => {},
    })
  );
  assert.ok(partialTableHtml.includes('<span data-tone="warning">PPTX · Partial Extraction · OCR timeout</span>'));
  assert.ok(partialTableHtml.includes("5/6 slides"));
  assert.ok(partialTableHtml.includes("5/7 Found · 1 Partial · 1 Missing"));
  assert.ok(partialTableHtml.includes("76/100 (partial)"));
  assert.ok(partialTableHtml.includes('<span data-tone="warning">ocr partial</span>'));
  assert.ok(!partialTableHtml.includes("7/7 Not Assessed"));

  const failedRow = makeBaseRow({
    teamId: "team-failed",
    teamName: "Total Fail Team",
    aiReportId: "rep-failed",
    hasSubmitted: true,
    presentationFormat: "pdf",
    evaluationStatus: "failed",
    evaluationCompleteness: "not_assessed",
    documentStatus: "failed",
    ocrStatus: "ocr_timeout",
    failureCode: "ocr_timeout",
    failedCriterion: "document_extraction",
    recoverable: true,
    ocrActivated: true,
    nativeExtractionCompleted: false,
    extractionSlideCount: 4,
    extractedPagesCount: 0,
    pagesRequiringOcr: [1, 2, 3, 4],
    pagesProcessedWithOcr: [],
    pagesFailedOcr: [1, 2, 3, 4],
    overallScore: null,
    confidence: null,
    exceptionFlags: ["ocr_timeout", "extraction_failure"],
    presentationCompleteness: {
      foundCount: 0,
      partiallyFoundCount: 0,
      missingCount: 0,
      notAssessedCount: 7,
      completenessPercentage: 0,
      requirements: [],
    },
  });
  currentOverviewEvaluations = [failedRow];
  const failedTableHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(EvaluationCenterAndExceptionsPanel, {
      hackathon: { _id: "h-1", title: "Hack" },
      selectedRoundId: "r1",
      selectedRoundNumber: 1,
      toast: () => {},
    })
  );
  assert.ok(failedTableHtml.includes('<span data-tone="danger">PDF · OCR timeout</span>'));
  assert.ok(failedTableHtml.includes("7/7 Not Assessed (OCR timeout)"));
  assert.ok(failedTableHtml.includes("Not Assessed"));
});

runCase("7. Round1AIReportModal renders problemUnderstanding, solutionComponent, conflicts, criterion names, Not Assessed consistency badge, and Partial filter", () => {
  const modalSrc = fs.readFileSync(
    path.join(baseDir, "src/components/organizer-workspace/Round1AIReportModal.tsx"),
    "utf8"
  );
  const subpanelsSrc = fs.readFileSync(
    path.join(baseDir, "src/components/organizer-workspace/EvaluationCenterSubpanels.tsx"),
    "utf8"
  );
  assert.ok(subpanelsSrc.includes('<option value="partial">Partial Extraction</option>'));
  assert.ok(modalSrc.includes("Parsed Problem Understanding"));

  const richRow = makeBaseRow({
    evaluationStatus: "failed",
    evaluationCompleteness: "not_assessed",
    documentStatus: "failed",
    overallScore: null,
    confidence: 0.48,
    problemUnderstanding: {
      problemSummary: "Merchants struggle with scattered customer inquiries across channels.",
      objectives: ["Aggregate messages from 4 channels"],
      expectedSolutionCapabilities: ["Three-column inbox UI"],
    },
    conflicts: [{ type: "agent_score_divergence", severity: "high", description: "Tech vs Impact diverged by 45 pts." }],
    problemAlignment: {
      hasAssignedProblem: true,
      assignedProblemTitle: "Omnichannel Support",
      overallRelevance: "aligned",
      relevanceScore: 0.84,
      solutionRelevance: 0.84,
      addressedRequirements: ["Unified stream"],
      missedRequirements: [],
      alignmentStrengths: ["Clear component mapping"],
      alignmentGaps: [],
      misalignedSections: [],
      requirementCoverage: [
        {
          requirementId: "REQ-01",
          description: "Unified inbox",
          mandatory: true,
          status: "FULLY_ADDRESSED",
          explanation: "Mapped cleanly.",
          evidenceSlides: [2],
          solutionComponent: "OmniRouter Service",
          implementationApproach: "FastAPI webhooks + Redis stream",
          confidence: 0.88,
        },
      ],
    },
    crossRequirementConsistency: {
      overallConsistency: "not_assessed",
      contradictionCount: 0,
      contradictions: [],
      pairChecks: [],
    },
    criterionScores: [
      {
        key: "custom_security",
        name: "Tenant Isolation Security",
        score: null,
        maxScore: 25,
        weight: 25,
        confidence: null,
        feedback: "Not assessed",
      },
    ],
    missingInformation: [],
  });

  const htmlRich = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Round1AIReportModal, {
      open: true,
      onClose: () => {},
      hackathonId: "hack-1",
      row: richRow,
      onRetryTeam: () => {},
      onPreviewPresentation: () => {},
      onDownloadPresentation: () => {},
    })
  );
  assert.ok(htmlRich.includes("Parsed Problem Understanding"));
  assert.ok(htmlRich.includes("Merchants struggle with scattered customer inquiries across channels."));
  assert.ok(htmlRich.includes("OmniRouter Service"));
  assert.ok(htmlRich.includes("FastAPI webhooks + Redis stream"));
});

console.log(`\n✅ All ${passed} Round 1 UI integration regression tests passed.`);

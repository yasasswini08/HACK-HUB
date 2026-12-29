// =============================================
//      HackHub AI — ExecutionJob Model
// =============================================
// Records and tracks real, isolated code execution jobs
// initiated by judges from the Judge Workspace.
//
// Key principles:
//   - Jobs are fully persistent in the database.
//   - Progress stages reflect actual execution worker milestones.
//   - Objective build, test, and runtime evidence is captured without fabrication.
//   - AI evaluation remains strictly advisory.
// =============================================

const mongoose = require("mongoose");

const executionJobSchema = new mongoose.Schema(
  {
    jobId: {
      type: String,
      required: [true, "Job ID is required"],
      unique: true,
      index: true,
      trim: true,
    },
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon reference is required"],
      index: true,
    },
    round: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      required: [true, "Review round reference is required"],
      index: true,
    },
    roundNumber: {
      type: Number,
      default: 2,
      index: true,
    },
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      required: [true, "Submission reference is required"],
      index: true,
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: [true, "Team reference is required"],
      index: true,
    },
    judge: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false,
      default: null,
      index: true,
    },
    triggerSource: {
      type: String,
      enum: ["judge", "organizer_batch", "organizer_retry", "student", "student_retry", "system"],
      default: "judge",
    },
    evaluationBatch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "EvaluationBatch",
      default: null,
      index: true,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      default: undefined,
    },
    sourceType: {
      type: String,
      enum: ["github", "zip", "artifact"],
      default: "github",
    },
    sourceUrl: {
      type: String,
      default: "",
      trim: true,
    },
    sourceBranch: {
      type: String,
      default: "",
      trim: true,
    },
    targetCommitSha: {
      type: String,
      default: "",
      trim: true,
    },
    sourceRevision: {
      type: String,
      default: "",
      trim: true,
    },
    repoOwnerId: {
      type: String,
      default: "",
      trim: true,
    },
    previewSession: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    gitProvenance: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    installResult: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    smokeTestResult: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    repoIntelligence: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    isolation: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    projectProfile: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    selectedWorkerPool: {
      type: String,
      default: "",
      trim: true,
    },
    selectedWorkerId: {
      type: String,
      default: "",
      trim: true,
    },
    selectedWorkerUrl: {
      type: String,
      default: "",
      trim: true,
    },
    routingDecision: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    executionEvents: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    retryable: {
      type: Boolean,
      default: false,
    },
    structuredError: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    resourcePlan: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    errorCode: {
      type: String,
      enum: [
        "",
        "ENVIRONMENT_UNAVAILABLE",
        "SANDBOX_INITIALIZATION_FAILED",
        "SECURITY_BLOCKED",
        "INVALID_SUBMISSION",
        "REPOSITORY_ACCESS_FAILED",
        "COMMIT_VERIFICATION_FAILED",
        "UNSUPPORTED_STACK",
        "UNSUPPORTED_FRAMEWORK",
        "MISSING_WORKER_CAPABILITY",
        "GPU_UNAVAILABLE",
        "INSUFFICIENT_RAM",
        "INSUFFICIENT_DISK",
        "RESOURCE_LIMIT_EXCEEDED",
        "DISK_QUOTA_EXCEEDED",
        "INSTALLATION_FAILED",
        "NATIVE_LIBRARY_FAILURE",
        "CACHE_FAILURE",
        "WORKER_UNAVAILABLE",
        "QUEUE_TIMEOUT",
        "RESOURCE_RESERVATION_FAILURE",
        "ISOLATION_FAILURE",
        "WORKER_HEARTBEAT_TIMEOUT",
        "MULTI_SERVICE_STARTUP_FAILURE",
        "BUILD_FAILED",
        "STARTUP_FAILED",
        "RUNTIME_UNHEALTHY",
        "TESTS_FAILED",
        "EXECUTION_TIMEOUT",
        "JOB_CANCELLED",
        "AI_EVALUATION_FAILED",
        "PARTIAL_REVIEW",
      ],
      default: "",
    },
    status: {
      type: String,
      enum: [
        "QUEUED",
        "PREPARING",
        "CLONING_SOURCE",
        "VALIDATING_SOURCE",
        "DETECTING_RUNTIME",
        "INSTALLING_DEPENDENCIES",
        "BUILDING",
        "RUNNING_TESTS",
        "STARTING_APPLICATION",
        "CAPTURING_EVIDENCE",
        "ANALYZING_RESULTS",
        "COMPLETED",
        "PARTIAL_SUCCESS",
        "FAILED",
        "TIMED_OUT",
        "CANCELLED",
        "UNSUPPORTED",
      ],
      default: "QUEUED",
      index: true,
    },
    progressStage: {
      type: String,
      default: "QUEUED",
    },
    progressPercent: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    detectedRuntime: {
      runtimeAdapter: { type: String, default: "" },
      language: { type: String, default: "" },
      framework: { type: String, default: "" },
      packageManager: { type: String, default: "" },
      runtimeVersion: { type: String, default: "" },
      buildSystem: { type: String, default: "" },
      testFramework: { type: String, default: "" },
      entryPoint: { type: String, default: "" },
    },
    buildResult: {
      status: {
        type: String,
        enum: ["passed", "failed", "skipped", "skipped_install_failed", "unsupported", "not_applicable", "pending"],
        default: "pending",
      },
      command: { type: String, default: "" },
      durationMs: { type: Number, default: 0 },
      exitCode: { type: Number, default: null },
      outputSummary: { type: String, default: "" },
      errors: { type: [String], default: [] },
      warnings: { type: [String], default: [] },
    },
    testResult: {
      status: {
        type: String,
        enum: ["passed", "failed", "no_tests_found", "unsupported", "skipped", "skipped_build_failed", "pending"],
        default: "pending",
      },
      framework: { type: String, default: "" },
      command: { type: String, default: "" },
      totalTests: { type: Number, default: 0 },
      passedTests: { type: Number, default: 0 },
      failedTests: { type: Number, default: 0 },
      skippedTests: { type: Number, default: 0 },
      durationMs: { type: Number, default: 0 },
      exitCode: { type: Number, default: null },
      failures: [
        {
          name: { type: String, default: "" },
          message: { type: String, default: "" },
          location: { type: String, default: "" },
        },
      ],
    },
    runtimeResult: {
      status: {
        type: String,
        enum: [
          "healthy",
          "degraded",
          "started",
          "failed",
          "timeout",
          "skipped",
          "skipped_build_failed",
          "sandbox_restricted",
          "unverified_sandbox",
          "unsupported",
          "not_applicable",
          "pending",
        ],
        default: "pending",
      },
      port: { type: Number, default: null },
      backendPort: { type: Number, default: null },
      startupDurationMs: { type: Number, default: 0 },
      healthCheckStatus: {
        type: String,
        enum: ["passed", "partial", "failed", "skipped", "sandbox_blocked", "unverified_sandbox", "not_applicable", "pending"],
        default: "pending",
      },
      reachabilityUrl: { type: String, default: "" },
      previewAvailable: { type: Boolean, default: false },
      previewExpiresAt: { type: Date, default: null },
      previewRouting: { type: mongoose.Schema.Types.Mixed, default: null },
      exitCode: { type: Number, default: null },
      errors: { type: [String], default: [] },
      consoleErrors: { type: [String], default: [] },
      apiProbes: { type: [mongoose.Schema.Types.Mixed], default: [] },
    },
    evidence: {
      screenshots: [
        {
          id: { type: String, default: "" },
          name: { type: String, default: "" },
          url: { type: String, default: "" },
          dataBase64: { type: String, default: "" },
          caption: { type: String, default: "" },
          capturedAt: { type: Date, default: Date.now },
        },
      ],
      artifacts: [
        {
          id: { type: String, default: "" },
          name: { type: String, default: "" },
          type: { type: String, default: "" },
          size: { type: Number, default: 0 },
          url: { type: String, default: "" },
          checksum: { type: String, default: "" },
          capturedAt: { type: Date, default: Date.now },
        },
      ],
      limitations: { type: [String], default: [] },
      integrity: {
        sourceFingerprint: { type: String, default: "" },
        verifiedAt: { type: Date, default: null },
      },
    },
    aiAnalysis: {
      status: {
        type: String,
        enum: ["pending", "completed", "failed", "skipped"],
        default: "pending",
      },
      summary: { type: String, default: "" },
      alignmentScore: { type: Number, default: null },
      confidence: {
        type: String,
        enum: ["high", "medium", "low", "pending"],
        default: "pending",
      },
      criterionSuggestions: [
        {
          criterionName: { type: String, default: "" },
          suggestedScore: { type: Number, default: 0 },
          maxScore: { type: Number, default: 10 },
          reasoning: { type: String, default: "" },
          confidence: { type: String, default: "medium" },
          evidenceReferences: { type: [String], default: [] },
          limitations: { type: String, default: "" },
        },
      ],
      observedStrengths: { type: [String], default: [] },
      observedRisks: { type: [String], default: [] },
      limitationsAndMissingEvidence: { type: [String], default: [] },
      analyzedAt: { type: Date, default: null },
      error: { type: String, default: "" },
    },
    logs: [
      {
        timestamp: { type: Date, default: Date.now },
        stage: { type: String, default: "" },
        level: {
          type: String,
          enum: ["info", "warn", "error", "debug"],
          default: "info",
        },
        message: { type: String, default: "" },
      },
    ],
    logCount: {
      type: Number,
      default: 0,
    },
    failureReason: {
      type: String,
      default: "",
    },
    attemptNumber: {
      type: Number,
      default: 1,
    },
    previousJob: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ExecutionJob",
      default: null,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    durationMs: {
      type: Number,
      default: 0,
    },
    cancellationRequested: {
      type: Boolean,
      default: false,
    },
    workerId: {
      type: String,
      default: "",
    },
    resourceUsage: {
      peakMemoryMb: { type: Number, default: 0 },
      cpuPercent: { type: Number, default: 0 },
    },
  },
  {
    timestamps: true,
  }
);

// Compound indexes for optimal query performance
executionJobSchema.index({ submission: 1, createdAt: -1 });
executionJobSchema.index({ hackathon: 1, round: 1, team: 1 });
executionJobSchema.index({ judge: 1, createdAt: -1 });
executionJobSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model("ExecutionJob", executionJobSchema);

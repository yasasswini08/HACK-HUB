// =============================================
//      HackHub AI — Submission Model
// =============================================
// This file defines the schema for a project
// submission made by a Team in a Hackathon.
//
// Key design decisions:
//   - One Submission per Team per Hackathon
//     (enforced by compound unique index)
//   - Submission is owned by a Team, not an individual
//   - submittedBy records WHICH team member submitted
//   - Evaluation data (scores, remarks) lives in
//     AIReport and Judgment — NOT here
//   - Submission is purely project delivery data
//
// Relationships:
//   hackathon   → ref: Hackathon (parent container)
//   team        → ref: Team (the submitting team)
//   submittedBy → ref: User (the student who submitted)
//
// Lifecycle:
//   "draft"     → Team saved but has not officially submitted
//   "submitted" → Team has locked in their final submission
//
// Submission is allowed ONLY when:
//   hackathon.teamsFormed     === true
//   hackathon.submissionStatus === "open"
//   hackathon.status          === "ongoing"
//   current date              <= hackathon.submissionDeadline
// =============================================

const mongoose = require("mongoose");

const submissionSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // hackathon: The Hackathon this submission
    // belongs to.
    //
    // Used to:
    //   - Scope all queries to the correct event
    //   - Verify submission rules (status, deadline)
    //   - Link AIReports and Judgments back to this
    // ------------------------------------------
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    // ------------------------------------------
    // team: The Team making this submission.
    //
    // A Submission belongs to a Team, not an
    // individual student. This is because:
    //   - The whole team develops together
    //   - AI evaluation scores the team's work
    //   - Judge decisions are made per team
    //
    // The compound index (hackathon + team) ensures
    // only ONE submission exists per team per hackathon.
    // ------------------------------------------
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: [true, "Team is required"],
    },

    // ------------------------------------------
    // round: The current/active ReviewRound this
    // top-level submission snapshot reflects.
    // ------------------------------------------
    round: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      default: null,
    },

    roundNumber: {
      type: Number,
      default: 1,
    },

    // ------------------------------------------
    // roundSubmissions: Historical & multi-round records
    // ------------------------------------------
    roundSubmissions: [
      {
        round: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "ReviewRound",
        },
        roundNumber: {
          type: Number,
          required: true,
        },
        title: {
          type: String,
          default: "",
        },
        description: {
          type: String,
          default: "",
        },
        githubLink: {
          type: String,
          default: "",
        },
        branch: {
          type: String,
          default: "",
        },
        commitSha: {
          type: String,
          default: "",
        },
        repoOwner: {
          type: String,
          default: "",
        },
        repoOwnerId: {
          type: String,
          default: "",
        },
        repoOwnerType: {
          type: String,
          default: "",
        },
        repoName: {
          type: String,
          default: "",
        },
        repoVisibility: {
          type: String,
          enum: ["public", "private", "unknown", ""],
          default: "",
        },
        repoVerified: {
          type: Boolean,
          default: false,
        },
        repoVerifiedAt: {
          type: Date,
          default: null,
        },
        repoVerificationNote: {
          type: String,
          default: "",
        },
        repoAccessMethod: {
          type: String,
          enum: ["public", "oauth", "unverified", ""],
          default: "",
        },
        ownershipVerified: {
          type: Boolean,
          default: false,
        },
        detectedProjectFiles: {
          type: [String],
          default: [],
        },
        repoInspection: {
          type: mongoose.Schema.Types.Mixed,
          default: null,
        },
        setupInstructions: {
          type: String,
          default: "",
        },
        envDocs: {
          type: String,
          default: "",
        },
        isImmutable: {
          type: Boolean,
          default: false,
        },
        demoLink: {
          type: String,
          default: "",
        },
        presentationLink: {
          type: String,
          default: "",
        },
        videoLink: {
          type: String,
          default: "",
        },
        problemStatementText: {
          type: String,
          default: "",
        },
        proposedSolution: {
          type: String,
          default: "",
        },
        coreInnovation: {
          type: String,
          default: "",
        },
        expectedImpact: {
          type: String,
          default: "",
        },
        pitchDeckUrl: {
          type: String,
          default: "",
        },
        ideaDocumentUrl: {
          type: String,
          default: "",
        },
        architectureDocumentUrl: {
          type: String,
          default: "",
        },
        implementationApproach: {
          type: String,
          default: "",
        },
        techStack: {
          type: [String],
          default: [],
        },
        modelDetails: {
          type: String,
          default: "",
        },
        attachments: [
          {
            name: { type: String, trim: true },
            url: { type: String, trim: true },
          },
        ],
        status: {
          type: String,
          enum: ["draft", "submitted", "evaluated", "disqualified"],
          default: "draft",
        },
        qualificationStatus: {
          type: String,
          enum: ["pending", "qualified", "not_qualified", "hold", "disqualified"],
          default: "pending",
        },
        version: {
          type: Number,
          default: 1,
        },
        submissionAttemptCount: {
          type: Number,
          default: 0,
        },
        referenceId: {
          type: String,
          default: "",
        },
        contentHash: {
          type: String,
          default: "",
        },
        approvalStatus: {
          type: String,
          enum: ["draft", "awaiting_approval", "approved", "rejected", "invalidated", "submitted", "revoked"],
          default: "draft",
        },
        presentationFile: {
          type: mongoose.Schema.Types.Mixed,
          default: null,
        },
        supportingDocuments: {
          type: [mongoose.Schema.Types.Mixed],
          default: [],
        },
        externalReferences: {
          type: [mongoose.Schema.Types.Mixed],
          default: [],
        },
        submittedAt: {
          type: Date,
          default: null,
        },
        submittedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
      },
    ],

    // ------------------------------------------
    // submittedBy: The specific student (team member)
    // who performed the submission action.
    //
    // Any registered member of the team can submit
    // or update on behalf of the team.
    //
    // This is used for:
    //   - Audit trail (who last submitted/edited)
    //   - Accountability in dispute resolution
    // ------------------------------------------
    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Submitting user is required"],
    },

    // ------------------------------------------
    // title: The name of the project being submitted.
    // Example: "EcoTrack — AI-Powered Carbon Footprint Monitor"
    // ------------------------------------------
    title: {
      type: String,
      required: [true, "Project title is required"],
      trim: true,
    },

    // ------------------------------------------
    // description: A detailed description of the
    // project — what it does, how it works, and
    // the problem it solves.
    //
    // This is the primary content the AI evaluation
    // engine and Judge read during assessment.
    // ------------------------------------------
    description: {
      type: String,
      required: false,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // githubLink: URL to the project's source code
    // repository on GitHub (or any public git host).
    //
    // Used by the AI evaluation engine to assess
    // code quality and project structure.
    // Not required — some teams may have private repos.
    // ------------------------------------------
    githubLink: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // demoLink: URL to a live hosted demo of
    // the project.
    // Example: "https://ecotrack.vercel.app"
    //
    // Optional — not all teams will have a live demo.
    // ------------------------------------------
    demoLink: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // presentationLink: URL to the team's slide deck
    // or presentation file.
    // Example: Google Slides, Canva, or PowerPoint link.
    //
    // Used during Presentation and Demo review rounds.
    // ------------------------------------------
    presentationLink: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // videoLink: URL to a demo video or walkthrough
    // of the project.
    // Example: YouTube, Loom, or Google Drive link.
    //
    // Used during review rounds that require a
    // video demonstration instead of a live session.
    // ------------------------------------------
    videoLink: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // attachments: Array of additional files or
    // documents the team wants to include.
    //
    // Each attachment is an object with:
    //   name → display label for the file
    //   url  → link to the hosted file
    //           (e.g., Google Drive, Dropbox, S3)
    //
    // Examples:
    //   - Project report (PDF)
    //   - Architecture diagram (PNG)
    //   - Research paper (PDF)
    //   - Database schema (image)
    //
    // Stored as an array to support multiple files.
    // Default is an empty array.
    // ------------------------------------------
    attachments: [
      {
        name: {
          type: String,
          trim: true,
        },
        url: {
          type: String,
          trim: true,
        },
      },
    ],

    // ------------------------------------------
    // Round 1 Idea Submission & Extended Fields
    // ------------------------------------------
    problemStatementText: {
      type: String,
      trim: true,
      default: "",
    },

    proposedSolution: {
      type: String,
      trim: true,
      default: "",
    },

    coreInnovation: {
      type: String,
      trim: true,
      default: "",
    },

    expectedImpact: {
      type: String,
      trim: true,
      default: "",
    },

    pitchDeckUrl: {
      type: String,
      trim: true,
      default: "",
    },

    ideaDocumentUrl: {
      type: String,
      trim: true,
      default: "",
    },

    architectureDocumentUrl: {
      type: String,
      trim: true,
      default: "",
    },

    implementationApproach: {
      type: String,
      trim: true,
      default: "",
    },

    techStack: {
      type: [String],
      default: [],
    },

    modelDetails: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // PPT/PDF-First Presentation & Supporting Documents
    // ------------------------------------------
    presentationFile: {
      fileId: { type: String, trim: true, default: "" },
      originalName: { type: String, trim: true, default: "" },
      storedName: { type: String, trim: true, default: "" },
      storageProvider: { type: String, enum: ["local", "tigris"], default: "local" },
      storageBucket: { type: String, trim: true, default: "" },
      storageRegion: { type: String, trim: true, default: "" },
      storageKey: { type: String, trim: true, default: "" },
      etag: { type: String, trim: true, default: "" },
      previewStoragePrefix: { type: String, trim: true, default: "" },
      storageStatus: { type: String, enum: ["stored", "deleting", "missing"], default: "stored" },
      mimeType: { type: String, trim: true, default: "" },
      fileType: { type: String, enum: ["", "ppt", "pptx", "pdf"], default: "" },
      sizeBytes: { type: Number, default: 0 },
      sha256: { type: String, trim: true, default: "" },
      uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      uploadedAt: { type: Date, default: null },
      documentVersion: { type: Number, default: 1 },
      uploadedByName: { type: String, trim: true, default: "" },
      preview: { type: mongoose.Schema.Types.Mixed, default: null },
      extraction: {
        status: {
          type: String,
          enum: ["pending", "completed", "partial", "failed", "unsupported_ocr"],
          default: "pending",
        },
        pageCount: { type: Number, default: 0 },
        charCount: { type: Number, default: 0 },
        slideTitles: { type: [String], default: [] },
        extractedText: { type: String, default: "" },
        extractedPreview: { type: String, default: "" },
        notesIncluded: { type: Boolean, default: false },
        ocrRequired: { type: Boolean, default: false },
        ocrAttempted: { type: Boolean, default: false },
        ocrStatus: {
          type: String,
          enum: [
            "not_needed",
            "ocr_completed",
            "ocr_partial",
            "ocr_failed",
            "ocr_disabled",
            "ocr_unavailable",
            "ocr_timeout",
            "ocr_rate_limited",
            "unsupported_language",
            "",
          ],
          default: "",
        },
        ocrProvider: { type: String, default: "" },
        ocrModel: { type: String, default: "" },
        pagesRequiringOcr: { type: [Number], default: [] },
        pagesProcessedWithOcr: { type: [Number], default: [] },
        pagesFailedOcr: { type: [Number], default: [] },
        ocrSummary: { type: mongoose.Schema.Types.Mixed, default: null },
        ocrTelemetry: { type: mongoose.Schema.Types.Mixed, default: null },
        extractionAttemptId: { type: String, default: "" },
        extractionDurationMs: { type: Number, default: 0 },
        slides: { type: [mongoose.Schema.Types.Mixed], default: [] },
        missingSections: { type: [String], default: [] },
        extractionVersion: { type: String, default: "doc-intel-v2.0" },
        extractorSource: { type: String, default: "" },
        structuredMetadata: { type: Boolean, default: false },
        retryCount: { type: Number, default: 0 },
        failureCode: { type: String, default: "" },
        recoverable: { type: Boolean, default: null },
        archiveStats: { type: mongoose.Schema.Types.Mixed, default: null },
        warnings: { type: [String], default: [] },
        errors: { type: [String], default: [] },
        processedAt: { type: Date, default: null },
      },
    },

    supportingDocuments: [
      {
        fileId: { type: String, trim: true, required: true },
        originalName: { type: String, trim: true, required: true },
        storedName: { type: String, trim: true, required: true },
        storageProvider: { type: String, enum: ["local", "tigris"], default: "local" },
        storageBucket: { type: String, trim: true, default: "" },
        storageRegion: { type: String, trim: true, default: "" },
        storageKey: { type: String, trim: true, default: "" },
        etag: { type: String, trim: true, default: "" },
        previewStoragePrefix: { type: String, trim: true, default: "" },
        storageStatus: { type: String, enum: ["stored", "deleting", "missing"], default: "stored" },
        mimeType: { type: String, trim: true, default: "" },
        fileType: { type: String, trim: true, default: "" },
        category: {
          type: String,
          enum: [
            "architecture_diagram",
            "technical_design",
            "research_document",
            "supporting_reference",
            "other",
          ],
          default: "supporting_reference",
        },
        sizeBytes: { type: Number, default: 0 },
        sha256: { type: String, trim: true, default: "" },
        uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        uploadedAt: { type: Date, default: Date.now },
        documentVersion: { type: Number, default: 1 },
        uploadedByName: { type: String, trim: true, default: "" },
        preview: { type: mongoose.Schema.Types.Mixed, default: null },
      },
    ],

    externalReferences: [
      {
        label: { type: String, trim: true, default: "" },
        url: { type: String, trim: true, default: "" },
        category: { type: String, trim: true, default: "reference" },
      },
    ],

    referenceId: {
      type: String,
      trim: true,
      default: "",
    },

    contentHash: {
      type: String,
      trim: true,
      default: "",
    },

    approvalStatus: {
      type: String,
      enum: ["draft", "awaiting_approval", "approved", "rejected", "invalidated", "submitted", "revoked"],
      default: "draft",
    },

    submissionLock: {
      type: Boolean,
      default: false,
    },

    // ------------------------------------------
    // status: The current state of this submission.
    //
    //   "draft"     → Team has saved their work but
    //                 has not officially submitted yet.
    //                 The team can still edit all fields.
    //                 This is the default state on creation.
    //
    //   "submitted" → Team has locked in their final
    //                 submission. The submission is now
    //                 visible to Judges and the AI engine.
    //                 Editing is only allowed while
    //                 submissionStatus === "open" on
    //                 the parent hackathon.
    //
    // NOTE: Evaluation data (scores, AI recommendations,
    // judge decisions) is NEVER stored here.
    // Those live in AIReport and Judgment models.
    // ------------------------------------------
    status: {
      type: String,
      enum: [
        "draft",
        "submitted",
        "screening",
        "originality_review",
        "advanced_to_judging",
        "eliminated",
        "judge_review",
        "evaluated",
        "finalist",
        "winner",
        "not_selected",
        "disqualified",
      ],
      default: "draft",
    },

    eliminationReason: {
      type: String,
      default: "",
    },

    organizerDecision: {
      type: String,
      enum: ["pending", "advance", "manual_review", "hold", "eliminate", "disqualify"],
      default: "pending",
    },

    // ------------------------------------------
    // submittedAt: The exact date and time when the
    // team officially submitted (status → "submitted").
    //
    // Separate from createdAt because a team may
    // save a draft (createdAt) days before they
    // officially submit (submittedAt).
    //
    // Null until the team sets status to "submitted".
    // ------------------------------------------
    submittedAt: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // version: An incrementing counter that tracks
    // how many times this submission has been edited.
    //
    // Starts at 1 when the draft is first created.
    // Incremented by 1 on EVERY successful update
    // (including both draft edits and final submit).
    //
    // Example:
    //   Draft created       → version = 1
    //   Team edits links    → version = 2
    //   Team updates desc   → version = 3
    //   Team hits "Submit"  → version = 4
    //
    // Benefits:
    //   - Audit trail: "This submission was edited 3 times"
    //   - Dispute resolution: "I didn't change that file"
    //   - Dashboard display: show edit history count
    //   - Future extension: version-history system
    //
    // Managed entirely by submissionService.js —
    // never set manually by the client.
    // ------------------------------------------
    version: {
      type: Number,
      default: 1,
    },

  },

  // ------------------------------------------
  // Timestamps: Mongoose auto-adds:
  //   createdAt → when the draft was first saved
  //   updatedAt → when the submission was last edited
  // ------------------------------------------
  { timestamps: true }
);


// =============================================
// Compound Unique Index
// =============================================
// Ensures that the COMBINATION of (hackathon, team)
// is unique across the "submissions" collection.
//
// This means:
//   Team A + Hackathon X → FIRST submission  ✅ Allowed
//   Team A + Hackathon X → SECOND submission ❌ MongoDB blocks it
//   Team B + Hackathon X → Submission        ✅ Allowed (different team)
//   Team A + Hackathon Y → Submission        ✅ Allowed (different hackathon)
//
// One team can only have ONE submission per hackathon.
// If a team wants to update, they edit the existing
// document — not create a new one.
submissionSchema.index({ hackathon: 1, team: 1 }, { unique: true });


// Create and export the Submission model.
// MongoDB collection will be named "submissions".
const Submission = mongoose.model("Submission", submissionSchema);

module.exports = Submission;

// =============================================
//      HackHub AI — Hackathon Model
// =============================================
// This file defines the schema for a Hackathon.
// A Hackathon is the top-level container for the
// entire workflow:
//   Hackathon → Registrations → Teams
//   → Submissions → Review Rounds → AI Reports
//   → Judge Decisions → Final Results
//
// Ownership and responsibilities:
//   organizer      → Creates and manages this hackathon.
//                    Opens/closes registrations.
//                    Assigns judges.
//                    Triggers AI team formation.
//   assignedJudges → Judges who can create review rounds
//                    and evaluate submissions for this hackathon.
//                    Assigned by the organizer.
//
// Only an Organizer can create a Hackathon.
// Only Judges assigned to this hackathon can evaluate it.
// =============================================

const mongoose = require("mongoose");

const hackathonSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // title: The name of the hackathon
    // Example: "National AI Innovation Hackathon 2024"
    // ------------------------------------------
    title: {
      type: String,
      required: [true, "Hackathon title is required"],
      trim: true,
    },

    // ------------------------------------------
    // problemStatement: DEPRECATED — legacy free-text
    // theme field from the original single-problem
    // hackathon model.
    //
    // Hackathon creation no longer requires a problem
    // statement (see spec: "Dynamic Problem Statement
    // Management"). Problems now live in the dedicated
    // ProblemStatement bank and are associated with a
    // hackathon via ProblemStatement.hackathons, then
    // assigned to teams via ProblemAllocation.
    //
    // Kept optional (not required) so:
    //   - Existing hackathons/documents remain valid
    //   - Organizers can still set an overall theme/
    //     description if they want, without it acting
    //     as the actual per-team problem
    // ------------------------------------------
    problemStatement: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // description: General event overview/theme,
    // shown on hackathon listing/detail pages. This is
    // NOT a problem participants must solve — it's the
    // umbrella description of the event itself (e.g.
    // "A 48-hour hackathon for early-career developers
    // to build with AI"). Actual problems participants
    // solve live in the Problem Bank (see
    // models/ProblemStatement.js) and are assigned per
    // team via ProblemAllocation — never captured here.
    // ------------------------------------------
    description: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // rules: The rules participants must follow.
    // Stored as an array of rule strings so each
    // rule can be displayed as a bullet point.
    // ------------------------------------------
    rules: {
      type: [String],
      default: [],
    },

    // ------------------------------------------
    // resources: Links, datasets, starter repos,
    // and documentation supplied by the organizer.
    // ------------------------------------------
    resources: [
      {
        title: { type: String, trim: true, required: true },
        description: { type: String, trim: true, default: "" },
        url: { type: String, trim: true, required: true },
        type: {
          type: String,
          enum: ["documentation", "api", "dataset", "starter_repo", "tutorial", "template", "guideline", "link"],
          default: "link",
        },
      },
    ],

    // ------------------------------------------
    // minTeamSize / maxTeamSize:
    // Allowed range of students per team.
    // AI uses these limits during team formation.
    // ------------------------------------------
    minTeamSize: {
      type: Number,
      required: [true, "Minimum team size is required"],
      default: 2,
    },

    maxTeamSize: {
      type: Number,
      required: [true, "Maximum team size is required"],
      default: 4,
    },

    // ------------------------------------------
    // maxRegistrations: Maximum number of students
    // allowed to register for this hackathon.
    // Set by the Organizer when creating or updating
    // the hackathon.
    // Once registrationCount reaches this number,
    // registrationStatus is automatically set to "full".
    // ------------------------------------------
    maxRegistrations: {
      type: Number,
      required: [true, "Maximum registrations is required"],
      min: [1, "Maximum registrations must be at least 1"],
    },

    // ------------------------------------------
    // registrationCount: Running count of students
    // who have successfully registered.
    // This is managed automatically by the system:
    //   +1 when a student registers
    //   -1 when a student withdraws
    // The Organizer should NOT set this manually.
    // ------------------------------------------
    registrationCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // ------------------------------------------
    // registrationStartAt: The date/time registration
    // OPENS. Before this moment, students cannot
    // register at all — enforced server-side, not just
    // hidden in the UI (spec Part D: "Registration Date/
    // Time Logic").
    //
    // Nullable for backward compatibility with hackathons
    // created before this field existed — see
    // utils/registrationTiming.js for how a null value is
    // handled (treated as "already started", preserving
    // old behavior for those legacy documents only).
    // New hackathons should always set this.
    // ------------------------------------------
    registrationStartAt: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // registrationDeadline: The date/time registration
    // CLOSES. After this, no new registrations are
    // accepted. Together with registrationStartAt, this
    // defines the registration window — a separate
    // concept from the hackathon's own start/end
    // (hackathonStart/hackathonEnd below), which control
    // the actual building/coding period.
    // ------------------------------------------
    registrationDeadline: {
      type: Date,
      required: [true, "Registration deadline is required"],
    },

    // ------------------------------------------
    // registrationOverride: Manual organizer control
    // layered on top of the schedule-driven status.
    //   "none"         → status follows the configured
    //                    schedule automatically
    //   "closed_early" → organizer force-closed
    //                    registration before
    //                    registrationDeadline arrived;
    //                    clearing this (back to "none")
    //                    re-opens it, but ONLY if still
    //                    within the scheduled window
    // Registration can never be forced open before
    // registrationStartAt or after registrationDeadline —
    // the override can only ever make things MORE
    // restrictive than the schedule, never less.
    // ------------------------------------------
    registrationOverride: {
      type: String,
      enum: ["none", "closed_early"],
      default: "none",
    },

    // ------------------------------------------
    // submissionDeadline: DEPRECATED — submission
    // availability is now controlled per-round by
    // the organizer via ReviewRound.submissionStatus.
    // Kept optional for backward compatibility with
    // existing hackathons that have this field set.
    // New hackathons should NOT set this.
    // ------------------------------------------
    submissionDeadline: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // numberOfRounds: How many review rounds this
    // hackathon will have. Auto-set by hackathon
    // type selection during creation. Judges use
    // this as a target when creating ReviewRound
    // documents.
    // ------------------------------------------
    numberOfRounds: {
      type: Number,
      default: 1,
    },

    // ------------------------------------------
    // hackathonType: Full-stack, Frontend, Model, Backend, or Custom
    // ------------------------------------------
    hackathonType: {
      type: String,
      enum: ["full_stack", "frontend", "model", "backend", "custom"],
      default: "full_stack",
    },

    // ------------------------------------------
    // deliveryMode: Online, Offline, or Hybrid
    // ------------------------------------------
    deliveryMode: {
      type: String,
      enum: ["online", "offline", "hybrid"],
      default: "online",
    },

    // ------------------------------------------
    // evaluationStrategy: Manual, AI-Assisted, or Hybrid
    // ------------------------------------------
    evaluationStrategy: {
      type: String,
      enum: ["manual", "ai_assisted", "hybrid"],
      default: "ai_assisted",
    },

    // ------------------------------------------
    // venue / physicalEventDetails: Physical venue and instructions
    // Stored and displayed for Offline and Hybrid hackathons
    // ------------------------------------------
    venue: {
      type: String,
      trim: true,
      default: "",
    },
    physicalEventDetails: {
      venueName: { type: String, trim: true, default: "" },
      address: { type: String, trim: true, default: "" },
      city: { type: String, trim: true, default: "" },
      instructions: { type: String, trim: true, default: "" },
    },

    timezone: {
      type: String,
      trim: true,
      default: "Asia/Kolkata",
    },


    // ------------------------------------------
    // status: DEPRECATED coarse lifecycle marker kept
    // for backward compatibility with existing code
    // (submission window checks, older dashboards, etc).
    //
    // New code should read/write `lifecycleStage`
    // instead, which supports the full flexible
    // lifecycle described below. `status` is kept in
    // sync with `lifecycleStage` by the lifecycle
    // service whenever a stage transition occurs, so
    // both fields stay coherent.
    // ------------------------------------------
    status: {
      type: String,
      enum: ["upcoming", "open", "ongoing", "reviewing", "completed"],
      default: "upcoming",
    },

    // ------------------------------------------
    // lifecycleStage: The organizer-controlled,
    // non-hardcoded lifecycle position of this
    // hackathon (spec: "Flexible Hackathon Lifecycle").
    //
    // Unlike `status`, transitions are NOT strictly
    // forward-only — safe backward transitions (e.g.
    // reopening registration) are permitted by the
    // lifecycle service, while dangerous ones (e.g.
    // Evaluation → Registration Open) are blocked.
    // See services/lifecycleService (Phase 5) for the
    // transition rules; this field is the source of
    // truth the service reads/writes.
    //
    //   draft                → being configured, not public
    //   registration_open    → students can register
    //   registration_closed  → registration window ended
    //   team_finalization    → organizer finalizing manual/
    //                          AI-formed teams
    //   problem_allocation   → allocation preview/confirm
    //   hackathon_active     → building phase, timer running
    //   evaluation           → one or more rounds in progress
    //   results              → qualification/results computed
    //   completed            → hackathon fully closed
    // ------------------------------------------
    lifecycleStage: {
      type: String,
      enum: [
        "created",
        "draft",
        "registration_open",
        "registration_closed",
        "team_finalization",
        "hackathon_active",
        "problem_allocation",
        "round_1",
        "round_2",
        "round_3",
        "evaluation",
        "results",
        "completed",
      ],
      default: "draft",
    },

    // ------------------------------------------
    // lifecycleStageEnteredAt: When the current
    // lifecycleStage began. Combined with the
    // relevant deadline field, this drives the
    // server-authoritative countdown timers (spec:
    // "Hackathon Timer" — client clock is never the
    // source of truth).
    // ------------------------------------------
    lifecycleStageEnteredAt: {
      type: Date,
      default: Date.now,
    },

    // ------------------------------------------
    // hackathonStart / hackathonEnd: The actual
    // building-phase window (distinct from the
    // registration/submission deadlines below),
    // used to drive the "HACKATHON STARTS IN" /
    // "HACKATHON IN PROGRESS" timer.
    // ------------------------------------------
    hackathonStart: {
      type: Date,
      default: null,
    },
    hackathonEnd: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // actualStartedAt: Timestamp when the hackathon
    // was actually transitioned into hackathon_active.
    // Distinct from hackathonStart (the scheduled start
    // time), this records the real-world activation
    // time (e.g. early activation by organizer).
    // ------------------------------------------
    actualStartedAt: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // registrationFee: Amount the organizer requires
    // per team/participant to complete registration.
    // 0 means the hackathon is free — in that case the
    // registration wizard skips the payment step.
    // ------------------------------------------
    registrationFee: {
      type: Number,
      default: 0,
      min: [0, "Registration fee cannot be negative"],
    },

    // ------------------------------------------
    // paymentConfig: How the organizer wants students
    // to pay the registration fee. Since a real payment
    // gateway may not be available, HackHub AI supports
    // an honest manual verification workflow (spec:
    // "PAYMENT") — QR code + UPI/bank reference + UTR
    // entry, verified manually by the organizer.
    // ------------------------------------------
    paymentConfig: {
      upiId: { type: String, trim: true, default: "" },
      qrCodeUrl: { type: String, trim: true, default: "" },
      instructions: { type: String, trim: true, default: "" },
      accountDetails: { type: String, trim: true, default: "" },
    },

    // ------------------------------------------
    // teamFormationModes: Which team-formation paths
    // (spec section 6) this hackathon accepts.
    // Organizer can allow one or both.
    //   "existing_team" → students bring their own team
    //   "individual_ai" → students register solo, AI
    //                     forms balanced teams later
    // ------------------------------------------
    teamFormationModes: {
      type: [String],
      enum: ["existing_team", "individual_ai"],
      default: ["existing_team", "individual_ai"],
    },

    // ------------------------------------------
    // problemAllocationStrategy: How problems are
    // matched to finalized teams (spec: "Dynamic
    // Problem Allocation"). Never applied silently —
    // always produces a ProblemAllocation preview that
    // the organizer must confirm.
    // ------------------------------------------
    problemAllocationStrategy: {
      type: String,
      enum: ["random", "skill_based", "preference_based", "ai_powered"],
      default: "ai_powered",
    },

    // ------------------------------------------
    // problemEvaluationStrategy: How allocated
    // problems are evaluated. Separate from
    // problemAllocationStrategy (which controls
    // distribution). This determines the evaluation
    // approach:
    //   "ai_only"    → Only AI scoring (per-round
    //                  aiWeightPercent defaults to 100)
    //   "judge_only" → Only human judge scoring
    //                  (humanWeightPercent defaults to 100)
    //   "hybrid"     → Both AI + judge with configurable
    //                  weights per round
    //
    // Integrates with the existing per-round
    // humanWeightPercent/aiWeightPercent system on
    // ReviewRound. The strategy sets the default
    // approach; individual rounds can override.
    // ------------------------------------------
    problemEvaluationStrategy: {
      type: String,
      enum: ["ai_only", "judge_only", "hybrid"],
      default: "hybrid",
    },

    // ------------------------------------------
    // problemAllocationStatus: Mirrors the state of
    // the hackathon's active ProblemAllocation document
    // for fast dashboard checks without an extra query.
    //   "not_started" → no allocation run yet
    //   "previewed"   → a preview exists, awaiting confirm
    //   "confirmed"   → organizer confirmed; problems published
    // ------------------------------------------
    problemAllocationStatus: {
      type: String,
      enum: ["not_started", "previewed", "confirmed"],
      default: "not_started",
    },

    // ------------------------------------------
    // registrationStatus: Whether students can
    // currently register — DERIVED from
    // registrationStartAt / registrationDeadline /
    // registrationOverride / registrationCount, not
    // manually toggled by the organizer (spec Part D:
    // "Organizer should NOT have to manually 'open'
    // registration").
    //
    // The stored value here is a cache, kept fresh by
    // utils/registrationTiming.syncRegistrationStatus()
    // whenever a hackathon is read for a registration
    // decision or returned from the API — but the
    // AUTHORITATIVE check always recomputes live from
    // the fields above at the moment of the request, so
    // a stale cached value here can never incorrectly
    // let a registration through (see
    // services/registrationWizardService.js and
    // controllers/registrationController.js).
    //
    //   "scheduled" → registrationStartAt hasn't arrived yet
    //   "open"      → within [registrationStartAt, registrationDeadline]
    //                 and not overridden closed
    //   "closed"    → past registrationDeadline, or
    //                 organizer force-closed early
    //   "full"      → registrationCount reached maxRegistrations
    //                 (takes priority over the schedule)
    // ------------------------------------------
    registrationStatus: {
      type: String,
      enum: ["scheduled", "open", "closed", "full"],
      default: "scheduled",
    },

    // ------------------------------------------
    // submissionStatus: Controls whether teams can
    // currently submit or update their project.
    // Separate from hackathon.status because the
    // submission window is a sub-phase of "ongoing".
    //
    // Workflow inside "ongoing":
    //   1. teamsFormed → false (default)
    //   2. Organizer triggers AI formation
    //   3. teamsFormed → true
    //   4. Organizer verifies teams
    //   5. Organizer opens submissions  → "open"
    //   6. Teams upload/edit projects
    //   7. Organizer closes submissions → "closed"
    //   8. Hackathon moves to "reviewing"
    //
    //   "open"   → Teams can create and update submissions
    //   "closed" → Submissions are locked (no new or edited)
    //
    // Without this field, teams could submit immediately
    // after formation before the Organizer is ready.
    // Default is "closed" — Organizer opens it explicitly.
    //
    // Set by Organizer via:
    //   PATCH /api/hackathons/:id/submission-status
    // ------------------------------------------
    submissionStatus: {
      type: String,
      enum: ["open", "closed"],
      default: "closed",
    },

    // ------------------------------------------
    // organizer: Reference to the User (with role
    // "organizer") who created this hackathon.
    // Replaces the old "createdBy" field.
    //
    // This is used for:
    //   - Ownership checks (only this organizer can
    //     update/delete/manage this hackathon)
    //   - Displaying organizer info on the frontend
    //
    // ref: "User" enables .populate("organizer") to
    // expand the ObjectId into the full user document.
    // ------------------------------------------
    organizer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Organizer is required"],
    },

    // ------------------------------------------
    // teamsFormed: Boolean flag that records whether
    // the AI team formation has been successfully
    // completed for this hackathon.
    //
    // Set to true by teamFormationService after all
    // Team documents are created and all Registration
    // documents are updated with their team reference.
    //
    // Benefits of storing this on the Hackathon:
    //   - O(1) dashboard check: "Have teams been formed?"
    //     (no need to COUNT Team documents each time)
    //   - Easy frontend display: "Teams Formed: Yes / No"
    //   - Controller can guard against re-triggering
    //     formation without an expensive DB scan
    // ------------------------------------------
    teamsFormed: {
      type: Boolean,
      default: false,
    },

    // ------------------------------------------
    // assignedJudges: List of Judges assigned to
    // evaluate submissions for this hackathon.
    // Set by the Organizer via the assign-judges API.
    //
    // Rules:
    //   - Only users with role "judge" can be assigned
    //   - A judge can only access a hackathon if their
    //     _id appears in this array
    //   - Multiple judges can be assigned to one hackathon
    //
    // Stored as an array of ObjectIds referencing User.
    // ------------------------------------------
    assignedJudges: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    // ------------------------------------------
    // currentReviewRound: A reference to the
    // ReviewRound document that is currently active.
    //
    // Set by reviewRoundController when a Judge
    // activates a round (status → "active").
    // Reset to null when the round is completed.
    //
    // Benefits:
    //   - O(1) lookup: "What round are we on?"
    //     No need to search ReviewRound collection
    //     every time for status === "active".
    //   - Dashboard display: "Current Round: Round 2"
    //   - Simplifies AI evaluation trigger — the
    //     service reads this directly from the hackathon
    //     instead of querying for the active round.
    //   - Judge workflow — quick access to the active
    //     round's evaluation criteria and deadlines.
    //
    // null = no round is currently active
    //        (either no rounds started yet, or last
    //         round completed and results published)
    // ------------------------------------------
    currentReviewRound: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      default: null,
    },

    // ------------------------------------------
    // reviewRoundsCreated: Running count of how many
    // ReviewRound documents have been created for
    // this hackathon.
    //
    // Incremented by reviewRoundService every time
    // a new round is created.
    //
    // Benefits:
    //   - Enforces numberOfRounds limit:
    //       reviewRoundsCreated < numberOfRounds
    //       before allowing a new round to be created
    //   - Dashboard: "2 of 3 rounds completed"
    //   - No need to COUNT ReviewRound documents
    //     each time to check the limit
    //
    // Starts at 0. Max is hackathon.numberOfRounds.
    // ------------------------------------------
    reviewRoundsCreated: {
      type: Number,
      default: 0,
    },

    // ------------------------------------------
    // submissionConfig: Configurable submission
    // rules enforced server-side (title length,
    // allowed presentation formats, max file sizes).
    // ------------------------------------------
    submissionConfig: {
      maxTitleLength: { type: Number, default: 120, min: 20, max: 300 },
      maxFileSizeMb: { type: Number, default: 20, min: 1, max: 100 },
      allowedFileTypes: {
        type: [String],
        default: ["ppt", "pptx", "pdf"],
      },
      maxSupportingFiles: { type: Number, default: 5, min: 1, max: 20 },
      maxSupportingFileSizeMb: { type: Number, default: 15, min: 1, max: 50 },
    },
  },

  // Automatically adds createdAt and updatedAt fields
  { timestamps: true }
);

// Create and export the Hackathon model.
// MongoDB collection will be named "hackathons".
const Hackathon = mongoose.model("Hackathon", hackathonSchema);

module.exports = Hackathon;

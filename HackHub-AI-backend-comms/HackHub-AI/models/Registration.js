// =============================================
//      HackHub AI — Registration Model
// =============================================
// This file defines the schema for a student's
// registration in a hackathon.
//
// Key rules enforced by this model:
//   - One registration per student per hackathon
//     (enforced by compound unique index)
//   - Registration is always automatic — no approval step
//   - Status tracks whether the registration is
//     active or has been withdrawn by the student
//
// Relationships:
//   student   → ref: User  (must have role "student")
//   hackathon → ref: Hackathon
// =============================================

const mongoose = require("mongoose");

const registrationSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // student: The User who is registering.
    //
    // Must be a valid MongoDB ObjectId that
    // references a document in the "users" collection.
    //
    // The role check (must be "student") is enforced
    // in the controller, not here in the schema,
    // because schemas do not have access to other
    // collection data during validation.
    // ------------------------------------------
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Student is required"],
    },

    // ------------------------------------------
    // hackathon: The Hackathon the student is
    // registering for.
    //
    // References the "hackathons" collection.
    // Used to:
    //   - Check registration status and deadline
    //   - Increment/decrement registrationCount
    //   - Link the student to a specific event
    // ------------------------------------------
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    // ------------------------------------------
    // status: The current state of this registration.
    //
    // Extended for the multi-step registration wizard
    // (spec section 7). "Register" no longer immediately
    // creates a confirmed registration — a document is
    // created in "draft" as soon as the student starts
    // the wizard, and only reaches "registered" after
    // the final step.
    //
    //   "draft"           → Wizard in progress. Team
    //                       formation choice, team details,
    //                       and/or skills captured so far.
    //                       Not counted in hackathon
    //                       registrationCount yet.
    //
    //   "pending_payment" → Wizard data complete, fee > 0
    //                       and payment not yet submitted.
    //
    //   "payment_review"  → Student submitted a UTR/
    //                       transaction reference; awaiting
    //                       organizer verification (see
    //                       models/Payment.js).
    //
    //   "registered"      → Final step complete. Either the
    //                       fee was 0, or payment was
    //                       verified. This is the legacy
    //                       "successfully registered" state
    //                       and is what counts toward
    //                       hackathon.registrationCount.
    //
    //   "withdrawn"       → Student chose to leave before
    //                       the registration deadline.
    //
    //   "rejected"        → Organizer rejected the payment
    //                       and the student did not
    //                       resubmit in time (rare; mostly
    //                       registrations return to
    //                       pending_payment for resubmission
    //                       instead of being rejected).
    //
    // We keep withdrawn/rejected registrations in the
    // database (instead of deleting them) for a full audit
    // trail of who registered and what happened.
    // ------------------------------------------
    status: {
      type: String,
      enum: [
        "draft",
        "pending_payment",
        "payment_review",
        "registered",
        "withdrawn",
        "rejected",
      ],
      default: "draft",
    },

    // ------------------------------------------
    // currentStep: Which step of the registration
    // wizard the student has reached. Lets the frontend
    // resume an in-progress registration exactly where
    // the student left off (spec: "Preserve entered data
    // between steps").
    // ------------------------------------------
    currentStep: {
      type: String,
      enum: ["team_choice", "team_details", "members", "skills", "payment", "confirmation", "done"],
      default: "team_choice",
    },

    // ------------------------------------------
    // teamFormationMode: The student's answer to
    // "Do you already have a team?" (spec section 6).
    //   "existing_team" → student is building/joining a
    //                     manually-created team
    //   "individual"    → student registers solo; AI
    //                     forms their team later
    // null until the student picks one in the wizard.
    // ------------------------------------------
    teamFormationMode: {
      type: String,
      enum: ["existing_team", "individual", null],
      default: null,
    },

    // ------------------------------------------
    // Individual-mode preference capture (spec: "Capture:
    // Skills, Technology preferences, Domain interests,
    // Relevant preferences"). Stored per-registration
    // (not just on User) because a student's preferences
    // for one hackathon's domain may differ from another's.
    // Ignored/unused when teamFormationMode is
    // "existing_team".
    // ------------------------------------------
    skills: {
      type: [String],
      default: [],
    },
    technologyPreferences: {
      type: [String],
      default: [],
    },
    domainInterests: {
      type: [String],
      default: [],
    },
    preferredDomain: {
      type: String,
      trim: true,
      default: "",
    },
    experienceLevel: {
      type: String,
      enum: ["beginner", "intermediate", "advanced", ""],
      default: "beginner",
    },

    // ------------------------------------------
    // payment: Reference to this registration's Payment
    // record (models/Payment.js). Null when
    // hackathon.registrationFee is 0 — the wizard skips
    // the payment step entirely in that case.
    // ------------------------------------------
    payment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Payment",
      default: null,
    },

    // ------------------------------------------
    // confirmationEmail: Delivery tracking for the
    // registration confirmation email (spec section 10).
    // Email failure must never delete/invalidate a
    // successful registration — this just records status
    // for retry/logging.
    // ------------------------------------------
    confirmationEmail: {
      status: {
        type: String,
        enum: ["not_sent", "sent", "failed"],
        default: "not_sent",
      },
      sentAt: { type: Date, default: null },
      lastError: { type: String, default: "" },
      retryCount: { type: Number, default: 0 },
      messageId: { type: String, default: "" },
      provider: { type: String, default: "" },
    },

    // ------------------------------------------
    // registeredAt: The exact date and time when
    // the student successfully registered.
    //
    // Separate from createdAt (added by timestamps)
    // because in the future, a withdrawn student
    // could re-register — and createdAt would reflect
    // the document creation, not the re-registration.
    // registeredAt is explicitly set on each registration.
    // ------------------------------------------
    registeredAt: {
      type: Date,
      default: Date.now, // Automatically set to current time
    },

    // ------------------------------------------
    // withdrawnAt: The date and time when the student
    // withdrew from the hackathon.
    //
    // Only populated when status changes to "withdrawn".
    // Null by default (student has not withdrawn).
    // ------------------------------------------
    withdrawnAt: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // team: The Team document this student was
    // assigned to after AI team formation.
    //
    // Set by teamFormationService.js when the
    // Organizer triggers team formation.
    // Null until team formation has been completed.
    //
    // Used by:
    //   - Submission module: student submits on behalf
    //     of their team (reads reg.team to find teamId)
    //   - Notification module: sends team-formed
    //     notification to each team member
    // ------------------------------------------
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },

  },

  // ------------------------------------------
  // Schema Options
  // ------------------------------------------
  // timestamps: true → Mongoose automatically adds:
  //   createdAt → when this document was first created
  //   updatedAt → when this document was last modified
  { timestamps: true }
);


// =============================================
// Compound Unique Index
// =============================================
// This is the most important constraint in this schema.
//
// It ensures that the COMBINATION of (student, hackathon)
// is unique across the entire "registrations" collection.
//
// This means:
//   - One student can register for many hackathons ✅
//     (same student, different hackathon IDs)
//   - Many students can register for one hackathon ✅
//     (different student IDs, same hackathon)
//   - One student CANNOT register twice for the same hackathon ❌
//     (same student + same hackathon → MongoDB throws duplicate key error)
//
// The { unique: true } option tells MongoDB to create
// a unique index on this combination at the database level,
// making the check extremely fast and reliable even under
// concurrent requests.
registrationSchema.index({ student: 1, hackathon: 1 }, { unique: true });


// Create and export the Registration model.
// MongoDB collection will be named "registrations".
const Registration = mongoose.model("Registration", registrationSchema);

module.exports = Registration;

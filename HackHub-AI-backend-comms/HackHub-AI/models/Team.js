// =============================================
//      HackHub AI — Team Model
// =============================================
// This file defines the schema for a Team.
//
// A Team is created automatically by the AI team
// formation service (services/teamFormationService.js)
// after the Organizer triggers team formation.
//
// Teams are NEVER created manually by users.
// The system forms them by grouping registered
// students based on their skills, interests,
// preferred domain, and experience level.
//
// Relationships:
//   hackathon  → one Hackathon (parent container)
//   members[]  → multiple Users (all must have role "student")
//
// Lifecycle:
//   Formation → active → eliminated (if judge eliminates)
//                      → winner     (if judge selects as winner)
//
// One hackathon has many teams.
// One student belongs to exactly ONE team per hackathon.
// =============================================

const mongoose = require("mongoose");

const teamSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // hackathon: The hackathon this team belongs to.
    //
    // Every team is scoped to exactly one hackathon.
    // This is the primary link used to:
    //   - List all teams for a hackathon
    //   - Scope submissions, review rounds, and
    //     AI reports to the correct context
    //   - Prevent cross-hackathon data mixing
    // ------------------------------------------
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    // ------------------------------------------
    // teamNumber: A sequential integer identifier
    // for the team within its hackathon.
    //
    // Example: Team 1, Team 2, Team 3...
    //
    // Used to:
    //   - Generate default team names ("Team 1")
    //   - Display teams in a consistent order
    //   - Identify teams in the AI report and judgments
    //
    // Set by the team formation service based on
    // the order teams are created.
    // ------------------------------------------
    teamNumber: {
      type: Number,
      required: [true, "Team number is required"],
    },

    // ------------------------------------------
    // teamName: The display name for this team.
    //
    // Default: "Team {teamNumber}" (e.g., "Team 1")
    // Can be updated by the Organizer if needed.
    //
    // Stored as a trimmed string to avoid
    // whitespace inconsistencies.
    // ------------------------------------------
    teamName: {
      type: String,
      required: [true, "Team name is required"],
      trim: true,
    },

    // ------------------------------------------
    // members: Array of students in this team.
    //
    // Each element is an ObjectId referencing a
    // User document (with role "student").
    //
    // Rules:
    //   - Size must be between hackathon.minTeamSize
    //     and hackathon.maxTeamSize
    //   - A student can only appear in ONE team
    //     per hackathon (enforced in the service)
    //   - Members are finalized during team formation
    //     and locked after that
    //
    // Use .populate("members", "name email skills")
    // to expand ObjectIds into full student profiles.
    // ------------------------------------------
    members: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    // ------------------------------------------
    // formedByAI: Boolean flag indicating whether
    // this team was created by the AI formation
    // algorithm (true) or manually by a student
    // (false) via Mode A — Existing Team (spec
    // section 6).
    //
    // Superseded in meaning by `formationMode` below,
    // kept for backward compatibility with any code
    // still reading this boolean directly.
    // ------------------------------------------
    formedByAI: {
      type: Boolean,
      default: true,
    },

    // ------------------------------------------
    // formationMode: How this team came into being.
    //   "manual" → student created it during
    //              registration (Mode A). AI must
    //              never modify a manual team.
    //   "ai"     → produced by teamFormationService
    //              from individually-registered
    //              students (Mode B).
    // ------------------------------------------
    formationMode: {
      type: String,
      enum: ["manual", "ai"],
      default: "ai",
    },

    // Tracks auto-provisioned or single-participant placeholder solo teams
    // so unfinalized 1-member solo teams remain eligible for AI team formation.
    isSoloTeam: {
      type: Boolean,
      default: false,
    },

    // ------------------------------------------
    // createdBy: For manually-created teams, the
    // student who created the team during
    // registration. Null for AI-formed teams.
    // ------------------------------------------
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // ------------------------------------------
    // leader: The designated student team leader.
    //
    // The Team Leader holds authoritative permissions to:
    //   - Create, edit, save drafts for the team
    //   - Officially submit / resubmit round deliverables
    //   - Transfer leadership to another team member
    //
    // Defaults to createdBy (for manual teams) or
    // members[0] (for AI teams).
    // ------------------------------------------
    leader: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },

    description: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // assignedProblem: The ProblemStatement this team
    // has been allocated, set once the organizer
    // confirms a ProblemAllocation (spec section 13).
    // Null before allocation is confirmed.
    // ------------------------------------------
    assignedProblem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ProblemStatement",
      default: null,
    },

    // ------------------------------------------
    // status: The current standing of the team
    // in the hackathon.
    //
    //   "forming"    → Team is being assembled during
    //                  registration/AI formation and is
    //                  not yet finalized by the organizer.
    //
    //   "active"     → Team is finalized and still in
    //                  the hackathon.
    //
    //   "eliminated" → Organizer finalized a qualification
    //                  outcome / Judge issued an
    //                  "eliminate" decision. Team can no
    //                  longer participate in further
    //                  review rounds. Team members
    //                  receive a notification.
    //
    //   "winner"     → Judge/organizer marked this team as
    //                  a winner when publishing final
    //                  results. A hackathon can have one
    //                  or more winners (e.g. 1st, 2nd, 3rd).
    //
    // Status is updated by:
    //   - registration/team-finalization flow → "active"
    //   - judgmentController → "eliminated"
    //   - resultsController  → "winner"
    // ------------------------------------------
    status: {
      type: String,
      enum: ["forming", "active", "eliminated", "winner", "disqualified"],
      default: "forming",
    },

    // ------------------------------------------
    // currentQualifiedRound: The highest round number this
    // team has earned qualification to participate in.
    // Starts at 1 for all formed teams.
    // Incremented when Organizer finalizes advancement.
    // ------------------------------------------
    currentQualifiedRound: {
      type: Number,
      default: 1,
      min: 1,
    },

    // ------------------------------------------
    // roundStatus: Per-round standing, scores, and feedback
    // ------------------------------------------
    roundStatus: [
      {
        roundNumber: { type: Number, required: true },
        status: {
          type: String,
          enum: ["pending", "qualified", "not_qualified", "disqualified"],
          default: "pending",
        },
        score: { type: Number, default: 0 },
        feedback: { type: String, default: "" },
        decisionReason: { type: String, default: "" },
        evaluatedAt: { type: Date, default: null },
        qualifiedAt: { type: Date, default: null },
      },
    ],

    // ------------------------------------------
    // Membership Locking and Finalization State
    // ------------------------------------------
    // When isFinalized is true, team membership is locked.
    // Finalized teams cannot add, remove, or replace members.
    // ------------------------------------------
    isFinalized: {
      type: Boolean,
      default: false,
    },

    finalizedAt: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // One Payment Per Team
    // ------------------------------------------
    // When true, the registration fee has been paid for the
    // entire team. Individual teammates do not pay again.
    // ------------------------------------------
    isPaid: {
      type: Boolean,
      default: false,
    },

    payment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Payment",
      default: null,
    },

    // ------------------------------------------
    // AI Team Formation & Leader Naming Workflow
    // ------------------------------------------
    // Indicates whether this team requires its assigned
    // Team Leader to submit a team name.
    // ------------------------------------------
    isNamePending: {
      type: Boolean,
      default: false,
    },

    namingStatus: {
      type: String,
      enum: ["pending", "completed"],
      default: "completed",
    },

    // ------------------------------------------
    // Six-Digit Team Invite Code (Requirement 6)
    // ------------------------------------------
    // A 6-digit numeric string generated securely on the backend.
    // Stored and transmitted as string to preserve leading zeroes.
    // Unique among active invitations in the hackathon scope.
    // ------------------------------------------
    inviteCode: {
      type: String,
      trim: true,
      default: null,
      index: true,
    },

    inviteCodeStatus: {
      type: String,
      enum: ["active", "revoked", "expired"],
      default: "active",
    },

    inviteCodeCreatedAt: {
      type: Date,
      default: Date.now,
    },

    // ------------------------------------------
    // Active & Historical Teammate Invitations (Dual Invitation System)
    // ------------------------------------------
    invitations: [
      {
        recipientEmail: {
          type: String,
          trim: true,
          lowercase: true,
          required: true,
        },
        recipient: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          default: null,
        },
        recipientName: {
          type: String,
          default: "",
        },
        status: {
          type: String,
          enum: ["pending", "accepted", "rejected", "cancelled", "expired"],
          default: "pending",
        },
        inviteCode: {
          type: String,
          trim: true,
        },
        invitedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        sentAt: {
          type: Date,
          default: Date.now,
        },
        emailStatus: {
          type: String,
          enum: ["sent", "failed", "pending", "skipped"],
          default: "pending",
        },
        emailMessageId: {
          type: String,
          default: null,
        },
      },
    ],

    // ------------------------------------------
    // Audit log for roster mutations before finalization
    // ------------------------------------------
    membershipHistory: [
      {
        action: {
          type: String,
          enum: ["add", "remove", "replace"],
          required: true,
        },
        actor: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          required: true,
        },
        affectedMember: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          default: null,
        },
        previousMember: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          default: null,
        },
        timestamp: {
          type: Date,
          default: Date.now,
        },
        reason: {
          type: String,
          default: "",
        },
      },
    ],
  },

  // ------------------------------------------
  // Schema Options: Timestamps
  // ------------------------------------------
  // Mongoose automatically adds:
  //   createdAt → when the team document was created
  //               (i.e., when team formation ran)
  //   updatedAt → when the team was last modified
  //               (e.g., when status changes to eliminated)
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Virtual alias: joinCode -> inviteCode for seamless frontend compatibility
teamSchema
  .virtual("joinCode")
  .get(function () {
    return this.inviteCode;
  })
  .set(function (val) {
    this.inviteCode = val;
  });


// Pre-save hook: Ensure leader is assigned if members exist, and generate 6-digit invite code if missing
teamSchema.pre("save", async function () {
  if (!this.leader && Array.isArray(this.members) && this.members.length > 0) {
    if (this.createdBy && this.members.some((m) => m && m.toString() === this.createdBy.toString())) {
      this.leader = this.createdBy;
    } else {
      this.leader = this.members[0];
    }
  }

  // Ensure persistent 6-digit invite code exists for the team
  if (!this.inviteCode && this.hackathon) {
    try {
      const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");
      this.inviteCode = await generateUniqueInviteCode(this.hackathon);
      if (!this.inviteCodeStatus) {
        this.inviteCodeStatus = "active";
      }
      if (!this.inviteCodeCreatedAt) {
        this.inviteCodeCreatedAt = new Date();
      }
    } catch (_) {
      const { generateRaw6DigitCode } = require("../utils/inviteCodeGenerator");
      this.inviteCode = generateRaw6DigitCode();
      if (!this.inviteCodeStatus) {
        this.inviteCodeStatus = "active";
      }
      if (!this.inviteCodeCreatedAt) {
        this.inviteCodeCreatedAt = new Date();
      }
    }
  }
});

// Instance method to resolve authoritative leader ID string
teamSchema.methods.getLeaderId = function () {
  if (this.leader) {
    return this.leader._id ? this.leader._id.toString() : this.leader.toString();
  }
  if (this.createdBy && Array.isArray(this.members)) {
    const createdById = this.createdBy._id ? this.createdBy._id.toString() : this.createdBy.toString();
    const isMember = this.members.some((m) => (m?._id ? m._id.toString() : m?.toString()) === createdById);
    if (isMember) return createdById;
  }
  if (Array.isArray(this.members) && this.members.length > 0) {
    const first = this.members[0];
    return first?._id ? first._id.toString() : first?.toString();
  }
  return null;
};

// Static helper to resolve leader ID from plain or populated document
teamSchema.statics.resolveLeaderId = function (team) {
  if (!team) return null;
  if (team.leader) {
    return team.leader._id ? team.leader._id.toString() : team.leader.toString();
  }
  if (team.createdBy && Array.isArray(team.members)) {
    const createdById = team.createdBy._id ? team.createdBy._id.toString() : team.createdBy.toString();
    const isMember = team.members.some((m) => (m?._id ? m._id.toString() : m?.toString()) === createdById);
    if (isMember) return createdById;
  }
  if (Array.isArray(team.members) && team.members.length > 0) {
    const first = team.members[0];
    return first?._id ? first._id.toString() : first?.toString();
  }
  return null;
};

// =============================================
// Compound Index — One team per number per hackathon
// =============================================
// Ensures that within a single hackathon, no two
// teams share the same teamNumber.
//
// This prevents the formation service from
// accidentally creating duplicate team numbers
// if triggered more than once.
//
// Example:
//   hackathon A, teamNumber 1 → OK ✅
//   hackathon A, teamNumber 2 → OK ✅
//   hackathon A, teamNumber 1 → ❌ Duplicate blocked
//   hackathon B, teamNumber 1 → OK ✅ (different hackathon)
teamSchema.index({ hackathon: 1, teamNumber: 1 }, { unique: true });
teamSchema.index({ hackathon: 1, inviteCode: 1 }, { sparse: true });


// Create and export the Team model.
// MongoDB collection will be named "teams".
const Team = mongoose.model("Team", teamSchema);

module.exports = Team;

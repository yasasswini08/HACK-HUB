// =============================================
//      HackHub AI — Conversation Model
// =============================================
// A Conversation is a thread within the built-in
// Communication Portal (spec section 11). It groups
// Messages and tracks who can participate, so role
// restrictions (e.g. "Judge → Assigned Team only when
// permitted") are enforced once per thread rather than
// re-derived on every message.
//
// Supported shapes:
//   organizer_team          → Organizer ↔ one Team
//   organizer_team_broadcast→ Organizer → many Teams
//                             (fan-out: one Conversation
//                             per target team, all tagged
//                             with the same broadcastId)
//   organizer_judge         → Organizer ↔ one Judge
//   judge_team              → Judge ↔ one assigned Team
//   announcement            → Organizer → all teams
//                             (read-only for teams)
//
// Relationships:
//   hackathon    → ref: Hackathon (every conversation is
//                  scoped to one hackathon)
//   participants → ref: User[] (who can read/send here)
//   team         → ref: Team (when this thread is
//                  team-specific)
// =============================================

const mongoose = require("mongoose");

const conversationSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    type: {
      type: String,
      enum: [
        "organizer_team",
        "organizer_judge",
        "judge_team",
        "announcement",
      ],
      required: [true, "Conversation type is required"],
    },

    // Direct participant list — used for access control
    // ("can this user read/post in this thread?") without
    // re-deriving role logic on every request.
    participants: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    // Set when type is "organizer_team" or "judge_team".
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },

    // Groups conversations created together as one
    // multi-team broadcast, so the organizer's UI can
    // show "Sent to 12 teams" as a single action even
    // though each team has its own thread underneath.
    broadcastId: {
      type: String,
      default: null,
    },

    subject: {
      type: String,
      trim: true,
      default: "",
    },

    // Denormalized for fast conversation-list rendering
    // without populating the full message history.
    lastMessageAt: {
      type: Date,
      default: Date.now,
    },
    lastMessagePreview: {
      type: String,
      trim: true,
      default: "",
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Creator is required"],
    },
  },

  { timestamps: true }
);

conversationSchema.index({ hackathon: 1, participants: 1 });
conversationSchema.index({ hackathon: 1, team: 1, type: 1 });

const Conversation = mongoose.model("Conversation", conversationSchema);

module.exports = Conversation;

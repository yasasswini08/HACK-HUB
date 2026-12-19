// =============================================
//      HackHub AI — LifecycleEvent Model
// =============================================
// Every transition of a hackathon's lifecycleStage
// (see models/Hackathon.js) is recorded here so the
// organizer's "Professional Lifecycle UI" can show a
// full activity/history trail (spec section 15/16):
//
//   Registration opened          Aug 22, 10:00 AM
//   Deadline extended            Aug 24, 06:15 PM
//     Aug 25 → Aug 28
//     Reason: Additional registration requests
//   Registration closed          Aug 28, 11:59 PM
//
// This is an append-only log — events are never
// edited or deleted, preserving a trustworthy audit
// trail for organizers and (read-only) admins.
// =============================================

const mongoose = require("mongoose");

const lifecycleEventSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    // The user who performed the transition (organizer,
    // or admin performing an override).
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Actor is required"],
    },

    // ------------------------------------------
    // eventType distinguishes a stage transition from
    // a deadline-only change (e.g. "extend deadline"
    // without changing lifecycleStage), since both are
    // shown in the same activity feed.
    // ------------------------------------------
    eventType: {
      type: String,
      enum: [
        "stage_transition",
        "deadline_extended",
        "deadline_reopened",
        "note",
        "schedule_updated",
        "round_evaluation_started",
        "round_unlocked",
      ],
      required: [true, "Event type is required"],
    },

    previousStage: {
      type: String,
      default: null,
    },

    newStage: {
      type: String,
      default: null,
    },

    // Which deadline field changed, if this event is a
    // deadline extension/reopen (e.g. "registrationDeadline").
    deadlineField: {
      type: String,
      default: "",
    },

    previousDeadline: {
      type: Date,
      default: null,
    },

    newDeadline: {
      type: Date,
      default: null,
    },

    // Organizer's justification, required by the
    // lifecycle service for any backward/extension
    // transition so the audit trail is meaningful
    // (spec: "Reason: Additional registration requests").
    reason: {
      type: String,
      trim: true,
      default: "",
    },
  },

  // createdAt on this document IS the event timestamp —
  // no separate "timestamp" field needed.
  { timestamps: true }
);

lifecycleEventSchema.index({ hackathon: 1, createdAt: -1 });

const LifecycleEvent = mongoose.model("LifecycleEvent", lifecycleEventSchema);

module.exports = LifecycleEvent;

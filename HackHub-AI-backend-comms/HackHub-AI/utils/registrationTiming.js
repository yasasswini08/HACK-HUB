// =============================================
//      HackHub AI — Registration Timing Utility
// =============================================
// The single source of truth for whether registration
// is currently open, used by EVERY place that gates a
// registration action (spec Part D: "The backend MUST
// reject registration attempts before/after the
// window. Do NOT rely only on frontend UI.").
//
// Always computed from `new Date()` at call time —
// server-authoritative, never trusts the client's
// clock or a possibly-stale cached field.
// =============================================

// ---------------------------------------------
// computeRegistrationStatus — pure function, no I/O.
// Priority order matters:
//   1. Full (capacity reached) always wins, even if
//      still technically within the schedule window.
//   2. Organizer's manual "closed early" override.
//   3. The configured schedule window itself.
// ---------------------------------------------
const computeRegistrationStatus = (hackathon, now = new Date()) => {
  if (hackathon.registrationCount >= hackathon.maxRegistrations) {
    return "full";
  }

  if (hackathon.registrationOverride === "closed_early") {
    return "closed";
  }

  // Backward compatibility: hackathons created before
  // registrationStartAt existed have it as null. Treat
  // those as already-started so old hackathons keep
  // working exactly as before this change, rather than
  // retroactively locking them into "scheduled" forever.
  if (hackathon.registrationStartAt && now < new Date(hackathon.registrationStartAt)) {
    return "scheduled";
  }

  if (now > new Date(hackathon.registrationDeadline)) {
    return "closed";
  }

  return "open";
};

// ---------------------------------------------
// syncRegistrationStatus — recomputes and, if it
// differs from the cached field, persists the update.
// Safe to call on every read; cheap no-op when nothing
// changed. Returns the (possibly updated) hackathon.
//
// This keeps API responses and dashboards accurate
// without a background cron job — but note this is a
// CONVENIENCE cache sync only. Every actual
// registration-gating decision independently recomputes
// via computeRegistrationStatus() at the moment of the
// check, so this function being skipped or stale can
// never itself let an unauthorized registration through.
// ---------------------------------------------
const syncRegistrationStatus = async (hackathon, now = new Date()) => {
  const computed = computeRegistrationStatus(hackathon, now);
  if (hackathon.registrationStatus !== computed) {
    const Hackathon = require("../models/Hackathon");
    await Hackathon.updateOne(
      { _id: hackathon._id },
      { $set: { registrationStatus: computed } }
    );
    hackathon.registrationStatus = computed;
  }
  return hackathon;
};

// ---------------------------------------------
// assertRegistrationOpen — throws an Error (with
// .statusCode) if registration is not currently open.
// This is the function every registration-gating code
// path should call.
// ---------------------------------------------
const assertRegistrationOpen = (hackathon, now = new Date()) => {
  const status = computeRegistrationStatus(hackathon, now);

  if (status === "open") return status;

  const messages = {
    scheduled: `Registration hasn't opened yet. It opens on ${new Date(hackathon.registrationStartAt).toLocaleString()}.`,
    closed:
      hackathon.registrationOverride === "closed_early"
        ? "Registration has been closed early by the organizer."
        : "The registration deadline for this hackathon has passed.",
    full: "This hackathon has reached its maximum registration capacity.",
  };

  const err = new Error(messages[status] || "Registration is not currently open.");
  err.statusCode = 400;
  throw err;
};

module.exports = { computeRegistrationStatus, syncRegistrationStatus, assertRegistrationOpen };

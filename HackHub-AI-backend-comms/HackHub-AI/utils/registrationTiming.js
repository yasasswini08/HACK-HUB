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

const { resolveTimeZone, toTimestampMs, DEFAULT_TIMEZONE } = require("./roundSchedule");

const formatTimestampInZone = (value, tz) => {
  const ms = toTimestampMs(value);
  if (ms === null) return "N/A";
  const effectiveTz = tz && tz !== "UTC" ? resolveTimeZone(tz) : DEFAULT_TIMEZONE;
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: effectiveTz,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).format(new Date(ms));
  } catch (_) {
    return new Date(ms).toISOString();
  }
};

// ---------------------------------------------
// computeRegistrationStatus — pure function, no I/O.
// Priority order matters:
//   1. Full (capacity reached) always wins, even if
//      still technically within the schedule window.
//   2. Organizer's manual "closed early" override.
//   3. The configured schedule window itself:
//      - now < registrationStartAt  → "scheduled"
//      - registrationStartAt <= now < registrationDeadline → "open"
//      - now >= registrationDeadline → "closed"
// ---------------------------------------------
const computeRegistrationStatus = (hackathon, now = new Date()) => {
  if (!hackathon) return "closed";

  if (hackathon.registrationCount >= hackathon.maxRegistrations) {
    return "full";
  }

  if (hackathon.registrationOverride === "closed_early") {
    return "closed";
  }

  const nowMs = toTimestampMs(now) ?? Date.now();
  const startMs = toTimestampMs(hackathon.registrationStartAt);
  const endMs = toTimestampMs(hackathon.registrationDeadline);

  // Backward compatibility: hackathons created before
  // registrationStartAt existed have it as null. Treat
  // those as already-started so old hackathons keep
  // working exactly as before this change, rather than
  // retroactively locking them into "scheduled" forever.
  if (startMs !== null && nowMs < startMs) {
    return "scheduled";
  }

  // Exclusive closing boundary: at exact closing instant
  // (e.g. 10:00:00.000 AM IST), registration is CLOSED.
  if (endMs !== null && nowMs >= endMs) {
    return "closed";
  }

  return "open";
};

// ---------------------------------------------
// getRegistrationWindowState — pure derived snapshot
// shared by timers, lifecycle APIs, and workspace payloads.
// ---------------------------------------------
const getRegistrationWindowState = (hackathon, now = new Date()) => {
  const nowMs = toTimestampMs(now) ?? Date.now();
  const nowDate = new Date(nowMs);
  const status = computeRegistrationStatus(hackathon, nowDate);
  const timezone =
    hackathon?.timezone && hackathon.timezone !== "UTC"
      ? resolveTimeZone(hackathon.timezone)
      : DEFAULT_TIMEZONE;
  const startMs = toTimestampMs(hackathon?.registrationStartAt);
  const endMs = toTimestampMs(hackathon?.registrationDeadline);

  if (status === "scheduled") {
    return {
      status,
      phase: "scheduled",
      timezone,
      serverTime: nowDate.toISOString(),
      startAt: startMs !== null ? new Date(startMs).toISOString() : null,
      endAt: endMs !== null ? new Date(endMs).toISOString() : null,
      label: "Registration opens in",
      target: startMs !== null ? new Date(startMs).toISOString() : null,
      remainingMs: startMs !== null ? Math.max(0, startMs - nowMs) : 0,
      isExpired: false,
    };
  }

  if (status === "open") {
    return {
      status,
      phase: "open",
      timezone,
      serverTime: nowDate.toISOString(),
      startAt: startMs !== null ? new Date(startMs).toISOString() : null,
      endAt: endMs !== null ? new Date(endMs).toISOString() : null,
      label: "Registration closes in",
      target: endMs !== null ? new Date(endMs).toISOString() : null,
      remainingMs: endMs !== null ? Math.max(0, endMs - nowMs) : 0,
      isExpired: false,
    };
  }

  return {
    status,
    phase: status,
    timezone,
    serverTime: nowDate.toISOString(),
    startAt: startMs !== null ? new Date(startMs).toISOString() : null,
    endAt: endMs !== null ? new Date(endMs).toISOString() : null,
    label: null,
    target: null,
    remainingMs: 0,
    isExpired: true,
  };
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
    scheduled: `Registration hasn't opened yet. It opens on ${formatTimestampInZone(hackathon?.registrationStartAt, hackathon?.timezone)}.`,
    closed:
      hackathon?.registrationOverride === "closed_early"
        ? "Registration has been closed early by the organizer."
        : `The registration deadline for this hackathon (${formatTimestampInZone(hackathon?.registrationDeadline, hackathon?.timezone)}) has passed.`,
    full: "This hackathon has reached its maximum registration capacity.",
  };

  const err = new Error(messages[status] || "Registration is not currently open.");
  err.statusCode = 400;
  throw err;
};

module.exports = {
  computeRegistrationStatus,
  getRegistrationWindowState,
  syncRegistrationStatus,
  assertRegistrationOpen,
};

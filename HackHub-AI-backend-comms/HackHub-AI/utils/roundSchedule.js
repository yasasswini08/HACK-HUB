// =============================================
//  HackHub AI — Centralized Round Schedule Utils
// =============================================
// Single source of truth for:
//   - Canonical UTC <-> zoned (default IST / Asia/Kolkata) conversions
//   - Round activation / closure eligibility rules
//   - Structured, PII-free lifecycle transition logging
// =============================================

const DEFAULT_TIMEZONE = "Asia/Kolkata";

function isValidTimeZone(tz) {
  if (!tz || typeof tz !== "string") return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch (_) {
    return false;
  }
}

function resolveTimeZone(tz) {
  if (tz && isValidTimeZone(tz)) return tz;
  return DEFAULT_TIMEZONE;
}

function toTimestampMs(val) {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  const ms = d.getTime();
  return Number.isNaN(ms) ? null : ms;
}

function parseZonedDateTime(dateStr, timeStr, timeZone = DEFAULT_TIMEZONE) {
  if (!dateStr) return null;
  const time = timeStr && String(timeStr).includes(":") ? String(timeStr) : "00:00";
  const [year, month, day] = String(dateStr).split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  if (!year || !month || !day) return null;

  const tz = resolveTimeZone(timeZone);
  if (tz === "UTC") {
    return new Date(Date.UTC(year, month - 1, day, hours || 0, minutes || 0, 0, 0));
  }

  const utcGuess = new Date(Date.UTC(year, month - 1, day, hours || 0, minutes || 0, 0, 0));
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(utcGuess);
    const p = {};
    for (const part of parts) p[part.type] = part.value;
    let tzHours = parseInt(p.hour, 10);
    if (tzHours === 24) tzHours = 0;
    const tzDate = new Date(
      Date.UTC(
        parseInt(p.year, 10),
        parseInt(p.month, 10) - 1,
        parseInt(p.day, 10),
        tzHours,
        parseInt(p.minute, 10),
        parseInt(p.second, 10)
      )
    );
    const offsetMs = tzDate.getTime() - utcGuess.getTime();
    return new Date(utcGuess.getTime() - offsetMs);
  } catch (_) {
    return new Date(Date.UTC(year, month - 1, day, hours || 0, minutes || 0, 0, 0));
  }
}

function formatDateInTimezone(d, timeZone = DEFAULT_TIMEZONE) {
  if (!d) return "";
  const dateObj = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dateObj.getTime())) return "";
  const tz = resolveTimeZone(timeZone);
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const parts = formatter.formatToParts(dateObj);
    const p = {};
    for (const part of parts) p[part.type] = part.value;
    return `${p.year}-${p.month}-${p.day}`;
  } catch (_) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${dateObj.getUTCFullYear()}-${pad(dateObj.getUTCMonth() + 1)}-${pad(dateObj.getUTCDate())}`;
  }
}

function formatTimeInTimezone(d, timeZone = DEFAULT_TIMEZONE) {
  if (!d) return "";
  const dateObj = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dateObj.getTime())) return "";
  const tz = resolveTimeZone(timeZone);
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(dateObj);
    const p = {};
    for (const part of parts) p[part.type] = part.value;
    let h = p.hour;
    if (h === "24") h = "00";
    return `${h}:${p.minute}`;
  } catch (_) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(dateObj.getUTCHours())}:${pad(dateObj.getUTCMinutes())}`;
  }
}

function formatIstDateTime(d) {
  if (!d) return "N/A";
  const dateObj = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dateObj.getTime())) return "N/A";
  try {
    return (
      new Intl.DateTimeFormat("en-IN", {
        timeZone: DEFAULT_TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(dateObj) + " IST"
    );
  } catch (_) {
    return dateObj.toISOString();
  }
}

/**
 * Returns true if a round is configured/eligible for scheduled automatic activation
 * (handles legacy rounds where `scheduleState` or `lifecycleState` is `"scheduled"`
 * even if `autoOpenOnSchedule` was left false).
 */
function isScheduledForAutoOpen(round) {
  if (!round) return false;
  if (round.status === "completed" || round.lifecycleState === "completed") return false;
  if (round.manualClosedOverride) return false;
  if (["evaluating", "qualification_pending", "results_published"].includes(round.lifecycleState)) {
    return false;
  }
  return Boolean(
    round.autoOpenOnSchedule ||
      round.scheduleState === "scheduled" ||
      round.lifecycleState === "scheduled"
  );
}

/**
 * Returns true if current server time is within [startAt, endAt] and the round
 * should automatically transition to active/open.
 */
function shouldAutoOpenRound(round, now = new Date()) {
  if (!isScheduledForAutoOpen(round)) return false;
  const startMs = toTimestampMs(round.startAt);
  if (startMs === null) return false;
  const endMs = toTimestampMs(round.endAt || round.deadline);
  const nowMs = toTimestampMs(now);
  if (nowMs === null) return false;
  if (nowMs < startMs) return false;
  if (endMs !== null && nowMs >= endMs) return false;
  return true;
}

/**
 * Returns true if a scheduled round's entire submission window [startAt, endAt]
 * elapsed while it was never activated (e.g., server sleep/downtime recovery).
 */
function isMissedScheduledWindow(round, now = new Date()) {
  if (!isScheduledForAutoOpen(round)) return false;
  const startMs = toTimestampMs(round.startAt);
  const endMs = toTimestampMs(round.endAt || round.deadline);
  const nowMs = toTimestampMs(now);
  if (startMs === null || endMs === null || nowMs === null) return false;
  return !round.manualOpenOverride && nowMs >= endMs;
}

function isRoundWindowExpired(round, now = new Date()) {
  const endMs = toTimestampMs(round?.endAt || round?.deadline);
  const nowMs = toTimestampMs(now);
  if (endMs === null || nowMs === null) return false;
  return nowMs >= endMs;
}

function isPrevRoundCompleted(round, prevRound) {
  const roundNum = Number(round?.roundNumber || 1);
  if (roundNum <= 1) return true;
  if (!prevRound) return false;
  return prevRound.status === "completed" || prevRound.lifecycleState === "completed";
}

function logRoundTransition({
  source = "scheduler",
  hackathonId = "",
  roundId = "",
  roundNumber = null,
  prevStatus = "",
  newStatus = "",
  prevSubmissionStatus = "",
  newSubmissionStatus = "",
  startAt = null,
  endAt = null,
  reason = "",
  now = new Date(),
}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const payload = {
    event: "ROUND_LIFECYCLE_TRANSITION",
    source,
    hackathonId: hackathonId ? String(hackathonId) : "",
    roundId: roundId ? String(roundId) : "",
    roundNumber: roundNumber !== null ? Number(roundNumber) : null,
    prevStatus,
    newStatus,
    prevSubmissionStatus,
    newSubmissionStatus,
    serverUtc: nowDate.toISOString(),
    serverIst: formatIstDateTime(nowDate),
    startAtUtc: toTimestampMs(startAt) !== null ? new Date(startAt).toISOString() : null,
    startAtIst: toTimestampMs(startAt) !== null ? formatIstDateTime(startAt) : null,
    endAtUtc: toTimestampMs(endAt) !== null ? new Date(endAt).toISOString() : null,
    endAtIst: toTimestampMs(endAt) !== null ? formatIstDateTime(endAt) : null,
    reason,
  };
  console.log(`[RoundSchedule] ${JSON.stringify(payload)}`);
}

module.exports = {
  DEFAULT_TIMEZONE,
  isValidTimeZone,
  resolveTimeZone,
  toTimestampMs,
  parseZonedDateTime,
  formatDateInTimezone,
  formatTimeInTimezone,
  formatIstDateTime,
  isScheduledForAutoOpen,
  shouldAutoOpenRound,
  isMissedScheduledWindow,
  isRoundWindowExpired,
  isPrevRoundCompleted,
  logRoundTransition,
};

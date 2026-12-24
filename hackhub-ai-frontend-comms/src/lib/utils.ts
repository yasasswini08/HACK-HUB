import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const DEFAULT_TIMEZONE = "Asia/Kolkata";

export function isValidTimeZone(tz?: string | null): boolean {
  if (!tz || typeof tz !== "string") return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the authoritative display/editing timezone for a hackathon.
 * Legacy hackathon records defaulted to "UTC" in MongoDB even though the
 * platform and ReviewRound schema operate in IST (Asia/Kolkata).
 * Explicit non-UTC IANA zones (e.g. "America/New_York") are preserved.
 */
export function resolveHackathonTimezone(tz?: string | null): string {
  if (tz && tz !== "UTC" && isValidTimeZone(tz)) return tz;
  return DEFAULT_TIMEZONE;
}

/**
 * Resolves the authoritative display/editing timezone for a ReviewRound.
 * ReviewRound documents never defaulted to legacy "UTC", so explicit
 * "UTC" configured on a round is always preserved.
 */
export function resolveRoundTimezone(
  roundTz?: string | null,
  hackathonTz?: string | null
): string {
  if (roundTz && isValidTimeZone(roundTz)) return roundTz;
  return resolveHackathonTimezone(hackathonTz);
}

export type ComputedRegistrationStatus = "scheduled" | "open" | "closed" | "full";

export interface RegistrationWindowSource {
  registrationStartAt?: string | Date | null;
  registrationDeadline?: string | Date | null;
  registrationOverride?: "none" | "closed_early" | string | null;
  registrationCount?: number;
  maxRegistrations?: number;
  registrationStatus?: string | null;
}

/**
 * Exact frontend mirror of backend `utils/registrationTiming.js#computeRegistrationStatus`.
 * Priority:
 *   1. Capacity reached (`registrationCount >= maxRegistrations`) -> "full"
 *   2. Manual early-close override -> "closed"
 *   3. `nowMs < startMs` -> "scheduled"
 *   4. `nowMs >= endMs` (exclusive closing boundary) -> "closed"
 *   5. Otherwise -> "open"
 */
export function computeRegistrationStatus(
  hackathon?: RegistrationWindowSource | null,
  nowMs: number = Date.now()
): ComputedRegistrationStatus {
  if (!hackathon) return "closed";
  if (
    typeof hackathon.registrationCount === "number" &&
    typeof hackathon.maxRegistrations === "number" &&
    hackathon.registrationCount >= hackathon.maxRegistrations
  ) {
    return "full";
  }
  if (hackathon.registrationOverride === "closed_early") {
    return "closed";
  }
  const startMs = hackathon.registrationStartAt ? new Date(hackathon.registrationStartAt).getTime() : NaN;
  const endMs = hackathon.registrationDeadline ? new Date(hackathon.registrationDeadline).getTime() : NaN;

  if (!Number.isNaN(startMs) && nowMs < startMs) {
    return "scheduled";
  }
  if (!Number.isNaN(endMs) && nowMs >= endMs) {
    return "closed";
  }
  if (Number.isNaN(startMs) && Number.isNaN(endMs) && hackathon.registrationStatus) {
    const fallback = hackathon.registrationStatus;
    if (fallback === "scheduled" || fallback === "open" || fallback === "closed" || fallback === "full") {
      return fallback;
    }
  }
  return "open";
}

export function formatDurationCompact(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (days > 0) return `${days}d ${pad(hours)}h ${pad(minutes)}m`;
  if (hours > 0) return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
  return `${pad(minutes)}m ${pad(seconds)}s`;
}

export function computeRegistrationCountdown(
  hackathon?: (RegistrationWindowSource & { timezone?: string | null }) | null,
  nowMs: number = Date.now()
): {
  status: ComputedRegistrationStatus;
  target: string | null;
  text: string;
  remainingMs: number;
  isExpired: boolean;
  isUrgent: boolean;
  accessibleLabel: string;
} {
  const status = computeRegistrationStatus(hackathon, nowMs);
  const effectiveTz = resolveHackathonTimezone(hackathon?.timezone);
  const startStr = hackathon?.registrationStartAt ? new Date(hackathon.registrationStartAt).toISOString() : null;
  const endStr = hackathon?.registrationDeadline ? new Date(hackathon.registrationDeadline).toISOString() : null;

  if (status === "scheduled" && startStr) {
    const startMs = new Date(startStr).getTime();
    const remainingMs = Math.max(0, startMs - nowMs);
    const text = `Opens in ${formatDurationCompact(remainingMs)}`;
    return {
      status,
      target: startStr,
      text,
      remainingMs,
      isExpired: false,
      isUrgent: false,
      accessibleLabel: `${text} (${formatDateTimeWithTz(startStr, effectiveTz)})`,
    };
  }

  if (status === "open" && endStr) {
    const endMs = new Date(endStr).getTime();
    const remainingMs = Math.max(0, endMs - nowMs);
    const text = `Closes in ${formatDurationCompact(remainingMs)}`;
    return {
      status,
      target: endStr,
      text,
      remainingMs,
      isExpired: false,
      isUrgent: remainingMs < 6 * 60 * 60 * 1000,
      accessibleLabel: `${text} (${formatDateTimeWithTz(endStr, effectiveTz)})`,
    };
  }

  if (status === "full") {
    return {
      status,
      target: endStr,
      text: "Capacity Full",
      remainingMs: 0,
      isExpired: true,
      isUrgent: false,
      accessibleLabel: "Registration capacity reached",
    };
  }

  return {
    status: "closed",
    target: endStr,
    text: "Expired",
    remainingMs: 0,
    isExpired: true,
    isUrgent: false,
    accessibleLabel: "Registration window has closed",
  };
}

export function formatDate(date: string | Date | null | undefined, withTime = true, tz?: string): string {
  if (!date) return "—";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "—";
  const targetTz = tz && isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE;
  const options: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: targetTz,
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  };
  return d.toLocaleString("en-IN", options);
}

export function timeRemaining(deadline: string | Date, nowMs: number = Date.now()): string {
  const target = new Date(deadline).getTime();
  if (Number.isNaN(target)) return "—";
  const diff = target - nowMs;
  if (diff <= 0) return "Closed";
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const minutes = Math.floor((diff / (1000 * 60)) % 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

export function initials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0]?.toUpperCase())
    .join("");
}

export function extractId(ref: any): string {
  if (!ref) return "";
  if (typeof ref === "string") return ref;
  return ref._id || ref.id || ref.hackathonId || "";
}

/**
 * RFC 5322-compliant email syntax validation supporting standard, academic,
 * institutional, and internationalized multi-label domains (e.g. .ac.in, .edu, .co.uk).
 */
export const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export function isValidEmail(email: string): boolean {
  if (!email || typeof email !== "string") return false;
  const trimmed = email.trim();
  if (trimmed.length === 0 || trimmed.length > 254) return false;
  return EMAIL_REGEX.test(trimmed);
}

export function normalizeEmail(email: string): string {
  if (!email || typeof email !== "string") return "";
  return email.trim().toLowerCase();
}

/**
 * Format a Date or date string to YYYY-MM-DD in the specified timezone (or local browser timezone).
 */
export function formatDateByTimezone(d: Date | string | null | undefined, tz?: string): string {
  if (!d) return "";
  const dateObj = typeof d === "string" ? new Date(d) : d;
  if (isNaN(dateObj.getTime())) return "";
  const targetTz = tz && isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE;
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: targetTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const parts = formatter.formatToParts(dateObj);
    const p: Record<string, string> = {};
    for (const part of parts) p[part.type] = part.value;
    return `${p.year}-${p.month}-${p.day}`;
  } catch {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}`;
  }
}

/**
 * Format a Date or date string to HH:mm in the specified timezone (or local browser timezone).
 */
export function formatTimeByTimezone(d: Date | string | null | undefined, tz?: string): string {
  if (!d) return "";
  const dateObj = typeof d === "string" ? new Date(d) : d;
  if (isNaN(dateObj.getTime())) return "";
  const targetTz = tz && isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE;
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: targetTz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(dateObj);
    const p: Record<string, string> = {};
    for (const part of parts) p[part.type] = part.value;
    let h = p.hour;
    if (h === "24") h = "00";
    return `${h}:${p.minute}`;
  } catch {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
  }
}

/**
 * Parses date string (YYYY-MM-DD) and time string (HH:mm) in a target timezone into a canonical UTC Date.
 */
export function parseDateTimeByTimezone(dateStr: string, timeStr: string, tz?: string): Date | null {
  if (!dateStr) return null;
  const parts = dateStr.split("-").map(Number);
  if (parts.length < 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) return null;
  const timeParts = (timeStr || "00:00").split(":").map(Number);
  const hours = isNaN(timeParts[0]) ? 0 : timeParts[0];
  const minutes = isNaN(timeParts[1]) ? 0 : timeParts[1];

  const targetTz = tz && isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE;

  if (!targetTz || targetTz === "UTC") {
    const ms = Date.UTC(parts[0], parts[1] - 1, parts[2], hours, minutes, 0, 0);
    const d = new Date(ms);
    return isNaN(d.getTime()) ? null : d;
  }

  const utcGuess = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], hours, minutes, 0, 0));
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: targetTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const fParts = formatter.formatToParts(utcGuess);
    const p: Record<string, string> = {};
    for (const part of fParts) p[part.type] = part.value;
    let tzHours = parseInt(p.hour, 10);
    if (tzHours === 24) tzHours = 0;
    const tzDate = new Date(Date.UTC(
      parseInt(p.year, 10),
      parseInt(p.month, 10) - 1,
      parseInt(p.day, 10),
      tzHours,
      parseInt(p.minute, 10),
      parseInt(p.second, 10)
    ));
    const offsetMs = tzDate.getTime() - utcGuess.getTime();
    return new Date(utcGuess.getTime() - offsetMs);
  } catch {
    const d = new Date(parts[0], parts[1] - 1, parts[2], hours, minutes, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }
}

/**
 * Converts an ISO timestamp / Date value into `YYYY-MM-DDTHH:mm` format for datetime-local inputs,
 * formatted in the specified timezone (or local browser timezone by default).
 */
export function toLocalDateTimeInput(dateVal?: string | Date | null, tz?: string): string {
  if (!dateVal) return "";
  try {
    const d = typeof dateVal === "string" ? new Date(dateVal) : dateVal;
    if (isNaN(d.getTime())) return "";

    const dateStr = formatDateByTimezone(d, tz);
    const timeStr = formatTimeByTimezone(d, tz);
    if (!dateStr || !timeStr) return "";
    return `${dateStr}T${timeStr}`;
  } catch {
    return "";
  }
}

/**
 * Converts a `YYYY-MM-DDTHH:mm` string from datetime-local input to a full ISO string (UTC),
 * interpreting the input within the specified timezone (or local browser timezone by default).
 */
export function fromLocalDateTimeInput(localInput?: string | null, tz?: string): string | null {
  if (!localInput || !localInput.trim()) return null;
  try {
    const [datePart, timePart] = localInput.trim().split("T");
    if (!datePart) return null;
    const d = parseDateTimeByTimezone(datePart, timePart || "00:00", tz);
    if (!d || isNaN(d.getTime())) return null;
    return d.toISOString();
  } catch {
    return null;
  }
}

/**
 * Formats a timestamp into an unambiguous, human-readable date & time string in the target timezone,
 * including timezone name/abbreviation when available.
 * If the configured target timezone differs from the user's browser timezone, appends the local equivalent.
 */
export function formatDateTimeWithTz(
  dateVal: string | Date | null | undefined,
  tz?: string,
  withSeconds = false
): string {
  if (!dateVal) return "—";
  try {
    const d = typeof dateVal === "string" ? new Date(dateVal) : dateVal;
    if (isNaN(d.getTime())) return "—";
    const targetTz = tz && isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE;

    const formatter = new Intl.DateTimeFormat("en-IN", {
      timeZone: targetTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      ...(withSeconds ? { second: "2-digit" } : {}),
      hour12: true,
      timeZoneName: "short",
    });

    const primary = formatter.format(d);
    const browserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
    if (browserTz && targetTz && browserTz !== targetTz) {
      try {
        const localFormatter = new Intl.DateTimeFormat("en-IN", {
          timeZone: browserTz,
          hour: "2-digit",
          minute: "2-digit",
          ...(withSeconds ? { second: "2-digit" } : {}),
          hour12: true,
          timeZoneName: "short",
        });
        const localTime = localFormatter.format(d);
        return `${primary} (${localTime} local)`;
      } catch {
        return primary;
      }
    }

    return primary;
  } catch {
    try {
      const d = typeof dateVal === "string" ? new Date(dateVal) : dateVal;
      return d ? d.toLocaleString() : "—";
    } catch {
      return "—";
    }
  }
}

/**
 * Normalizes legacy Full-stack round titles to "Project Development" (R2) and
 * "Deployment & Technical Presentation" (R3) while keeping AI/ML ("model")
 * hackathons untouched.
 */
export function normalizeRoundTitleForDisplay(
  title?: string | null,
  roundNumber?: number | null,
  hackathonType?: string | null
): string {
  const raw = String(title || "").trim();
  const hType = String(hackathonType || "full_stack").toLowerCase();
  if (hType === "model") return raw;
  const num = Number(roundNumber || 0);
  if (num === 2 && raw === "Model Development") return "Project Development";
  if (num === 3 && raw === "Full-stack Integration & Final Demo") return "Deployment & Technical Presentation";
  if (!raw) {
    if (num === 1) return "Idea Submission";
    if (num === 2) return hType === "frontend" ? "Prototype Evaluation" : "Project Development";
    if (num === 3) return "Deployment & Technical Presentation";
  }
  return raw;
}

export interface CanonicalRoundScheduleSummary {
  configured: boolean;
  timezone: string;
  startAt: string | null;
  endAt: string | null;
  deadline: string | null;
  evaluationStartAt: string | null;
  evaluationEndAt: string | null;
  resultsAnnouncementAt: string | null;
  startDisplay: string;
  endDisplay: string;
  windowDisplay: string;
}

/**
 * Resolves an authoritative round schedule summary across all Organizer,
 * Lifecycle, Judge, and Student views without inventing synthetic defaults.
 */
export function resolveRoundScheduleSummary(
  round?: {
    startAt?: string | null;
    endAt?: string | null;
    deadline?: string | null;
    evaluationStartAt?: string | null;
    evaluationEndAt?: string | null;
    resultsAnnouncementAt?: string | null;
    timezone?: string | null;
  } | null,
  fallbackTimezone?: string | null
): CanonicalRoundScheduleSummary {
  const timezone = resolveRoundTimezone(round?.timezone, fallbackTimezone);
  const startRaw = round?.startAt || null;
  const endRaw = round?.endAt || round?.deadline || null;
  const startValid = Boolean(startRaw && !Number.isNaN(new Date(startRaw).getTime()));
  const endValid = Boolean(endRaw && !Number.isNaN(new Date(endRaw).getTime()));
  const configured = Boolean(startValid && endValid);

  const startAt = startValid ? new Date(startRaw!).toISOString() : null;
  const endAt = endValid ? new Date(endRaw!).toISOString() : null;
  const startDisplay = startAt ? formatDate(startAt, true, timezone) : "Not Configured";
  const endDisplay = endAt ? formatDate(endAt, true, timezone) : "Not Configured";
  const windowDisplay =
    startAt && endAt
      ? `${startDisplay} – ${endDisplay}`
      : startAt
        ? `${startDisplay} – Not Configured`
        : endAt
          ? `Not Configured – ${endDisplay}`
          : "Not Configured";

  return {
    configured,
    timezone,
    startAt,
    endAt,
    deadline: endAt,
    evaluationStartAt: round?.evaluationStartAt || null,
    evaluationEndAt: round?.evaluationEndAt || null,
    resultsAnnouncementAt: round?.resultsAnnouncementAt || null,
    startDisplay,
    endDisplay,
    windowDisplay,
  };
}

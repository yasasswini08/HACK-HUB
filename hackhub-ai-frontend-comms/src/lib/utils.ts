import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(date: string | Date | null | undefined, withTime = true, tz?: string): string {
  if (!date) return "—";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "—";
  const options: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  };
  if (tz) {
    options.timeZone = tz;
  }
  return d.toLocaleString("en-IN", options);
}

export function timeRemaining(deadline: string | Date): string {
  const target = new Date(deadline).getTime();
  const now = Date.now();
  const diff = target - now;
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
  const targetTz = tz || (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC");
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
  const targetTz = tz || (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC");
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

  const targetTz = tz || (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC");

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
    const targetTz = tz || (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC");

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

/**
 * HackHub AI — Timezone Definitions & Helpers
 * Provides standardized timezone options, offset discovery, and formatting for HackHub.
 */

export interface TimezoneOption {
  value: string;
  label: string;
  city: string;
  offset: string;
}

export const COMMON_TIMEZONES: TimezoneOption[] = [
  { value: "Asia/Kolkata", label: "India Standard Time (IST - UTC+05:30)", city: "Kolkata / Mumbai / Delhi", offset: "+05:30" },
  { value: "UTC", label: "Coordinated Universal Time (UTC+00:00)", city: "Universal", offset: "+00:00" },
  { value: "America/New_York", label: "Eastern Time (ET - US & Canada)", city: "New York / Toronto", offset: "-05:00" },
  { value: "America/Chicago", label: "Central Time (CT - US & Canada)", city: "Chicago / Dallas", offset: "-06:00" },
  { value: "America/Denver", label: "Mountain Time (MT - US & Canada)", city: "Denver / Phoenix", offset: "-07:00" },
  { value: "America/Los_Angeles", label: "Pacific Time (PT - US & Canada)", city: "Los Angeles / San Francisco", offset: "-08:00" },
  { value: "Europe/London", label: "Greenwich Mean Time / BST (GMT)", city: "London / Dublin", offset: "+00:00" },
  { value: "Europe/Paris", label: "Central European Time (CET)", city: "Paris / Berlin / Rome", offset: "+01:00" },
  { value: "Asia/Dubai", label: "Gulf Standard Time (GST - UTC+04:00)", city: "Dubai / Abu Dhabi", offset: "+04:00" },
  { value: "Asia/Singapore", label: "Singapore Standard Time (SGT - UTC+08:00)", city: "Singapore", offset: "+08:00" },
  { value: "Asia/Tokyo", label: "Japan Standard Time (JST - UTC+09:00)", city: "Tokyo", offset: "+09:00" },
  { value: "Australia/Sydney", label: "Australian Eastern Time (AEST - UTC+10:00)", city: "Sydney / Melbourne", offset: "+10:00" },
];

/**
 * Returns available timezone options, ensuring the user's browser-detected timezone
 * is present and prominently selectable.
 */
export function getTimezoneOptions(): TimezoneOption[] {
  const browserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
  const exists = COMMON_TIMEZONES.some((tz) => tz.value === browserTz);

  if (!exists && browserTz) {
    try {
      const now = new Date();
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: browserTz, timeZoneName: "short" }).formatToParts(now);
      const tzName = parts.find((p) => p.type === "timeZoneName")?.value || "";
      return [
        {
          value: browserTz,
          label: `${browserTz} (${tzName || "Local System Timezone"})`,
          city: browserTz.split("/")[1]?.replace(/_/g, " ") || browserTz,
          offset: "local",
        },
        ...COMMON_TIMEZONES,
      ];
    } catch {
      return COMMON_TIMEZONES;
    }
  }

  return COMMON_TIMEZONES;
}

/**
 * Resolves the display timezone label for a given IANA timezone ID.
 */
export function getTimezoneLabel(tz: string): string {
  const match = COMMON_TIMEZONES.find((item) => item.value === tz);
  if (match) return match.label;
  if (tz === "UTC") return "UTC (UTC+00:00)";
  return tz;
}

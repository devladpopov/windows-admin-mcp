/**
 * Argument helpers for the scheduler module.
 *
 * Values that end up in a PowerShell command must either be single-quoted with
 * escapePsString() or be restricted to a fixed set of tokens. daysOfWeek is
 * emitted as a PowerShell array of quoted, canonical System.DayOfWeek names, so
 * no caller-supplied text reaches the command line.
 */

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const DAY_BY_LOWER = new Map<string, string>(DAYS.map((d) => [d.toLowerCase(), d]));

/** Comma-separated day names, case-insensitive, optional spaces around commas. */
export const DAYS_OF_WEEK_PATTERN =
  /^\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(\s*,\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday))*\s*$/i;

export function isValidDaysOfWeek(value: string): boolean {
  return DAYS_OF_WEEK_PATTERN.test(value);
}

/**
 * Convert "Monday, wednesday" into "@('Monday','Wednesday')".
 * Throws on anything that is not a comma-separated list of day names.
 */
export function formatDaysOfWeek(value: string): string {
  if (!isValidDaysOfWeek(value)) {
    throw new Error(
      `Invalid daysOfWeek '${value}'. Use a comma-separated list of day names, e.g. 'Monday,Wednesday,Friday'.`
    );
  }
  const days: string[] = [];
  for (const part of value.split(",")) {
    const day = DAY_BY_LOWER.get(part.trim().toLowerCase())!;
    if (!days.includes(day)) days.push(day);
  }
  return `@(${days.map((d) => `'${d}'`).join(",")})`;
}

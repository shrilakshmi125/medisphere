export const APP_TIMEZONE = 'Asia/Kolkata';
export const IST_OFFSET_MINUTES = 330; // Asia/Kolkata is UTC+05:30 with no DST
export const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;

export interface KolkataDateParts {
  year: number;
  monthIndex: number; // 0-11
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  dateString: string; // YYYY-MM-DD
}

/**
 * Returns wall-clock date/time components in Asia/Kolkata (IST) for a given UTC Date.
 */
export function getKolkataDateParts(date: Date = new Date()): KolkataDateParts {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const monthIndex = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  const dateString = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, monthIndex, day, hour, minute, second, dateString };
}

/**
 * Constructs a UTC Date corresponding to a wall-clock date & time in Asia/Kolkata.
 */
export function buildKolkataDateTime(
  year: number,
  monthIndex: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): Date {
  return new Date(Date.UTC(year, monthIndex, day, hour, minute, second, ms) - IST_OFFSET_MS);
}

/**
 * Parses a YYYY-MM-DD or ISO date string into the start of that day in Asia/Kolkata (00:00:00.000+05:30).
 */
export function parseKolkataDateStart(input: string): Date {
  const trimmed = input.trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (dateMatch) {
    const year = Number(dateMatch[1]);
    const monthIndex = Number(dateMatch[2]) - 1;
    const day = Number(dateMatch[3]);
    return buildKolkataDateTime(year, monthIndex, day, 0, 0, 0, 0);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date value: ${input}`);
  }
  const parts = getKolkataDateParts(parsed);
  return buildKolkataDateTime(parts.year, parts.monthIndex, parts.day, 0, 0, 0, 0);
}

/**
 * Parses a YYYY-MM-DD or ISO date string into the end of that day in Asia/Kolkata (23:59:59.999+05:30).
 */
export function parseKolkataDateEnd(input: string): Date {
  const trimmed = input.trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (dateMatch) {
    const year = Number(dateMatch[1]);
    const monthIndex = Number(dateMatch[2]) - 1;
    const day = Number(dateMatch[3]);
    return buildKolkataDateTime(year, monthIndex, day, 23, 59, 59, 999);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date value: ${input}`);
  }
  const parts = getKolkataDateParts(parsed);
  return buildKolkataDateTime(parts.year, parts.monthIndex, parts.day, 23, 59, 59, 999);
}

/**
 * Parses YYYY-MM-DD and HH:MM in Asia/Kolkata into a UTC Date.
 */
export function parseKolkataDateAndTime(dateStr: string, timeStr: string): Date {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!dateMatch || !timeMatch) {
    throw new Error(`Invalid date/time: ${dateStr} ${timeStr}`);
  }
  const year = Number(dateMatch[1]);
  const monthIndex = Number(dateMatch[2]) - 1;
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error(`Invalid HH:MM time: ${timeStr}`);
  }
  return buildKolkataDateTime(year, monthIndex, day, hour, minute, 0, 0);
}

/**
 * Formats a Date into human-readable Asia/Kolkata date+time string.
 */
export function formatKolkataDateTime(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: APP_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date);
}

export function formatKolkataTime(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: APP_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date);
}

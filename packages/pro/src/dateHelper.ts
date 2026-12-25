/**
 * Input type for date parameters - can be a string (used as-is), Date object, or undefined
 */
export type DateInput = string | Date;

/**
 * Converts a Date object to RFC3339 format with local timezone offset
 * @param date The Date object to convert
 * @returns RFC3339 string with timezone offset (e.g., "2024-01-15T00:00:00+11:00")
 */
function formatDate(date: Date): string {
  const pad = (n: number, digits = 2) => String(n).padStart(digits, "0");

  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());

  // Get timezone offset in minutes and convert to ±HH:MM format
  const tzOffset = -date.getTimezoneOffset();
  const tzSign = tzOffset >= 0 ? "+" : "-";
  const tzHours = pad(Math.floor(Math.abs(tzOffset) / 60));
  const tzMinutes = pad(Math.abs(tzOffset) % 60);

  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}${tzSign}${tzHours}:${tzMinutes}`;
}

/**
 * Gets the start of today (midnight) in local timezone
 * @returns Date object set to today at 00:00:00.000
 */
export function getStartOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
}

/**
 * Gets the end of today (23:59:59.999) in local timezone
 * @returns Date object set to today at 23:59:59.999
 */
export function getEndOfToday(): Date {
  const now = new Date();
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0,
  );
}

/**
 * Gets the current day in a given time zone, from its midnight to the next one
 * @param time_zone IANA time zone
 * @returns RFC3339 strings with the zone's own offset at each end, or undefined when this runtime does not know the zone
 */
export function getTodayInTimeZone(
  time_zone: string,
): { start_date: string; end_date: string } | undefined {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: time_zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    return undefined;
  }

  /** The zone's wall clock at an instant, as if that clock were UTC. */
  const wallClock = (instant: number): number => {
    const parts = Object.fromEntries(
      format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]),
    );
    return Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
  };

  // The server answers from its cache only when both ends are the same instants
  // it works out, so the offset is found the way it does: at the instant that
  // the offset of the wall clock read as UTC implies. This also settles a
  // midnight that a clock change skips or repeats.
  const midnight = (wall: number): string => {
    const guess = wall - (wallClock(wall) - wall);
    const offset = (wallClock(guess) - guess) / 60_000;
    const pad = (n: number) => String(n).padStart(2, "0");
    const size = Math.abs(offset);
    return `${new Date(wall).toISOString().slice(0, 19)}${offset < 0 ? "-" : "+"}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
  };

  // Whole seconds: the wall clock has no milliseconds to compare with.
  const today = new Date(wallClock(Math.floor(Date.now() / 1000) * 1000));
  const day = (offset: number) =>
    Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() + offset,
    );
  return { start_date: midnight(day(0)), end_date: midnight(day(1)) };
}

/**
 * Processes start_date and end_date inputs for API calls.
 * Handles string (taken as-is), Date (formatted), or undefined (defaults to today).
 *
 * @param start_date The start date input
 * @param end_date The end date input
 * @returns Object with formatted start_date and end_date strings
 */
export function processDateRange<
  S extends DateInput | undefined,
  E extends DateInput | undefined,
>(
  start_date?: S,
  end_date?: E,
): {
  start_date: S extends DateInput ? string : undefined;
  end_date: E extends DateInput ? string : undefined;
} {
  const output: { start_date?: string; end_date?: string } = {};
  if (start_date) {
    output.start_date =
      start_date instanceof Date ? formatDate(start_date) : start_date;
  }
  if (end_date) {
    output.end_date =
      end_date instanceof Date ? formatDate(end_date) : end_date;
  }
  return output as {
    start_date: S extends DateInput ? string : undefined;
    end_date: E extends DateInput ? string : undefined;
  };
}

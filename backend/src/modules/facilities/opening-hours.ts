// Weekly facility opening hours (issue #520).
//
// Stored as one validated JSON document on FacilityProfile (rather than a
// child table): a weekly schedule is always read and written as a whole for
// the eligible-facilities list, so one JSON column keeps that query flat and
// avoids a join/extra round trip. Every day is optional; an omitted/empty day
// means the facility is closed that day. Each range is a local wall-clock
// `HH:MM` pair in the facility's own IANA time zone, and a range whose close
// is earlier than its open crosses midnight into the next day.
import { formatInTimeZone } from 'date-fns-tz';
import { z } from 'zod';
import { isValidIanaTimeZone } from '../../utils/time-zones';

export const WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;

export type Weekday = (typeof WEEKDAYS)[number];

export interface OpeningRange {
  open: string;
  close: string;
}

export type OpeningHours = Record<Weekday, OpeningRange[]>;

const HH_MM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const HH_MM_RANGE = /^((?:[01]\d|2[0-3]):[0-5]\d)-((?:[01]\d|2[0-3]):[0-5]\d)$/;

const timeSchema = z.string().regex(HH_MM, 'time must use 24-hour HH:MM.');

const rangeObjectSchema = z
  .object({
    open: timeSchema,
    close: timeSchema,
  })
  .strict();

const rangeStringSchema = z.string().regex(HH_MM_RANGE, 'range must look like HH:MM-HH:MM.').transform((value) => {
  const match = HH_MM_RANGE.exec(value)!;
  return { open: match[1]!, close: match[2]! };
});

const rangeSchema = z
  .union([rangeObjectSchema, rangeStringSchema])
  .refine((range) => range.open !== range.close, {
    message: 'open and close must differ; an equal pair is ambiguous.',
  });

const daySchema = z.array(rangeSchema).max(12, 'at most 12 ranges per day.');

const partialOpeningHoursSchema = z
  .object({
    monday: daySchema.optional(),
    tuesday: daySchema.optional(),
    wednesday: daySchema.optional(),
    thursday: daySchema.optional(),
    friday: daySchema.optional(),
    saturday: daySchema.optional(),
    sunday: daySchema.optional(),
  })
  .strict();

function normalize(parsed: z.infer<typeof partialOpeningHoursSchema>): OpeningHours {
  return Object.fromEntries(
    WEEKDAYS.map((day) => [day, parsed[day] ?? []]),
  ) as OpeningHours;
}

export const openingHoursSchema = partialOpeningHoursSchema.transform(normalize);

export function parseOpeningHours(value: unknown): OpeningHours | null {
  if (value === null || value === undefined) return null;
  let candidate = value;
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return null;
    }
  }
  const parsed = openingHoursSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function minutesOfDay(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours! * 60 + minutes!;
}

/**
 * Whether a facility is open at `at` in its own time zone.
 *
 * Returns `null` for "hours unknown" (no hours or no valid time zone) — the
 * caller decides how to treat unknown (eligible list includes it unless
 * `openNow=true` asks only for confirmed-open facilities).
 *
 * The comparison is against the local wall clock, so DST transitions are
 * handled by the IANA zone: a spring-forward skipped hour never matches, and
 * a fall-back repeated hour matches in both occurrences. Overnight ranges are
 * checked on both the day they open and the following day.
 */
export function isOpenAt(
  openingHours: unknown,
  timeZone: string | null | undefined,
  at: Date,
): boolean | null {
  if (openingHours === null || openingHours === undefined) return null;
  if (!timeZone || !isValidIanaTimeZone(timeZone)) return null;
  const hours = parseOpeningHours(openingHours);
  if (!hours) return null;

  const localDate = formatInTimeZone(at, timeZone, 'yyyy-MM-dd');
  const localTime = formatInTimeZone(at, timeZone, 'HH:mm');
  const [year, month, day] = localDate.split('-').map(Number);
  const isoWeekday = new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay(); // 0 = Sunday
  const todayIndex = (isoWeekday + 6) % 7; // 0 = Monday
  const today = WEEKDAYS[todayIndex]!;
  const previous = WEEKDAYS[(todayIndex + 6) % 7]!;
  const nowMinutes = minutesOfDay(localTime);

  for (const range of hours[today] ?? []) {
    const open = minutesOfDay(range.open);
    const close = minutesOfDay(range.close);
    if (open < close) {
      if (nowMinutes >= open && nowMinutes < close) return true;
    } else if (nowMinutes >= open) {
      // Overnight range that opened today.
      return true;
    }
  }

  for (const range of hours[previous] ?? []) {
    const open = minutesOfDay(range.open);
    const close = minutesOfDay(range.close);
    // Tail of an overnight range that opened yesterday.
    if (open > close && nowMinutes < close) return true;
  }

  return false;
}

import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

export interface SlotGenerationInput {
  doctorProfileId: string;
  date: string;
  /** Whole-hour window start, 0-23, local wall-clock. Send this pair or `startTime`/`endTime`. */
  startHour?: number;
  /** Whole-hour window end, 1-24, local wall-clock, exclusive. */
  endHour?: number;
  /** `HH:MM` window start, local wall-clock (issue #492). */
  startTime?: string;
  /** `HH:MM` window end, local wall-clock, exclusive; `24:00` is end of day (issue #492). */
  endTime?: string;
  slotLengthMinutes: number;
  timeZone?: string;
  /**
   * When provided, any slot whose startTime is on or before this cutoff is skipped.
   * Used when generating slots for today to prevent adding slots that have already passed.
   */
  skipBefore?: Date;
}

export interface GeneratedSlotRange {
  doctorProfileId: string;
  startTime: Date;
  endTime: Date;
}

export type ExistingSlot = number | { startTime: Date | number; endTime?: Date | number };

const MINUTES_PER_DAY = 24 * 60;

/**
 * Minutes after local midnight for an `HH:MM` wall-clock time, with `24:00`
 * meaning end of day (1440). Returns `NaN` for anything else.
 */
export function minutesFromHhMm(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return Number.NaN;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes !== 0)) return Number.NaN;
  return hours * 60 + minutes;
}

/**
 * Resolves either request shape to a window in minutes after local midnight.
 * The whole-hour pair keeps its original error message so existing callers
 * see no change (issue #492 backward compatibility).
 */
function resolveWindowMinutes(input: SlotGenerationInput): { startMinute: number; endMinute: number } {
  const { startHour, endHour, startTime, endTime } = input;
  const usesTime = startTime !== undefined || endTime !== undefined;
  const usesHour = startHour !== undefined || endHour !== undefined;
  if (usesTime && usesHour) {
    throw new Error('Send either startHour/endHour or startTime/endTime, not both.');
  }
  if (usesTime) {
    const startMinute = startTime === undefined ? Number.NaN : minutesFromHhMm(startTime);
    const endMinute = endTime === undefined ? Number.NaN : minutesFromHhMm(endTime);
    if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute)
      || startMinute >= MINUTES_PER_DAY || startMinute >= endMinute) {
      throw new Error('startTime must be before endTime, both within 00:00-24:00.');
    }
    return { startMinute, endMinute };
  }
  if (!Number.isInteger(startHour) || !Number.isInteger(endHour)
    || startHour! < 0 || endHour! > 24 || startHour! >= endHour!) {
    throw new Error('startHour must be before endHour, both within 0-24.');
  }
  return { startMinute: startHour! * 60, endMinute: endHour! * 60 };
}

/**
 * The instant a doctor's wall clock shows `localDateTime`.
 *
 * On a spring-forward day some local times never happen: in London on
 * 2027-03-28 the clock goes from 00:59 to 02:00. `fromZonedTime` moves such a
 * time back by the size of the jump (01:00 becomes 00:00), which can empty a
 * window or open it before the doctor starts. A skipped time means the moment
 * the clock jumps instead, so a window only covers local times it asked for.
 */
function instantOfLocalTime(localDateTime: string, timeZone: string): number {
  const wallClock = (instant: number) => formatInTimeZone(instant, timeZone, "yyyy-MM-dd'T'HH:mm:ss");
  let instant = fromZonedTime(localDateTime, timeZone).getTime();
  // Only a skipped time reads back as earlier than what was asked for. Step to
  // the jump; every zone changes its clock on a whole minute.
  while (Number.isFinite(instant) && wallClock(instant) < localDateTime) instant += 60_000;
  return instant;
}

/**
 * Pure slot construction, shared by the service and property tests.
 *
 * Remainder behavior (issue #288):
 * Slots are stepped at `slotLengthMinutes * 60_000` ms intervals from rangeStart.
 * Any partial trailing remainder at the end of the window that cannot fit a full
 * `slotLengthMinutes` slot is omitted (loop condition `start + stepMs <= rangeEnd`).
 *
 * The window is worked out in minutes after local midnight (issue #492), then
 * each end is converted from the doctor's wall clock to an instant, so a DST
 * change inside the window shortens or lengthens it in real time exactly as it
 * did for whole hours (issue #54). A window that a spring-forward change skips
 * entirely has no slots.
 */
export function buildSlotRanges(
  input: SlotGenerationInput,
  existingSlots: readonly ExistingSlot[] = [],
): GeneratedSlotRange[] {
  const { doctorProfileId, date, slotLengthMinutes, timeZone = 'UTC', skipBefore } = input;
  if (!Number.isInteger(slotLengthMinutes) || slotLengthMinutes <= 0) {
    throw new Error('slotLengthMinutes must be a positive integer.');
  }
  const { startMinute, endMinute } = resolveWindowMinutes(input);

  const dateStart = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(dateStart.getTime()) || dateStart.toISOString().slice(0, 10) !== date) {
    throw new Error('date must be a valid ISO date.');
  }

  // Local wall-clock `YYYY-MM-DDTHH:MM:SS` for a minute of the day; 1440 rolls
  // over to 00:00 on the next day, as `endHour: 24` always has.
  const localDateTime = (minuteOfDay: number) =>
    new Date(dateStart.getTime() + minuteOfDay * 60 * 1_000).toISOString().slice(0, 19);
  const rangeStart = instantOfLocalTime(localDateTime(startMinute), timeZone);
  const rangeEnd = instantOfLocalTime(localDateTime(endMinute), timeZone);
  if (!Number.isFinite(rangeStart) || !Number.isFinite(rangeEnd) || rangeStart > rangeEnd) {
    throw new Error('date and timeZone must produce a valid slot range.');
  }
  const stepMs = slotLengthMinutes * 60 * 1_000;
  const skipBeforeMs = skipBefore ? skipBefore.getTime() : -Infinity;
  const slots: GeneratedSlotRange[] = [];

  const existingIntervals = existingSlots.map((item) => {
    const start = typeof item === 'number' ? item : new Date(item.startTime).getTime();
    const end = typeof item === 'object' && item.endTime != null ? new Date(item.endTime).getTime() : start + stepMs;
    return { start, end };
  });

  for (let start = rangeStart; start + stepMs <= rangeEnd; start += stepMs) {
    if (start <= skipBeforeMs) continue;
    const end = start + stepMs;
    const overlaps = existingIntervals.some((interval) => start < interval.end && end > interval.start);
    if (overlaps) continue;
    slots.push({ doctorProfileId, startTime: new Date(start), endTime: new Date(end) });
  }
  return slots;
}

import { fromZonedTime } from 'date-fns-tz';

export interface SlotGenerationInput {
  doctorProfileId: string;
  date: string;
  startHour?: number; // 0-23, local wall-clock (backward compatible, optional when startTime provided)
  endHour?: number; // 0-23, local wall-clock, exclusive (backward compatible, optional when endTime provided)
  startTime?: string; // "HH:MM", minutes multiple of 5 (new)
  endTime?: string; // "HH:MM", minutes multiple of 5 (new)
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

function parseTimeInput(hour: number | string): { hours: number; minutes: number } {
  if (typeof hour === 'number') {
    return { hours: hour, minutes: 0 };
  }
  const match = hour.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) throw new Error('Invalid time format');
  return { hours: parseInt(match[1]), minutes: parseInt(match[2]) };
}

/**
 * Create a localDateTime string (e.g. "2026-10-22T08:30:00") for a given hour or HH:MM string,
 * interpreted in the doctor's timezone via fromZonedTime.
 */
function localDateTime(input: number | string): string {
  const { hours, minutes } = parseTimeInput(input);
  const localDate = new Date(dateStart.getTime() + hours * 60 * 60 * 1_000 + minutes * 60 * 1_000);
  const datePart = localDate.toISOString().slice(0, 10);
  const hourPart = String(localDate.getUTCHours()).padStart(2, '0');
  return `${datePart}T${hourPart}:00:00`;
}

/**
 * Pure slot construction, shared by the service and property tests.
 *
 * Remainder behavior (issue #288):
 * Slots are stepped at `slotLengthMinutes * 60_000` ms intervals from rangeStart.
 * Any partial trailing remainder at the end of the window that cannot fit a full
 * `slotLengthMinutes` slot is omitted (loop condition `start + stepMs <= rangeEnd`).
 */
export function buildSlotRanges(
  input: SlotGenerationInput,
  existingSlots: readonly ExistingSlot[] = [],
): GeneratedSlotRange[] {
  const { doctorProfileId, date, startHour, endHour, startTime, endTime, slotLengthMinutes, timeZone = 'UTC', skipBefore } = input;
  if (!Number.isInteger(slotLengthMinutes) || slotLengthMinutes <= 0) {
    throw new Error('slotLengthMinutes must be a positive integer.');
  }

  const dateStart = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(dateStart.getTime()) || dateStart.toISOString().slice(0, 10) !== date) {
    throw new Error('date must be a valid ISO date.');
  }

  // Determine start and end hour values (as fractional hours from midnight for localDateTime)
  let startHourNum: number;
  let endHourNum: number;

  if (startTime !== undefined) {
    const parsed = parseTimeInput(startTime);
    startHourNum = parsed.hours + parsed.minutes / 60;
  } else if (startHour !== undefined) {
    startHourNum = startHour;
  } else {
    throw new Error('Either startHour or startTime must be provided.');
  }

  if (endTime !== undefined) {
    const parsed = parseTimeInput(endTime);
    endHourNum = parsed.hours + parsed.minutes / 60;
  } else if (endHour !== undefined) {
    endHourNum = endHour;
  } else {
    throw new Error('Either endHour or endTime must be provided.');
  }

  if (startHourNum < 0 || endHourNum > 24 || startHourNum >= endHourNum) {
    throw new Error('startHour must be before endHour, both within 0-24.');
  }

  const localDateTime = (hour: number) => {
    const localDate = new Date(dateStart.getTime() + hour * 60 * 60 * 1_000);
    const datePart = localDate.toISOString().slice(0, 10);
    const hourPart = String(localDate.getUTCHours()).padStart(2, '0');
    return `${datePart}T${hourPart}:00:00`;
  };
  const rangeStart = fromZonedTime(localDateTime(startHourNum), timeZone).getTime();
  const rangeEnd = fromZonedTime(localDateTime(endHourNum), timeZone).getTime();
  if (!Number.isFinite(rangeStart) || !Number.isFinite(rangeEnd) || rangeStart >= rangeEnd) {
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
